import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Resume } from '../resumes/schemas/resume.schema';
import { normalizeCompany, normalizeTitle } from './match';
import { ResumeSearchService } from './resume-search.service';
import { Job } from './schemas/job.schema';
import { JobApplication } from './schemas/job-application.schema';

/** A previous application to the same company + job title. */
export interface AppliedBeforeEntry {
  kind: 'resume' | 'application';
  company: string;
  title: string;
  at: Date;
  status?: string;
  failed?: boolean;
  /** When the application was marked failed. */
  failedAt?: Date | null;
  url?: string | null;
  resumeId?: string;
  jobId?: string;
}

const APPLIED_BEFORE_LIMIT = 5;
const RESUME_SCAN_LIMIT = 2000;

export interface ApplicationState {
  appliedAt: Date;
  failedAt: Date | null;
  source: 'auto' | 'manual';
  resumeId: string | null;
}

export interface ResumeJobLink {
  id: string;
  url: string;
  title: string;
  company: string;
  closed: boolean;
  appliedAt: Date | null;
  failedAt: Date | null;
}

export function toState(
  app: Pick<JobApplication, 'appliedAt' | 'failedAt' | 'source' | 'resumeId'>,
): ApplicationState {
  return {
    appliedAt: app.appliedAt,
    failedAt: app.failedAt ?? null,
    source: app.source,
    resumeId: app.resumeId ? String(app.resumeId) : null,
  };
}

/**
 * A resume being built for a job, or the last one that failed. An
 * application row (Applied) always wins over this; callers check that.
 */
export interface JobGeneration {
  status: 'generating' | 'failed';
  resumeId: string;
}

/** Resumes older than this no longer flag their job as "generation failed". */
export const GENERATION_LOOKBACK_MS = 14 * 24 * 3600 * 1000;

interface GenerationResume {
  _id: unknown;
  jobId?: string | null;
  status?: string;
  updatedAt?: Date;
}

/**
 * Per job: "generating" while any of its resumes is in progress; otherwise
 * "failed" when its newest resume failed (a newer completed one clears it).
 */
export function generationByJob(
  resumes: GenerationResume[],
  since: Date,
): Map<string, JobGeneration> {
  const stamp = (r: GenerationResume) => new Date(r.updatedAt ?? 0).getTime();
  const newestFirst = resumes
    .filter((r) => r.jobId && stamp(r) >= since.getTime())
    .sort((a, b) => stamp(b) - stamp(a));
  const out = new Map<string, JobGeneration>();
  const decided = new Set<string>();
  for (const r of newestFirst) {
    const jobId = r.jobId!;
    if (decided.has(jobId)) continue;
    decided.add(jobId);
    if (r.status === 'failed') {
      out.set(jobId, { status: 'failed', resumeId: String(r._id) });
    }
  }
  for (const r of newestFirst) {
    const jobId = r.jobId!;
    if (r.status === 'in_progress' && out.get(jobId)?.status !== 'generating') {
      out.set(jobId, { status: 'generating', resumeId: String(r._id) });
    }
  }
  return out;
}

@Injectable()
export class JobApplicationsService {
  private readonly logger = new Logger(JobApplicationsService.name);

  constructor(
    @InjectModel(JobApplication.name)
    private applicationModel: Model<JobApplication>,
    @InjectModel(Job.name) private jobModel: Model<Job>,
    @InjectModel(Resume.name) private resumeModel: Model<Resume>,
    @Optional() private resumeSearch?: ResumeSearchService,
  ) {}

  /** Matching resumes: exact Typesense lookup, or a bounded scan as fallback. */
  private async candidateResumes(
    uid: Types.ObjectId,
    company: string,
    title: string,
  ) {
    const projection = {
      companyName: 1,
      roleType: 1,
      createdAt: 1,
      status: 1,
      jobId: 1,
    };
    const ids = this.resumeSearch
      ? await this.resumeSearch
          .sameCompanyAndTitle(String(uid), company, title)
          .catch(() => null)
      : null;
    if (ids) {
      if (!ids.length) return [];
      return this.resumeModel
        .find(
          {
            _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
            userId: uid,
          },
          projection,
        )
        .lean()
        .exec();
    }
    return this.resumeModel
      .find({ userId: uid }, projection)
      .sort({ createdAt: -1 })
      .limit(RESUME_SCAN_LIMIT)
      .lean()
      .exec();
  }

  /**
   * Everything this user already applied to with the same company + job title:
   * resumes built (any status, including ones typed without a job) and jobs
   * marked applied. Newest first.
   */
  async appliedBefore(
    userId: string,
    company: string,
    title: string,
  ): Promise<AppliedBeforeEntry[]> {
    const c = normalizeCompany(company);
    const t = normalizeTitle(title);
    if (!c || !t) return [];
    const uid = new Types.ObjectId(userId);
    const [resumes, apps] = await Promise.all([
      this.candidateResumes(uid, company, title),
      this.applicationModel
        .find(
          { userId: uid },
          {
            company: 1,
            title: 1,
            appliedAt: 1,
            failedAt: 1,
            jobId: 1,
            resumeId: 1,
          },
        )
        .lean()
        .exec(),
    ]);
    const matches: AppliedBeforeEntry[] = [];
    const resumeIdsFromApps = new Set<string>();
    for (const a of apps) {
      if (normalizeCompany(a.company) !== c || normalizeTitle(a.title) !== t)
        continue;
      if (a.resumeId) resumeIdsFromApps.add(String(a.resumeId));
      matches.push({
        kind: 'application',
        company: a.company,
        title: a.title,
        at: a.appliedAt,
        failed: a.failedAt != null,
        failedAt: a.failedAt ?? null,
        jobId: a.jobId,
        // The resume sent with that application (extension reuses it).
        ...(a.resumeId ? { resumeId: String(a.resumeId) } : {}),
      });
    }
    for (const r of resumes) {
      if (
        normalizeCompany(r.companyName) !== c ||
        normalizeTitle(r.roleType) !== t
      )
        continue;
      // A failed generation is not an application.
      if (r.status === 'failed') continue;
      // The application row already represents a resume built from a job.
      if (resumeIdsFromApps.has(String(r._id))) continue;
      matches.push({
        kind: 'resume',
        company: r.companyName,
        title: r.roleType,
        at: r.createdAt,
        status: r.status,
        resumeId: String(r._id),
        jobId: r.jobId,
      });
    }
    const jobIds = [
      ...new Set(
        matches.map((m) => m.jobId).filter((id): id is string => !!id),
      ),
    ];
    if (jobIds.length) {
      const urls = new Map(
        (
          await this.jobModel
            .find({ _id: { $in: jobIds } }, { url: 1 })
            .lean()
            .exec()
        ).map((j) => [j._id, j.url]),
      );
      for (const m of matches) if (m.jobId) m.url = urls.get(m.jobId) ?? null;
    }
    return matches
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, APPLIED_BEFORE_LIMIT);
  }

  private async getJob(jobId: string) {
    const job = await this.jobModel
      .findById(jobId, { postedAt: 1, company: 1, title: 1, firstSeenAt: 1 })
      .lean()
      .exec();
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  /** Jobs with a resume generating now, or whose last generation failed. */
  async generationStates(userId: string): Promise<Map<string, JobGeneration>> {
    const since = new Date(Date.now() - GENERATION_LOOKBACK_MS);
    const resumes = await this.resumeModel
      .find(
        {
          userId: new Types.ObjectId(userId),
          jobId: { $nin: [null, ''] },
          updatedAt: { $gte: since },
        },
        { jobId: 1, status: 1, updatedAt: 1 },
      )
      .lean()
      .exec();
    return generationByJob(resumes, since);
  }

  /** Applications for jobs posted inside [from, to) — used to split the sidebar. */
  async forRange(userId: string, from: Date, to: Date) {
    const apps = await this.applicationModel
      .find(
        {
          userId: new Types.ObjectId(userId),
          jobPostedAt: { $gte: from, $lt: to },
        },
        { jobId: 1, appliedAt: 1, failedAt: 1, source: 1, resumeId: 1 },
      )
      .lean()
      .exec();
    return new Map(apps.map((a) => [a.jobId, toState(a)]));
  }

  /** Posting link + this user's applied/failed state for jobs referenced by resumes. */
  async linksFor(
    userId: string,
    jobIds: string[],
  ): Promise<Map<string, ResumeJobLink>> {
    const ids = [...new Set(jobIds)];
    if (!ids.length) return new Map();
    const [jobs, apps] = await Promise.all([
      this.jobModel
        .find(
          { _id: { $in: ids } },
          { url: 1, title: 1, company: 1, closedAt: 1 },
        )
        .lean()
        .exec(),
      this.applicationModel
        .find(
          { userId: new Types.ObjectId(userId), jobId: { $in: ids } },
          { jobId: 1, appliedAt: 1, failedAt: 1 },
        )
        .lean()
        .exec(),
    ]);
    const appByJob = new Map(apps.map((a) => [a.jobId, a]));
    return new Map(
      jobs.map((j) => {
        const app = appByJob.get(j._id);
        return [
          j._id,
          {
            id: j._id,
            url: j.url,
            title: j.title,
            company: j.company,
            closed: !!j.closedAt,
            appliedAt: app?.appliedAt ?? null,
            failedAt: app?.failedAt ?? null,
          },
        ];
      }),
    );
  }

  async forJob(
    userId: string,
    jobId: string,
  ): Promise<ApplicationState | null> {
    const app = await this.applicationModel
      .findOne({ userId: new Types.ObjectId(userId), jobId })
      .lean()
      .exec();
    return app ? toState(app) : null;
  }

  async setApplied(
    userId: string,
    jobId: string,
    applied: boolean,
  ): Promise<ApplicationState | null> {
    const uid = new Types.ObjectId(userId);
    if (!applied) {
      await this.applicationModel.deleteOne({ userId: uid, jobId }).exec();
      return null;
    }
    const job = await this.getJob(jobId);
    const app = await this.applicationModel
      .findOneAndUpdate(
        { userId: uid, jobId },
        {
          $setOnInsert: {
            appliedAt: new Date(),
            failedAt: null,
            source: 'manual',
            jobPostedAt: job.postedAt ?? job.firstSeenAt ?? new Date(),
            company: job.company,
            title: job.title,
          },
        },
        { upsert: true, new: true },
      )
      .lean()
      .exec();
    return toState(app);
  }

  /** One-click failed toggle. Marking failed implies applied. */
  async setFailed(
    userId: string,
    jobId: string,
    failed: boolean,
  ): Promise<ApplicationState | null> {
    const uid = new Types.ObjectId(userId);
    if (failed) await this.setApplied(userId, jobId, true);
    const app = await this.applicationModel
      .findOneAndUpdate(
        { userId: uid, jobId },
        { $set: { failedAt: failed ? new Date() : null } },
        { new: true },
      )
      .lean()
      .exec();
    return app ? toState(app) : null;
  }

  /**
   * Called when a resume built for a job finishes (Generate, Retry,
   * Regenerate, from-JSON). Never throws: a missing job must not break resume
   * generation. Keeps an earlier manual appliedAt.
   */
  async markFromResume(
    userId: string,
    jobId: string | undefined,
    resumeId: string,
  ): Promise<void> {
    if (!jobId) return;
    try {
      const job = await this.getJob(jobId);
      await this.applicationModel
        .updateOne(
          { userId: new Types.ObjectId(userId), jobId },
          {
            $set: { resumeId: new Types.ObjectId(resumeId) },
            $setOnInsert: {
              appliedAt: new Date(),
              failedAt: null,
              source: 'auto',
              jobPostedAt: job.postedAt ?? job.firstSeenAt ?? new Date(),
              company: job.company,
              title: job.title,
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      this.logger.warn(
        `Could not link resume ${resumeId} to job ${jobId}: ${(error as Error).message}`,
      );
    }
  }
}
