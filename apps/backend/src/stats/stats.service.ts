import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Connection, Model, PipelineStage, Types } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';

import { Resume } from '../resumes/schemas/resume.schema';
import { User } from '../users/schemas/user.schema';
import { JobApplication } from '../jobs/schemas/job-application.schema';
import { Job } from '../jobs/schemas/job.schema';
import { TypesenseService } from '../jobs/typesense.service';
import { StatsQueryDto } from './stats.dto';
import { FinanceService } from './finance.service';
import {
  addDays,
  currentStreak,
  DayCounts,
  dateInZone,
  dateRange,
  emptyDay,
  utcCoverage,
} from './stats-math';

interface ResumeDayRow {
  _id: { userId: Types.ObjectId; date: string };
  total: number;
  completed: number;
  failed: number;
  inProgress: number;
  manual: number;
  last: Date;
}

export interface CollectorRunDoc {
  startedAt?: Date;
  finishedAt?: Date | null;
  lastProgressAt?: Date;
  status?: 'running' | 'completed' | 'stopped' | 'interrupted' | 'crashed';
  mode?: string;
  boards?: number;
  boardsChecked?: number;
  jobsUpserted?: number;
  detailsSkipped?: number;
  errors?: number;
  durationSec?: number;
  coverage?: {
    boardsTotal?: number;
    boardsScannedEver?: number;
    boardsDue?: number;
    hotBoards?: number;
    oldestCheckpoint?: Date | null;
  };
}

/** A session is live while it keeps writing progress (every ~20s). */
const LIVE_WINDOW_MS = 5 * 60 * 1000;
const STALE_AFTER_MS = 3 * 3600 * 1000;

export function collectorLiveness(
  run: CollectorRunDoc | null,
  now = Date.now(),
) {
  if (!run) return { running: false, lastActivityAt: null, stale: true };
  const progress = run.lastProgressAt ?? run.startedAt ?? null;
  const running =
    run.status === 'running' &&
    !!progress &&
    now - new Date(progress).getTime() < LIVE_WINDOW_MS;
  const lastActivityAt = running ? progress : (run.finishedAt ?? progress);
  const stale =
    !running &&
    (!lastActivityAt ||
      now - new Date(lastActivityAt).getTime() > STALE_AFTER_MS);
  return { running, lastActivityAt, stale };
}

interface AppDayRow {
  _id: { userId: Types.ObjectId; date: string };
  count: number;
}

const KPI_DAYS = 30;

@Injectable()
export class StatsService {
  constructor(
    @InjectModel(Resume.name) private resumeModel: Model<Resume>,
    @InjectModel(User.name) private userModel: Model<User>,
    @InjectModel(JobApplication.name)
    private applicationModel: Model<JobApplication>,
    @InjectModel(Job.name) private jobModel: Model<Job>,
    @InjectConnection() private connection: Connection,
    private typesense: TypesenseService,
    private finance: FinanceService,
  ) {}

  private async resumeDays(
    match: Record<string, unknown>,
    from: string,
    to: string,
    tz: string,
  ) {
    const { start, end } = utcCoverage(from, to);
    const pipeline: PipelineStage[] = [
      { $match: { ...match, createdAt: { $gte: start, $lt: end } } },
      {
        $group: {
          _id: {
            userId: '$userId',
            date: {
              $dateToString: {
                date: '$createdAt',
                format: '%Y-%m-%d',
                timezone: tz,
              },
            },
          },
          total: { $sum: 1 },
          completed: {
            $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
          },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          inProgress: {
            $sum: { $cond: [{ $eq: ['$status', 'in_progress'] }, 1, 0] },
          },
          manual: {
            $sum: { $cond: [{ $eq: ['$generationSource', 'manual'] }, 1, 0] },
          },
          last: { $max: '$createdAt' },
        },
      },
      { $match: { '_id.date': { $gte: from, $lte: to } } },
    ];
    return this.resumeModel.aggregate<ResumeDayRow>(pipeline).exec();
  }

  private async applicationDays(
    match: Record<string, unknown>,
    field: 'appliedAt' | 'failedAt',
    from: string,
    to: string,
    tz: string,
    /** Resumes whose job isn't on the board keep their state themselves. */
    offBoard = false,
  ) {
    const { start, end } = utcCoverage(from, to);
    const model: Model<JobApplication> | Model<Resume> = offBoard
      ? this.resumeModel
      : this.applicationModel;
    return (model as Model<JobApplication>)
      .aggregate<AppDayRow>([
        {
          $match: {
            ...match,
            ...(offBoard ? { jobId: { $in: [null, ''] } } : {}),
            [field]: { $gte: start, $lt: end },
          },
        },
        {
          $group: {
            _id: {
              userId: '$userId',
              date: {
                $dateToString: {
                  date: `$${field}`,
                  format: '%Y-%m-%d',
                  timezone: tz,
                },
              },
            },
            count: { $sum: 1 },
          },
        },
        { $match: { '_id.date': { $gte: from, $lte: to } } },
      ])
      .exec();
  }

  /** Daily series (every day present, zeros included) for the matched users. */
  private async series(
    match: Record<string, unknown>,
    from: string,
    to: string,
    tz: string,
  ) {
    const [resumes, applied, rejected, appliedOff, rejectedOff] =
      await Promise.all([
        this.resumeDays(match, from, to, tz),
        this.applicationDays(match, 'appliedAt', from, to, tz),
        this.applicationDays(match, 'failedAt', from, to, tz),
        this.applicationDays(match, 'appliedAt', from, to, tz, true),
        this.applicationDays(match, 'failedAt', from, to, tz, true),
      ]);
    return {
      resumes,
      applied: [...applied, ...appliedOff],
      rejected: [...rejected, ...rejectedOff],
    };
  }

  private fold(
    days: string[],
    rows: Awaited<ReturnType<StatsService['series']>>,
    userId?: string,
  ): DayCounts[] {
    const byDate = new Map(days.map((d) => [d, emptyDay(d)]));
    const mine = <T extends { _id: { userId: Types.ObjectId } }>(r: T) =>
      !userId || String(r._id.userId) === userId;
    for (const r of rows.resumes.filter(mine)) {
      const d = byDate.get(r._id.date);
      if (!d) continue;
      d.total += r.total;
      d.completed += r.completed;
      d.failed += r.failed;
      d.inProgress += r.inProgress;
      d.manual += r.manual;
      d.ai += r.total - r.manual;
    }
    for (const r of rows.applied.filter(mine)) {
      const d = byDate.get(r._id.date);
      if (d) d.applied += r.count;
    }
    for (const r of rows.rejected.filter(mine)) {
      const d = byDate.get(r._id.date);
      if (d) d.rejected += r.count;
    }
    return days.map((d) => byDate.get(d)!);
  }

  private summarize(daily: DayCounts[]) {
    const sum = (k: keyof Omit<DayCounts, 'date'>) =>
      daily.reduce((n, d) => n + d[k], 0);
    const active = daily.filter((d) => d.total > 0);
    const best = active.reduce<DayCounts | null>(
      (b, d) => (!b || d.total > b.total ? d : b),
      null,
    );
    const total = sum('total');
    return {
      total,
      completed: sum('completed'),
      failed: sum('failed'),
      manual: sum('manual'),
      ai: sum('ai'),
      applied: sum('applied'),
      rejected: sum('rejected'),
      activeDays: active.length,
      avgPerActiveDay: active.length
        ? Math.round((total / active.length) * 10) / 10
        : 0,
      bestDay: best ? { date: best.date, total: best.total } : null,
      failureRate: total ? Math.round((sum('failed') / total) * 1000) / 10 : 0,
    };
  }

  /** Today / 7d / 30d / streak — independent of the selected range. */
  private async kpis(userId: string, tz: string) {
    const today = dateInZone(new Date(), tz);
    const from = addDays(today, -(KPI_DAYS - 1));
    const uid = new Types.ObjectId(userId);
    const rows = await this.series({ userId: uid }, from, today, tz);
    const daily = this.fold(dateRange(from, today), rows);
    const last = (n: number) =>
      daily.slice(-n).reduce((s, d) => s + d.total, 0);
    const allTime = await this.resumeModel
      .countDocuments({ userId: uid })
      .exec();
    const active = new Set(daily.filter((d) => d.total > 0).map((d) => d.date));
    return {
      today: last(1),
      last7Days: last(7),
      last30Days: last(30),
      allTime,
      streak: currentStreak(active, today),
      appliedToday: daily[daily.length - 1].applied,
    };
  }

  async forUser(userId: string, q: StatsQueryDto) {
    const days = dateRange(q.from, q.to);
    const match = { userId: new Types.ObjectId(userId) };
    const [rows, kpis, finance] = await Promise.all([
      this.series(match, q.from, q.to, q.tz),
      this.kpis(userId, q.tz),
      this.finance.report(match, q.from, q.to, q.tz),
    ]);
    const daily = this.fold(days, rows);
    return {
      range: { from: q.from, to: q.to, tz: q.tz },
      daily,
      summary: this.summarize(daily),
      kpis,
      finance,
    };
  }

  async forUserAsAdmin(userId: string, q: StatsQueryDto) {
    if (!Types.ObjectId.isValid(userId))
      throw new NotFoundException('User not found');
    const user = await this.userModel
      .findById(userId, { name: 1, email: 1 })
      .lean()
      .exec();
    if (!user) throw new NotFoundException('User not found');
    return {
      user: { _id: String(user._id), name: user.name, email: user.email },
      ...(await this.forUser(userId, q)),
    };
  }

  async overview(q: StatsQueryDto) {
    const days = dateRange(q.from, q.to);
    const today = dateInZone(new Date(), q.tz);
    const [rows, users, lastBuilds, finance, costByUser] = await Promise.all([
      this.series({}, q.from, q.to, q.tz),
      this.userModel
        .find({}, { name: 1, email: 1, role: 1, isSuperAdmin: 1, createdAt: 1 })
        .lean()
        .exec(),
      this.resumeModel.aggregate<{
        _id: Types.ObjectId;
        last: Date;
        allTime: number;
      }>([
        {
          $group: {
            _id: '$userId',
            last: { $max: '$createdAt' },
            allTime: { $sum: 1 },
          },
        },
      ]),
      this.finance.report({}, q.from, q.to, q.tz),
      this.finance.costByUser(q.from, q.to, q.tz),
    ]);
    const lastByUser = new Map(lastBuilds.map((b) => [String(b._id), b]));
    const todayRows =
      today >= q.from && today <= q.to
        ? null
        : await this.series({}, today, today, q.tz);

    const userRows = users.map((u) => {
      const id = String(u._id);
      const daily = this.fold(days, rows, id);
      const summary = this.summarize(daily);
      const todayCount = todayRows
        ? this.fold([today], todayRows, id)[0].total
        : (daily.find((d) => d.date === today)?.total ?? 0);
      return {
        _id: id,
        name: u.name,
        email: u.email,
        role: u.role,
        isSuperAdmin: u.isSuperAdmin === true,
        today: todayCount,
        lastBuildAt: lastByUser.get(id)?.last ?? null,
        allTime: lastByUser.get(id)?.allTime ?? 0,
        cost: costByUser.get(id) ?? 0,
        summary,
        daily: daily.map((d) => d.total),
      };
    });
    userRows.sort(
      (a, b) => b.summary.total - a.summary.total || b.today - a.today,
    );

    const daily = this.fold(days, rows);
    return {
      range: { from: q.from, to: q.to, tz: q.tz, days },
      daily,
      summary: {
        ...this.summarize(daily),
        users: users.length,
        activeUsers: userRows.filter((u) => u.summary.total > 0).length,
      },
      users: userRows,
      finance,
      collector: await this.collectorHealth(q.tz),
    };
  }

  private async latestMonthlyReview() {
    const doc = await this.connection
      .collection<{ _id: string; value: object }>('collector_state')
      .findOne(
        { _id: /^monthly_review:\d{4}-\d{2}$/ },
        { sort: { _id: -1 }, projection: { value: 1 } },
      );
    return doc?.value ?? null;
  }

  private async collectorHealth(tz: string) {
    const runs = this.connection.collection<CollectorRunDoc>('collector_runs');
    const [lastRun, lastCompleted, typesenseUp, monthlyReview] =
      await Promise.all([
        runs.findOne(
          {},
          { sort: { startedAt: -1 }, projection: { errorSamples: 0 } },
        ),
        runs.findOne(
          { status: { $in: ['completed', 'stopped'] } },
          { sort: { startedAt: -1 }, projection: { errorSamples: 0 } },
        ),
        this.typesense.health(),
        this.latestMonthlyReview(),
      ]);
    const today = dateInZone(new Date(), tz);
    const { start, end } = utcCoverage(today, today);
    const jobsToday = await this.jobModel
      .aggregate<{
        n: number;
      }>([
        { $match: { postedAt: { $gte: start, $lt: end }, duplicateOf: null } },
        {
          $project: {
            d: {
              $dateToString: {
                date: '$postedAt',
                format: '%Y-%m-%d',
                timezone: tz,
              },
            },
          },
        },
        { $match: { d: today } },
        { $count: 'n' },
      ])
      .exec();
    return {
      lastRun,
      lastCompleted,
      monthlyReview,
      jobsToday: jobsToday[0]?.n ?? 0,
      totalJobs: await this.jobModel.estimatedDocumentCount().exec(),
      typesenseUp,
      ...collectorLiveness(lastRun),
    };
  }

  /** Lightweight status for the sidebar banner (any signed-in user). */
  async collectorStatus(isSuperAdmin: boolean) {
    const runs = this.connection.collection<CollectorRunDoc>('collector_runs');
    const last = await runs.findOne(
      {},
      {
        sort: { startedAt: -1 },
        projection: {
          startedAt: 1,
          finishedAt: 1,
          status: 1,
          boardsChecked: 1,
          lastProgressAt: 1,
          network: 1,
        },
      },
    );
    const [typesenseUp, monthlyReview] = await Promise.all([
      this.typesense.health(),
      isSuperAdmin ? this.latestMonthlyReview() : null,
    ]);
    return {
      typesenseUp,
      lastRun: last ?? null,
      monthlyReview,
      ...collectorLiveness(last),
    };
  }
}
