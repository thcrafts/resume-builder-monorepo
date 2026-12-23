import ApiClient from "./apiClient";

const api = ApiClient.getInstance();

export interface JobApplicationState {
  appliedAt: string;
  failedAt: string | null;
  source: "auto" | "manual";
  resumeId: string | null;
}

export interface JobListItem {
  id: string;
  title: string;
  company: string;
  /** Original posting URL (opened with Ctrl/middle click). */
  url: string;
  location: string;
  regions: string[];
  platform: string;
  postedAt: string;
  hasSalary: boolean;
  closed: boolean;
  employmentType: string | null;
  application: JobApplicationState | null;
  /** A resume is generating for this job, or its last generation failed (jobs not applied yet). */
  generation: JobGeneration | null;
}

interface JobGeneration {
  status: "generating" | "failed";
  resumeId: string;
}

export interface JobSection {
  items: JobListItem[];
  total: number;
  page: number;
  hasMore: boolean;
}

export interface FacetCount {
  value: string;
  count: number;
}

export interface JobListResponse {
  notApplied: JobSection;
  /** Jobs whose resume is being generated; they move to Applied when it finishes. */
  generating: JobSection;
  applied: JobSection;
  facets: { regions: FacetCount[]; platforms: FacetCount[] };
  totalInWindow: number;
}

export type JobOutcome = "all" | "pending" | "failed";

export interface JobListQuery {
  from: Date;
  to: Date;
  q?: string;
  regions?: string[];
  platforms?: string[];
  outcome?: JobOutcome;
  hideClosed?: boolean;
  notAppliedPage?: number;
  appliedPage?: number;
  perPage?: number;
}

export interface JobDetail {
  id: string;
  title: string;
  company: string;
  location: string;
  regions: string[];
  platform: string;
  url: string;
  postedAt: string;
  dateOnly: boolean;
  salary: string | null;
  employmentType: string | null;
  closed: boolean;
  description: string;
  descriptionSource: "ats" | "jsonld" | "ai" | "page" | null;
  descriptionMissing: boolean;
  /** The posting text mentions hybrid / on-site in a location line. */
  nonRemoteHint: boolean;
  application: JobApplicationState | null;
  /** Earlier applications to the same company + job title (newest first, max 5). */
  appliedBefore: AppliedBeforeEntry[];
}

interface AppliedBeforeEntry {
  kind: "resume" | "application";
  company: string;
  title: string;
  at: string;
  status?: string;
  failed?: boolean;
  failedAt?: string | null;
  url?: string | null;
  resumeId?: string;
  jobId?: string;
}

export interface MonthlyCollectorReview {
  month: string;
  completedAt: string;
  status: "complete" | "gaps";
  sourcesChecked: number;
  sourceFailures: string[];
  boardsChecked: number;
  boardsVerified: number;
  boardsAdded: number;
  matchingJobs: number;
  incompleteBoards: number;
  pendingRecoveryBoards?: number;
  recoveryGaps?: number;
  himalayasCoverageGap?: boolean;
  network: { bytes?: number; requests?: number; notModified?: number; recoveredJobs?: number };
}

export interface CollectorNetwork {
  status: "online" | "paused" | "recovering";
  pendingBoards: number;
  incompleteBoards: number;
  outageSince: string | null;
}

export interface CollectorStatus {
  monthlyReview?: MonthlyCollectorReview | null;
  typesenseUp: boolean;
  running: boolean;
  lastActivityAt: string | null;
  stale: boolean;
  lastRun: {
    startedAt?: string;
    finishedAt?: string | null;
    lastProgressAt?: string;
    status?: string;
    boardsChecked?: number;
    network?: CollectorNetwork;
  } | null;
}

function jobListParams(query: JobListQuery) {
  const params: Record<string, string> = {
    from: query.from.toISOString(),
    to: query.to.toISOString(),
  };
  if (query.q?.trim()) params.q = query.q.trim();
  if (query.regions?.length) params.regions = query.regions.join(",");
  if (query.platforms?.length) params.platforms = query.platforms.join(",");
  if (query.outcome && query.outcome !== "all") params.outcome = query.outcome;
  if (query.hideClosed) params.hideClosed = "true";
  if (query.notAppliedPage) params.notAppliedPage = String(query.notAppliedPage);
  if (query.appliedPage) params.appliedPage = String(query.appliedPage);
  if (query.perPage) params.perPage = String(query.perPage);
  return params;
}

export async function listJobs(query: JobListQuery, signal?: AbortSignal, section?: "notApplied" | "applied") {
  const params = jobListParams(query);
  if (section) params.view = section;
  const { data } = await api.get<JobListResponse>("/api/jobs", { params, signal });
  return data;
}

export async function previewNewJobs(query: JobListQuery, signal: AbortSignal) {
  const params = { ...jobListParams(query), view: "preview" };
  const { data } = await api.get<{ ids: string[]; total: number }>("/api/jobs", { params, signal });
  return data;
}

export async function getJob(id: string, signal?: AbortSignal) {
  // Enrichment may fetch the posting page (and run a cheap model) server-side.
  const { data } = await api.get<JobDetail>(`/api/jobs/${id}`, { signal, timeout: 60_000 });
  return data;
}

/** A board job that may be the one a resume is for (GET /api/jobs/lookup). */
export interface BoardJobCandidate {
  id: string;
  title: string;
  company: string;
  url: string;
  postedAt: string;
  closed: boolean;
  /** Same company and title: linked automatically when it's the only one. */
  exact: boolean;
  application: JobApplicationState | null;
}

/** Board jobs for a company + title typed in the resume form (empty while search is offline). */
export async function lookupBoardJobs(company: string, title: string, signal?: AbortSignal) {
  const { data } = await api.get<{ jobs: BoardJobCandidate[] }>("/api/jobs/lookup", {
    params: { company, title },
    signal,
  });
  return data.jobs;
}

export async function setJobApplied(id: string, applied: boolean) {
  const { data } = await api.put<{ application: JobApplicationState | null }>(
    `/api/jobs/${id}/application`,
    { applied },
  );
  return data.application;
}

export async function setJobFailed(id: string, failed: boolean) {
  const { data } = await api.put<{ application: JobApplicationState | null }>(
    `/api/jobs/${id}/application/failed`,
    { failed },
  );
  return data.application;
}

export async function getCollectorStatus() {
  const { data } = await api.get<CollectorStatus>("/api/jobs-status");
  return data;
}

/** Local-midnight bounds for a YYYY-MM-DD calendar day in the browser's timezone. */
export function dayBounds(day: string): { from: Date; to: Date } {
  const [y, m, d] = day.split("-").map(Number);
  return { from: new Date(y, m - 1, d), to: new Date(y, m - 1, d + 1) };
}

export function localDayString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDayString(new Date(y, m - 1, d + delta));
}
