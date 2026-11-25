import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Job } from './schemas/job.schema';
import { JobApplication } from './schemas/job-application.schema';

export interface ApplicationState {
  appliedAt: Date;
  failedAt: Date | null;
  source: 'auto' | 'manual';
  resumeId: string | null;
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

@Injectable()
export class JobApplicationsService {
  private readonly logger = new Logger(JobApplicationsService.name);

  constructor(
    @InjectModel(JobApplication.name)
    private applicationModel: Model<JobApplication>,
    @InjectModel(Job.name) private jobModel: Model<Job>,
  ) {}

  private async getJob(jobId: string) {
    const job = await this.jobModel
      .findById(jobId, { postedAt: 1, company: 1, title: 1, firstSeenAt: 1 })
      .lean()
      .exec();
    if (!job) throw new NotFoundException('Job not found');
    return job;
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
   * Called when a resume generation starts from a job. Never throws: a missing
   * job must not break resume generation. Keeps an earlier manual appliedAt.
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
