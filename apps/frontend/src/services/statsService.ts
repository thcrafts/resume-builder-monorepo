import type { CollectorNetwork, MonthlyCollectorReview } from "./jobService";
import ApiClient from "./apiClient";

const api = ApiClient.getInstance();

export interface DayCounts {
  date: string;
  total: number;
  completed: number;
  failed: number;
  inProgress: number;
  ai: number;
  manual: number;
  applied: number;
  rejected: number;
}

export interface StatsSummary {
  total: number;
  completed: number;
  failed: number;
  manual: number;
  ai: number;
  applied: number;
  rejected: number;
  activeDays: number;
  avgPerActiveDay: number;
  bestDay: { date: string; total: number } | null;
  failureRate: number;
}

export interface StatsKpis {
  today: number;
  last7Days: number;
  last30Days: number;
  allTime: number;
  streak: number;
  appliedToday: number;
}

export interface CostDay {
  date: string;
  normal: number;
  optimized: number;
  other: number;
  total: number;
}

/** OpenRouter spend from the usage ledger (USD). */
export interface FinanceReport {
  totals: {
    cost: number;
    calls: number;
    promptTokens: number;
    completionTokens: number;
    estimatedShare: number;
  };
  daily: CostDay[];
  byModel: Array<{ model: string; cost: number; calls: number; tokens: number }>;
  byPurpose: Array<{ purpose: string; cost: number; calls: number }>;
  byMode: Array<{ mode: "normal" | "optimized"; resumes: number; cost: number; avgPerResume: number }>;
  kpis: { today: number; last7Days: number; last30Days: number; allTime: number };
}

export interface UserStats {
  range: { from: string; to: string; tz: string };
  daily: DayCounts[];
  summary: StatsSummary;
  kpis: StatsKpis;
  finance: FinanceReport;
}

export interface AdminUserRow {
  _id: string;
  name: string;
  email: string;
  role: string;
  isSuperAdmin: boolean;
  today: number;
  lastBuildAt: string | null;
  allTime: number;
  /** OpenRouter spend in range (USD). */
  cost: number;
  summary: StatsSummary;
  daily: number[];
}

export type CollectorRunStatus = "running" | "completed" | "stopped" | "interrupted" | "crashed";

export interface CollectorHealth {
  monthlyReview?: MonthlyCollectorReview | null;
  lastRun: {
    startedAt?: string;
    finishedAt?: string | null;
    lastProgressAt?: string;
    status?: CollectorRunStatus;
    boardsChecked?: number;
    network?: CollectorNetwork;
    jobsUpserted?: number;
    detailsSkipped?: number;
    errors?: number;
    coverage?: {
      boardsTotal?: number;
      boardsScannedEver?: number;
      boardsDue?: number;
      hotBoards?: number;
      oldestCheckpoint?: string | null;
    };
  } | null;
  lastCompleted: { startedAt?: string; finishedAt?: string | null } | null;
  jobsToday: number;
  totalJobs: number;
  typesenseUp: boolean;
  /** A session is writing progress right now. */
  running: boolean;
  lastActivityAt: string | null;
  stale: boolean;
}

export interface AdminOverview {
  range: { from: string; to: string; tz: string; days: string[] };
  daily: DayCounts[];
  summary: StatsSummary & { users: number; activeUsers: number };
  users: AdminUserRow[];
  finance: FinanceReport;
  collector: CollectorHealth;
}

export const browserTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export async function getMyStats(from: string, to: string) {
  const { data } = await api.get<UserStats>("/api/stats/me", {
    params: { from, to, tz: browserTimeZone() },
  });
  return data;
}

export async function getAdminOverview(from: string, to: string) {
  const { data } = await api.get<AdminOverview>("/api/admin/stats", {
    params: { from, to, tz: browserTimeZone() },
  });
  return data;
}

export async function getAdminUserStats(userId: string, from: string, to: string) {
  const { data } = await api.get<UserStats & { user: { _id: string; name: string; email: string } }>(
    `/api/admin/stats/users/${userId}`,
    { params: { from, to, tz: browserTimeZone() } },
  );
  return data;
}
