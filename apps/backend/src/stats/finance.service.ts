import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';

import { AiUsage } from '../openrouter/schemas/ai-usage.schema';
import { addDays, dateInZone, dateRange, utcCoverage } from './stats-math';

/** Buckets on the daily cost chart. */
type CostBucket = 'normal' | 'optimized' | 'other';

export interface CostDay {
  date: string;
  normal: number;
  optimized: number;
  other: number;
  total: number;
}

export interface ModeCost {
  mode: 'normal' | 'optimized';
  resumes: number;
  cost: number;
  avgPerResume: number;
}

export interface FinanceReport {
  totals: {
    cost: number;
    calls: number;
    promptTokens: number;
    completionTokens: number;
    /** Share of cost estimated from catalog prices (OpenRouter sent none). */
    estimatedShare: number;
  };
  daily: CostDay[];
  byModel: Array<{
    model: string;
    cost: number;
    calls: number;
    tokens: number;
  }>;
  byPurpose: Array<{ purpose: string; cost: number; calls: number }>;
  byMode: ModeCost[];
  kpis: {
    today: number;
    last7Days: number;
    last30Days: number;
    allTime: number;
  };
}

interface FacetResult {
  totals: Array<{
    cost: number;
    calls: number;
    promptTokens: number;
    completionTokens: number;
    estimated: number;
  }>;
  daily: Array<{ _id: { date: string; bucket: string }; cost: number }>;
  byModel: Array<{ _id: string; cost: number; calls: number; tokens: number }>;
  byPurpose: Array<{ _id: string; cost: number; calls: number }>;
  byMode: Array<{ _id: string; cost: number; resumes: Types.ObjectId[] }>;
}

/** Dollars to 6 decimals: per-call costs are fractions of a cent. */
export const roundUsd = (n: number) => Math.round(n * 1e6) / 1e6;

/** Money report from the ai_usages ledger (OpenRouter's cost per call). */
@Injectable()
export class FinanceService {
  constructor(@InjectModel(AiUsage.name) private usageModel: Model<AiUsage>) {}

  private dayOf(tz: string) {
    return {
      $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: tz },
    };
  }

  async report(
    match: Record<string, unknown>,
    from: string,
    to: string,
    tz: string,
  ): Promise<FinanceReport> {
    const { start, end } = utcCoverage(from, to);
    const pipeline: PipelineStage[] = [
      { $match: { ...match, createdAt: { $gte: start, $lt: end } } },
      { $addFields: { day: this.dayOf(tz) } },
      // utcCoverage pads the window for time zones; trim to the exact range.
      { $match: { day: { $gte: from, $lte: to } } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                cost: { $sum: '$cost' },
                calls: { $sum: 1 },
                promptTokens: { $sum: '$promptTokens' },
                completionTokens: { $sum: '$completionTokens' },
                estimated: {
                  $sum: {
                    $cond: [{ $eq: ['$costSource', 'estimated'] }, '$cost', 0],
                  },
                },
              },
            },
          ],
          daily: [
            {
              $group: {
                _id: {
                  date: '$day',
                  bucket: {
                    $cond: [
                      { $eq: ['$purpose', 'resume'] },
                      { $ifNull: ['$mode', 'normal'] },
                      'other',
                    ],
                  },
                },
                cost: { $sum: '$cost' },
              },
            },
          ],
          byModel: [
            {
              $group: {
                _id: '$model',
                cost: { $sum: '$cost' },
                calls: { $sum: 1 },
                tokens: {
                  $sum: { $add: ['$promptTokens', '$completionTokens'] },
                },
              },
            },
            { $sort: { cost: -1 } },
            { $limit: 12 },
          ],
          byPurpose: [
            {
              $group: {
                _id: '$purpose',
                cost: { $sum: '$cost' },
                calls: { $sum: 1 },
              },
            },
            { $sort: { cost: -1 } },
          ],
          byMode: [
            { $match: { purpose: 'resume', resumeId: { $ne: null } } },
            {
              $group: {
                _id: { $ifNull: ['$mode', 'normal'] },
                cost: { $sum: '$cost' },
                resumes: { $addToSet: '$resumeId' },
              },
            },
          ],
        },
      },
    ];
    const [facets] = await this.usageModel
      .aggregate<FacetResult>(pipeline)
      .exec();
    const t = facets?.totals[0];

    const days = new Map<string, CostDay>(
      dateRange(from, to).map((d) => [
        d,
        { date: d, normal: 0, optimized: 0, other: 0, total: 0 },
      ]),
    );
    for (const row of facets?.daily ?? []) {
      const d = days.get(row._id.date);
      if (!d) continue;
      const bucket: CostBucket =
        row._id.bucket === 'optimized' || row._id.bucket === 'other'
          ? row._id.bucket
          : 'normal';
      d[bucket] = roundUsd(d[bucket] + row.cost);
      d.total = roundUsd(d.total + row.cost);
    }

    const byMode = (['normal', 'optimized'] as const).map((mode): ModeCost => {
      const row = facets?.byMode.find((m) => m._id === mode);
      const resumes = row?.resumes.length ?? 0;
      const cost = row?.cost ?? 0;
      return {
        mode,
        resumes,
        cost: roundUsd(cost),
        avgPerResume: resumes ? roundUsd(cost / resumes) : 0,
      };
    });

    return {
      totals: {
        cost: roundUsd(t?.cost ?? 0),
        calls: t?.calls ?? 0,
        promptTokens: t?.promptTokens ?? 0,
        completionTokens: t?.completionTokens ?? 0,
        estimatedShare: t?.cost
          ? Math.round((t.estimated / t.cost) * 1000) / 1000
          : 0,
      },
      daily: [...days.values()],
      byModel: (facets?.byModel ?? []).map((m) => ({
        model: m._id,
        cost: roundUsd(m.cost),
        calls: m.calls,
        tokens: m.tokens,
      })),
      byPurpose: (facets?.byPurpose ?? []).map((p) => ({
        purpose: p._id,
        cost: roundUsd(p.cost),
        calls: p.calls,
      })),
      byMode,
      kpis: await this.kpis(match, tz),
    };
  }

  /** Cost per user in the range (admin overview). */
  async costByUser(
    from: string,
    to: string,
    tz: string,
  ): Promise<Map<string, number>> {
    const { start, end } = utcCoverage(from, to);
    const rows = await this.usageModel
      .aggregate<{
        _id: Types.ObjectId;
        cost: number;
      }>([
        { $match: { createdAt: { $gte: start, $lt: end } } },
        { $addFields: { day: this.dayOf(tz) } },
        { $match: { day: { $gte: from, $lte: to } } },
        { $group: { _id: '$userId', cost: { $sum: '$cost' } } },
      ])
      .exec();
    return new Map(rows.map((r) => [String(r._id), roundUsd(r.cost)]));
  }

  /** Today / 7d / 30d / all time — independent of the selected range. */
  private async kpis(match: Record<string, unknown>, tz: string) {
    const today = dateInZone(new Date(), tz);
    const { start } = utcCoverage(addDays(today, -29), today);
    const [rows, all] = await Promise.all([
      this.usageModel
        .aggregate<{
          _id: string;
          cost: number;
        }>([
          { $match: { ...match, createdAt: { $gte: start } } },
          { $group: { _id: this.dayOf(tz), cost: { $sum: '$cost' } } },
        ])
        .exec(),
      this.usageModel
        .aggregate<{
          cost: number;
        }>([
          { $match: match },
          { $group: { _id: null, cost: { $sum: '$cost' } } },
        ])
        .exec(),
    ]);
    const lastDays = (n: number) => {
      const first = addDays(today, -(n - 1));
      return roundUsd(
        rows
          .filter((r) => r._id >= first && r._id <= today)
          .reduce((sum, r) => sum + r.cost, 0),
      );
    };
    return {
      today: lastDays(1),
      last7Days: lastDays(7),
      last30Days: lastDays(30),
      allTime: roundUsd(all[0]?.cost ?? 0),
    };
  }
}
