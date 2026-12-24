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

function toState(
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
const GENERATION_LOOKBACK_MS = 14 * 24 * 3600 * 1000;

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

/** A resume as "applied before" needs it. */
interface CandidateResume {
  _id: Types.ObjectId;
  companyName: string;
  roleType: string;
  createdAt: Date;
  status?: string;
  jobId?: string;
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
  ): Promise<CandidateResume[]> {
    const projection = {
      companyName: 1,
      roleType: 1,
      createdAt: 1,
      status: 1,
      jobId: 1,
    };
    if (this.resumeSearch)
      return this.resumeSearch.findSameCompanyAndTitle<CandidateResume>(
        String(uid),
        company,
        title,
        { projection },
      );
    // Without the search service (tests): the newest resumes, filtered by the caller.
    return this.resumeModel
      .find({ userId: uid }, projection)
      .sort({ createdAt: -1 })
      .limit(RESUME_SCAN_LIMIT)
      .lean<CandidateResume[]>()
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

  /** Resolve posting and application state using saved IDs, independent of résumé labels. */
  async linksForResumes(
    userId: string,
    resumes: ReadonlyArray<{ _id: Types.ObjectId; jobId?: string | null }>,
  ): Promise<Map<string, ResumeJobLink>> {
    if (!resumes.length) return new Map();
    const jobIds = [
      ...new Set(resumes.flatMap(({ jobId }) => (jobId ? [jobId] : []))),
    ];
    const unlinkedResumeIds = resumes
      .filter(({ jobId }) => !jobId)
      .map(({ _id }) => _id);
    const findPostings = (ids: string[]) =>
      ids.length
        ? this.jobModel
            .find(
              { _id: { $in: ids } },
              { url: 1, title: 1, company: 1, closedAt: 1 },
            )
            .lean()
            .exec()
        : Promise.resolve([]);
    const match = {
      userId: new Types.ObjectId(userId),
      ...(jobIds.length && unlinkedResumeIds.length
        ? {
            $or: [
              { jobId: { $in: jobIds } },
              { resumeId: { $in: unlinkedResumeIds } },
            ],
          }
        : jobIds.length
          ? { jobId: { $in: jobIds } }
          : { resumeId: { $in: unlinkedResumeIds } }),
    };
    const [postings, applications] = await Promise.all([
      findPostings(jobIds),
      this.applicationModel
        .find(match, {
          jobId: 1,
          resumeId: 1,
          appliedAt: 1,
          failedAt: 1,
          company: 1,
          title: 1,
        })
        .lean()
        .exec(),
    ]);

    const byJob = new Map(applications.map((app) => [app.jobId, app]));
    const unlinked = new Set(unlinkedResumeIds.map(String));
    const byResume = new Map<string, (typeof applications)[number]>();
    for (const app of applications) {
      const id = String(app.resumeId);
      if (!unlinked.has(id)) continue;
      const current = byResume.get(id);
      if (
        !current ||
        app.appliedAt > current.appliedAt ||
        (+app.appliedAt === +current.appliedAt && app.jobId < current.jobId)
      ) {
        byResume.set(id, app);
      }
    }

    const directIds = new Set(jobIds);
    const fallbackJobIds = [
      ...new Set(
        [...byResume.values()]
          .map(({ jobId }) => jobId)
          .filter((id) => !directIds.has(id)),
      ),
    ];
    const fallbackPostings = await findPostings(fallbackJobIds);
    const byPosting = new Map(
      [...postings, ...fallbackPostings].map((posting) => [
        posting._id,
        posting,
      ]),
    );
    const links = new Map<string, ResumeJobLink>();

    for (const resume of resumes) {
      const resumeId = String(resume._id);
      const app = resume.jobId
        ? byJob.get(resume.jobId)
        : byResume.get(resumeId);
      const id = resume.jobId || app?.jobId;
      if (!id) continue;
      const posting = byPosting.get(id);
      if (!posting && !app) continue;
      links.set(resumeId, {
        id,
        url: posting?.url ?? '',
        title: posting?.title ?? app?.title ?? '',
        company: posting?.company ?? app?.company ?? '',
        closed: !!posting?.closedAt,
        appliedAt: app?.appliedAt ?? null,
        failedAt: app?.failedAt ?? null,
      });
    }
    return links;
  }

  /** Application state of these jobs (absent = not applied). */
  async forJobs(
    userId: string,
    jobIds: string[],
  ): Promise<Map<string, ApplicationState>> {
    if (!jobIds.length) return new Map();
    const apps = await this.applicationModel
      .find({ userId: new Types.ObjectId(userId), jobId: { $in: jobIds } })
      .lean()
      .exec();
    return new Map(apps.map((app) => [app.jobId, toState(app)]));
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
    const update = () =>
      this.applicationModel
        .findOneAndUpdate(
          { userId: uid, jobId },
          { $set: { failedAt: failed ? new Date() : null } },
          { new: true },
        )
        .lean()
        .exec();
    let app = await update();
    if (!app && failed) {
      await this.setApplied(userId, jobId, true);
      app = await update();
    }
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
    /** Applied / Rejected carried over from a resume that wasn't on the board. */
    state?: { appliedAt: Date | null; failedAt: Date | null },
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
              appliedAt: state?.appliedAt ?? new Date(),
              failedAt: state?.failedAt ?? null,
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
