import {
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Resume } from '../resumes/schemas/resume.schema';
import { BoardJobFinder } from './board-job-finder.service';
import { JobApplicationsService } from './job-applications.service';
import { relatedCompany } from './match';
import { Job } from './schemas/job.schema';

/** How long a resume whose job isn't on the board keeps looking for it. */
export const BOARD_LINK_WINDOW_MS = 30 * 24 * 3600 * 1000;
const LINK_LATER_EVERY_MS = 10 * 60 * 1000;
const LINK_LATER_BATCH = 500;

/** Applied / Rejected of a resume whose job isn't on the board. */
export interface OffBoardState {
  appliedAt: Date | null;
  failedAt: Date | null;
}

type LinkableResume = Pick<
  Resume,
  'companyName' | 'roleType' | 'jobId' | 'appliedAt' | 'failedAt' | 'status'
> & { _id: Types.ObjectId; createdAt: Date };

const LINKABLE_FIELDS = {
  companyName: 1,
  roleType: 1,
  jobId: 1,
  appliedAt: 1,
  failedAt: 1,
  status: 1,
  createdAt: 1,
};

/**
 * Connects resumes to board jobs however they were made: from the board
 * (jobId given), typed in by hand, retried, from JSON, or by the extension
 * on a page the board doesn't know by URL.
 *
 * - A resume with a board job marks that job Applied when it finishes.
 * - Without one, exactly one board job with the same company + title is
 *   linked (several postings: none is guessed).
 * - Otherwise the resume itself is Applied ("Not on board"), and for 30 days
 *   its job is looked for again in case the collector finds it later.
 */
@Injectable()
export class BoardLinkService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(BoardLinkService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectModel(Resume.name) private readonly resumeModel: Model<Resume>,
    @InjectModel(Job.name) private readonly jobModel: Model<Job>,
    private readonly applications: JobApplicationsService,
    private readonly finder: BoardJobFinder,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.linkPending().catch((error: unknown) =>
        this.logger.warn(
          `Looking for board jobs stopped: ${(error as Error).message}`,
        ),
      );
    }, LINK_LATER_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * A board job id from the request, unless the form's company is clearly
   * another one (the job was prefilled, then the details were rewritten for
   * a different posting). Unknown jobs are kept: linking them is a no-op.
   */
  async jobIdForCompany(
    jobId: string | undefined,
    companyName: string | undefined,
  ): Promise<string | undefined> {
    if (!jobId) return undefined;
    const job = await this.jobModel
      .findById(jobId, { company: 1 })
      .lean()
      .exec();
    if (!job) {
      this.logger.log(`Not linking job ${jobId}: it isn't in the database`);
      return undefined;
    }
    if (!relatedCompany(companyName, job.company)) {
      this.logger.log(
        `Not linking job ${jobId}: the resume is for another company`,
      );
      return undefined;
    }
    return jobId;
  }

  /**
   * When a resume finishes (Generate, Retry, Regenerate, from JSON). Reads
   * the resume again: a job may have been attached while it was generating.
   * Never throws: linking must not break resume generation.
   */
  async linkFinishedResume(userId: string, resumeId: string): Promise<void> {
    try {
      const resume = await this.load(userId, resumeId);
      if (!resume) return;
      if (resume.jobId) {
        if (await this.jobModel.exists({ _id: resume.jobId }).exec()) {
          await this.applications.markFromResume(
            userId,
            resume.jobId,
            resumeId,
          );
          return;
        }
        // Its job is gone from the database: look again by company + title.
        await this.resumeModel
          .updateOne(
            { _id: resume._id, userId: new Types.ObjectId(userId) },
            { $unset: { jobId: 1 } },
            { timestamps: false },
          )
          .exec();
        resume.jobId = undefined;
      }
      const { exact } = await this.finder.find(
        resume.companyName,
        resume.roleType,
      );
      if (exact.length === 1) {
        await this.attach(userId, resume, exact[0].id, {
          appliedAt: resume.appliedAt ?? new Date(),
          failedAt: resume.failedAt ?? null,
        });
        return;
      }
      // Not on the board (or several postings match): Applied on the resume.
      await this.resumeModel
        .updateOne(
          { _id: resume._id, userId: new Types.ObjectId(userId) },
          {
            $set: {
              appliedAt: resume.appliedAt ?? new Date(),
              failedAt: resume.failedAt ?? null,
              boardLinkPendingUntil: new Date(
                new Date(resume.createdAt).getTime() + BOARD_LINK_WINDOW_MS,
              ),
            },
          },
          { timestamps: false },
        )
        .exec();
    } catch (error) {
      this.logger.warn(
        `Could not link resume ${resumeId} to the board: ${(error as Error).message}`,
      );
    }
  }

  /**
   * The extension used an existing resume for a board job it recognised by
   * URL: attach the job and mark it Applied (now when the resume is ready,
   * else when it finishes).
   */
  async linkToJob(
    userId: string,
    resumeId: string,
    jobId: string,
  ): Promise<void> {
    const resume = await this.load(userId, resumeId);
    if (!resume) throw new NotFoundException('Resume not found');
    // Not finished yet (generating, or failed and about to be retried):
    // linkFinishedResume marks the job when it succeeds.
    const ready = resume.status === 'completed';
    if (!resume.jobId) {
      if (!ready) {
        await this.setJob(userId, resume._id, jobId);
        return;
      }
      await this.attach(userId, resume, jobId, {
        appliedAt: resume.appliedAt ?? new Date(),
        failedAt: resume.failedAt ?? null,
      });
      return;
    }
    // Already linked (maybe to another posting): this job was applied to with it too.
    if (ready) await this.applications.markFromResume(userId, jobId, resumeId);
  }

  /** Applied / Rejected / Not applied for a resume, on or off the board. */
  async setApplication(
    userId: string,
    resumeId: string,
    change: { applied?: boolean; failed?: boolean },
  ): Promise<OffBoardState> {
    const resume = await this.load(userId, resumeId);
    if (!resume) throw new NotFoundException('Resume not found');
    if (resume.jobId) {
      const state =
        change.failed !== undefined
          ? await this.applications.setFailed(
              userId,
              resume.jobId,
              change.failed,
            )
          : await this.applications.setApplied(
              userId,
              resume.jobId,
              change.applied !== false,
            );
      return {
        appliedAt: state?.appliedAt ?? null,
        failedAt: state?.failedAt ?? null,
      };
    }
    const next = offBoardChange(resume, change);
    await this.resumeModel
      .updateOne(
        { _id: resume._id, userId: new Types.ObjectId(userId) },
        { $set: next },
        { timestamps: false },
      )
      .exec();
    return next;
  }

  /** Link resumes whose job has appeared on the board since. Returns how many. */
  async linkPending(now = new Date()): Promise<number> {
    await this.resumeModel
      .updateMany(
        { boardLinkPendingUntil: { $lte: now } },
        { $unset: { boardLinkPendingUntil: 1 } },
        { timestamps: false },
      )
      .exec();
    const pending = await this.resumeModel
      .find(
        {
          boardLinkPendingUntil: { $gt: now },
          jobId: { $in: [null, ''] },
          status: 'completed',
        },
        { ...LINKABLE_FIELDS, userId: 1 },
      )
      .limit(LINK_LATER_BATCH)
      .lean<Array<LinkableResume & { userId: Types.ObjectId }>>()
      .exec();
    let linked = 0;
    for (const resume of pending) {
      const { exact } = await this.finder.find(
        resume.companyName,
        resume.roleType,
      );
      if (exact.length !== 1) continue;
      await this.attach(String(resume.userId), resume, exact[0].id, {
        appliedAt: resume.appliedAt ?? null,
        failedAt: resume.failedAt ?? null,
      });
      linked += 1;
    }
    if (linked) this.logger.log(`Linked ${linked} resume(s) to board jobs`);
    return linked;
  }

  private load(userId: string, resumeId: string) {
    return this.resumeModel
      .findOne(
        { _id: resumeId, userId: new Types.ObjectId(userId) },
        LINKABLE_FIELDS,
      )
      .lean<LinkableResume>()
      .exec();
  }

  private setJob(userId: string, resumeId: Types.ObjectId, jobId: string) {
    return this.resumeModel
      .updateOne(
        {
          _id: resumeId,
          userId: new Types.ObjectId(userId),
          jobId: { $in: [null, ''] },
        },
        {
          $set: { jobId },
          $unset: { appliedAt: 1, failedAt: 1, boardLinkPendingUntil: 1 },
        },
        { timestamps: false },
      )
      .exec();
  }

  /**
   * Give the resume its board job. Its Applied / Rejected state moves to the
   * job's application; "Not applied" stays that way (no application).
   */
  private async attach(
    userId: string,
    resume: LinkableResume,
    jobId: string,
    state: OffBoardState,
  ): Promise<void> {
    await this.setJob(userId, resume._id, jobId);
    if (!state.appliedAt) return;
    await this.applications.markFromResume(
      userId,
      jobId,
      String(resume._id),
      state,
    );
  }
}

/** Rejected implies applied; Not applied clears both. */
export function offBoardChange(
  current: { appliedAt?: Date | null; failedAt?: Date | null },
  change: { applied?: boolean; failed?: boolean },
): OffBoardState {
  const now = new Date();
  if (change.failed === true) {
    return { appliedAt: current.appliedAt ?? now, failedAt: now };
  }
  if (change.failed === false) {
    return { appliedAt: current.appliedAt ?? null, failedAt: null };
  }
  if (change.applied === false) return { appliedAt: null, failedAt: null };
  return {
    appliedAt: current.appliedAt ?? now,
    failedAt: current.failedAt ?? null,
  };
}
