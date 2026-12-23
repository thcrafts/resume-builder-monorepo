import * as React from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { toast } from "react-toastify";
import {
  AlertTriangle,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { readStored, writeStored } from "@/lib/storage";
import { dayLabel, relativeTime } from "@/lib/time";
import {
  getCollectorStatus,
  localDayString,
  setJobApplied,
  setJobFailed,
  shiftDay,
  type CollectorStatus,
  type JobListItem,
  type JobSection,
} from "../../services/jobService";
import { socket } from "../../pages/resumes/socket";
import { formatProgressLabel, type GenerateProgress } from "../../pages/resumes/resumeListHelpers";
import { retryResume } from "../../services/resumeService";
import { markForAutoSave } from "../../utils/saveResumeFile";
import { useJobBoard } from "./JobBoardContext";
import { JobFiltersPanel } from "./JobFiltersPanel";
import { JobRow } from "./JobRow";
import { useJobList, type JobFilters } from "./useJobList";

const FILTERS_KEY = "jobBoard.filters.v1";
const APPLIED_OPEN_KEY = "jobBoard.appliedOpen";
const DEFAULT_FILTERS: JobFilters = {
  q: "",
  regions: ["Worldwide"],
  platforms: [],
  outcome: "all",
  hideClosed: false,
};

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Follows the real "today" across midnight unless the user picked a day. */
function useToday(): string {
  const [today, setToday] = React.useState(localDayString);
  React.useEffect(() => {
    const t = window.setInterval(() => setToday(localDayString()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return today;
}

const TONE_DOT = {
  pending: "bg-primary",
  generating: "bg-sky-500",
  applied: "bg-emerald-500",
} as const;

function SectionList({
  title,
  section,
  tone,
  open,
  onToggle,
  collapsible,
  selectedId,
  busyIds,
  progressByResume,
  onSelect,
  onToggleApplied,
  onToggleFailed,
  onRetry,
  onLoadMore,
  loadingMore,
  empty,
}: {
  title: string;
  section: JobSection;
  tone: keyof typeof TONE_DOT;
  open: boolean;
  onToggle?: () => void;
  collapsible?: boolean;
  selectedId: string | null;
  busyIds: Set<string>;
  progressByResume: Record<string, GenerateProgress>;
  onSelect: (job: JobListItem) => void;
  onToggleApplied: (job: JobListItem) => void;
  onToggleFailed: (job: JobListItem) => void;
  onRetry: (job: JobListItem) => void;
  onLoadMore: () => void;
  loadingMore: boolean;
  empty: React.ReactNode;
}) {
  const rejectedCount = tone === "applied" ? section.items.filter((j) => j.application?.failedAt).length : 0;
  return (
    <section aria-label={title}>
      <button
        type="button"
        onClick={onToggle}
        disabled={!collapsible}
        className="sticky top-0 z-10 flex w-full items-center gap-2 border-b border-border bg-card/95 px-3 py-2 text-left backdrop-blur disabled:cursor-default"
      >
        <span className={cn("h-2 w-2 rounded-full", TONE_DOT[tone])} aria-hidden />
        <span className="text-xs font-bold uppercase tracking-wide">{title}</span>
        <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
          {section.total}
        </span>
        {rejectedCount ? (
          <span className="rounded-full bg-rose-500/15 px-1.5 text-[11px] font-semibold tabular-nums text-rose-700 dark:text-rose-300">
            {rejectedCount} rejected
          </span>
        ) : null}
        {collapsible ? (
          <ChevronDown className={cn("ml-auto h-4 w-4 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        ) : null}
      </button>
      {open ? (
        section.items.length ? (
          <>
            <ul className="divide-y divide-border">
              {section.items.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  selected={job.id === selectedId}
                  busy={busyIds.has(job.id)}
                  progressLabel={
                    job.generation?.status === "generating"
                      ? formatProgressLabel(progressByResume[job.generation.resumeId])
                      : null
                  }
                  onSelect={onSelect}
                  onToggleApplied={onToggleApplied}
                  onToggleFailed={onToggleFailed}
                  onRetry={onRetry}
                />
              ))}
            </ul>
            {section.hasMore ? (
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="flex w-full items-center justify-center gap-2 border-t border-border py-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Load more ({section.total - section.items.length} left)
              </button>
            ) : null}
          </>
        ) : (
          <div className="px-4 py-6 text-center text-xs text-muted-foreground">{empty}</div>
        )
      ) : null}
    </section>
  );
}

function Skeleton() {
  return (
    <ul className="divide-y divide-border" aria-hidden>
      {Array.from({ length: 8 }).map((_, i) => (
        <li key={i} className="space-y-2 px-3 py-3">
          <div className="h-3.5 w-4/5 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
        </li>
      ))}
    </ul>
  );
}

export function JobSidebar({ onNavigate, onClose, accountId }: {
  onNavigate?: () => void;
  onClose?: () => void;
  accountId: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshKey, refresh } = useJobBoard();

  // A job sits under Generating while its resume is built and becomes Applied
  // only when it finishes (a failure sends it back to Not applied with a
  // Retry). Track the live step and refresh when the server reports the end.
  const [progressByResume, setProgressByResume] = React.useState<Record<string, GenerateProgress>>({});
  React.useEffect(() => {
    const onProgress = ({ id, step, index, total }: { id: string } & GenerateProgress) =>
      setProgressByResume((prev) => ({ ...prev, [String(id)]: { step, index, total } }));
    const onFinished = ({ id }: { id: string }) => {
      setProgressByResume((prev) => {
        if (!(String(id) in prev)) return prev;
        const next = { ...prev };
        delete next[String(id)];
        return next;
      });
      refresh();
    };
    socket.on("generate:progress", onProgress);
    socket.on("generate:done", onFinished);
    socket.on("generate:failed", onFinished);
    return () => {
      socket.off("generate:progress", onProgress);
      socket.off("generate:done", onFinished);
      socket.off("generate:failed", onFinished);
    };
  }, [refresh]);
  const today = useToday();
  const [pickedDay, setPickedDay] = React.useState<string | null>(null);
  const day = pickedDay ?? today;
  const isToday = day === today;

  const [filters, setFilters] = React.useState<JobFilters>(() => ({
    ...DEFAULT_FILTERS,
    ...readStored<Partial<JobFilters>>(FILTERS_KEY, {}),
    q: "",
  }));
  const [search, setSearch] = React.useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [showFilters, setShowFilters] = React.useState(false);
  const [appliedOpen, setAppliedOpen] = React.useState(() => readStored(APPLIED_OPEN_KEY, true));
  const [busyIds, setBusyIds] = React.useState<Set<string>>(new Set());
  const [status, setStatus] = React.useState<CollectorStatus | null>(null);
  const reviewStorageKey = `jobBoard.monthlyReview.dismissed.${accountId}`;
  const [dismissedReview, setDismissedReview] = React.useState(() => readStored(reviewStorageKey, ""));
  const monthlyReview = status?.monthlyReview;
  const network = status?.lastRun?.network;

  const effectiveFilters = React.useMemo(() => ({ ...filters, q: debouncedSearch }), [filters, debouncedSearch]);
  const { data, loading, error, loadingMore, newCount, reload, loadMore, updateLocal } = useJobList(
    day,
    effectiveFilters,
    isToday,
    refreshKey,
  );

  React.useEffect(() => {
    const persist: Partial<JobFilters> = { ...filters };
    delete persist.q; // search text is per-visit, not a saved filter
    writeStored(FILTERS_KEY, persist);
  }, [filters]);
  React.useEffect(() => writeStored(APPLIED_OPEN_KEY, appliedOpen), [appliedOpen]);

  React.useEffect(() => {
    let cancelled = false;
    const check = () =>
      getCollectorStatus()
        .then((s) => !cancelled && setStatus(s))
        .catch(() => !cancelled && setStatus(null));
    void check();
    const t = window.setInterval(check, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, []);

  const selectedId = React.useMemo(() => {
    if (!location.pathname.startsWith("/resumes/new")) return null;
    return new URLSearchParams(location.search).get("jobId");
  }, [location]);

  const handleSelect = React.useCallback(
    (job: JobListItem) => {
      const params = new URLSearchParams(location.pathname.startsWith("/resumes/new") ? location.search : "");
      // Picking a job starts a resume for that job: it leaves any JSON edit
      // of another resume (whose job would not match).
      params.delete("resumeId");
      params.set("jobId", job.id);
      navigate(`/resumes/new?${params.toString()}`);
      onNavigate?.();
    },
    [location, navigate, onNavigate],
  );

  const withBusy = React.useCallback(async (id: string, fn: () => Promise<void>) => {
    setBusyIds((s) => new Set(s).add(id));
    try {
      await fn();
    } finally {
      setBusyIds((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  }, []);

  const handleToggleApplied = React.useCallback(
    (job: JobListItem) =>
      void withBusy(job.id, async () => {
        const previous = job.application;
        const optimistic = previous ? null : { appliedAt: new Date().toISOString(), failedAt: null, source: "manual" as const, resumeId: null };
        updateLocal(job.id, optimistic);
        try {
          updateLocal(job.id, await setJobApplied(job.id, !previous));
          refresh(); // keep the resumes list in sync
        } catch {
          updateLocal(job.id, previous);
          toast.error("Could not update applied state");
        }
      }),
    [updateLocal, withBusy, refresh],
  );

  const handleToggleFailed = React.useCallback(
    (job: JobListItem) =>
      void withBusy(job.id, async () => {
        const previous = job.application;
        const failed = !previous?.failedAt;
        updateLocal(job.id, {
          appliedAt: previous?.appliedAt ?? new Date().toISOString(),
          source: previous?.source ?? "manual",
          resumeId: previous?.resumeId ?? null,
          failedAt: failed ? new Date().toISOString() : null,
        });
        try {
          updateLocal(job.id, await setJobFailed(job.id, failed));
          refresh(); // keep the resumes list in sync
        } catch {
          updateLocal(job.id, previous);
          toast.error("Could not update rejected state");
        }
      }),
    [updateLocal, withBusy, refresh],
  );

  const handleRetry = React.useCallback(
    (job: JobListItem) =>
      void withBusy(job.id, async () => {
        if (job.generation?.status !== "failed") return;
        try {
          await retryResume(job.generation.resumeId);
          markForAutoSave(job.generation.resumeId);
          refresh(); // the job moves to Generating
        } catch (e) {
          const err = e as { response?: { data?: { message?: string } } };
          toast.error(err.response?.data?.message || "Could not retry the resume");
        }
      }),
    [withBusy, refresh],
  );

  const filtersActive =
    filters.regions.length + filters.platforms.length + (filters.outcome !== "all" ? 1 : 0) + (filters.hideClosed ? 1 : 0);
  const narrowedOut = !loading && data && data.totalInWindow > 0 && data.notApplied.total + data.applied.total === 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      {/* Header */}
      <div className="space-y-2 border-b border-border px-3 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <Briefcase className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-bold">Remote jobs</h2>
          {data ? (
            <span className="text-xs tabular-nums text-muted-foreground">{data.totalInWindow} posted</span>
          ) : null}
          <button
            type="button"
            onClick={reload}
            title="Refresh"
            aria-label="Refresh jobs"
            className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close job board"
              className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous day"
            onClick={() => setPickedDay(shiftDay(day, -1))}
            className="rounded-md border border-border p-1.5 hover:bg-accent"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <label className="relative flex-1">
            <span className="sr-only">Posting date</span>
            <input
              type="date"
              value={day}
              max={today}
              onChange={(e) => e.target.value && setPickedDay(e.target.value === today ? null : e.target.value)}
              className="h-8 w-full rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground [color-scheme:light] dark:[color-scheme:dark]"
            />
          </label>
          <button
            type="button"
            aria-label="Next day"
            disabled={isToday}
            onClick={() => {
              const next = shiftDay(day, 1);
              setPickedDay(next >= today ? null : next);
            }}
            className="rounded-md border border-border p-1.5 hover:bg-accent disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setPickedDay(null)}
            className={cn(
              "rounded-md px-2 py-1.5 text-xs font-semibold",
              isToday ? "bg-primary text-primary-foreground" : "border border-border hover:bg-accent",
            )}
          >
            Today
          </button>
        </div>
        {!isToday ? <p className="text-[11px] text-muted-foreground">Showing postings from {dayLabel(day)}</p> : null}

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, company, location"
              aria-label="Search jobs"
              className="h-8 w-full rounded-md border border-border bg-card pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {search ? (
              <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
            className={cn(
              "relative inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium",
              showFilters || filtersActive ? "border-primary bg-primary/15" : "border-border hover:bg-accent",
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Filters
            {filtersActive ? (
              <span className="rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">{filtersActive}</span>
            ) : null}
          </button>
        </div>
      </div>

      {showFilters ? (
        <JobFiltersPanel
          filters={filters}
          onChange={setFilters}
          regionFacets={data?.facets.regions ?? []}
          platformFacets={data?.facets.platforms ?? []}
        />
      ) : null}

      {status && (!status.typesenseUp || status.stale) ? (
        <div className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-foreground">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>
            {!status.typesenseUp
              ? "Search index is offline — start Docker/Typesense (npm run infra:up)."
              : `The job collector is not running${
                  status.lastActivityAt ? ` (last active ${relativeTime(status.lastActivityAt)})` : ""
                }. Start it with npm run dev; it catches up on missed postings available from the source.`}
          </span>
        </div>
      ) : null}

      {!status?.stale && network && network.status !== "online" ? (
        <div role="status" className="border-b border-border bg-muted px-3 py-2 text-xs">
          {network.status === "paused"
            ? "Job scans paused while the collector checks its connection."
            : `Catching up on missed postings. ${network.pendingBoards.toLocaleString()} boards still pending.`}
        </div>
      ) : null}

      {monthlyReview && monthlyReview.month !== dismissedReview ? (
        <div role="status" className="flex items-start gap-2 border-b border-border bg-muted px-3 py-2 text-xs">
          <div className="flex-1">
            <p className="font-semibold">Monthly job board review · {monthlyReview.month}</p>
            <p>
              {monthlyReview.boardsAdded.toLocaleString()} verified boards added ·{" "}
              {monthlyReview.matchingJobs.toLocaleString()} new matching jobs
              {monthlyReview.status === "gaps" ? " · Completed with gaps" : ""}
            </p>
            <Link className="underline" to="/admin/overview#monthly-collector-review" onClick={onNavigate}>
              View report
            </Link>
          </div>
          <button
            type="button"
            aria-label="Dismiss monthly job board review"
            onClick={() => {
              writeStored(reviewStorageKey, monthlyReview.month);
              setDismissedReview(monthlyReview.month);
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {newCount > 0 ? (
        <button
          type="button"
          onClick={reload}
          className="mx-3 mt-2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground shadow"
        >
          {newCount} new job{newCount === 1 ? "" : "s"} · refresh
        </button>
      ) : null}

      {/* Lists */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error ? (
          <div className="m-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            {error}
            <button type="button" onClick={reload} className="mt-2 block font-semibold underline">
              Try again
            </button>
          </div>
        ) : loading && !data ? (
          <Skeleton />
        ) : data ? (
          <>
            {narrowedOut ? (
              <div className="m-3 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
                {data.totalInWindow} job{data.totalInWindow === 1 ? "" : "s"} posted {isToday ? "today" : "this day"}, none match your filters.
                <button
                  type="button"
                  className="mt-1 block font-semibold text-foreground underline"
                  onClick={() => {
                    setFilters({ ...DEFAULT_FILTERS, regions: [] });
                    setSearch("");
                  }}
                >
                  Show all regions
                </button>
              </div>
            ) : null}
            {filters.outcome !== "failed" ? (
              <SectionList
                title="Not applied"
                tone="pending"
                section={data.notApplied}
                open
                selectedId={selectedId}
                busyIds={busyIds}
                progressByResume={progressByResume}
                onSelect={handleSelect}
                onToggleApplied={handleToggleApplied}
                onToggleFailed={handleToggleFailed}
                onRetry={handleRetry}
                onLoadMore={() => void loadMore("notApplied")}
                loadingMore={loadingMore === "notApplied"}
                empty={
                  data.applied.total || data.generating.total
                    ? "You've applied to everything here 🎉"
                    : `No matching jobs ${isToday ? "yet today" : "on this day"}.`
                }
              />
            ) : null}
            {data.generating.total ? (
              <SectionList
                title="Generating"
                tone="generating"
                section={data.generating}
                open
                selectedId={selectedId}
                busyIds={busyIds}
                progressByResume={progressByResume}
                onSelect={handleSelect}
                onToggleApplied={handleToggleApplied}
                onToggleFailed={handleToggleFailed}
                onRetry={handleRetry}
                onLoadMore={() => undefined}
                loadingMore={false}
                empty={null}
              />
            ) : null}
            <SectionList
              title="Applied"
              tone="applied"
              section={data.applied}
              open={appliedOpen}
              collapsible
              onToggle={() => setAppliedOpen((v) => !v)}
              selectedId={selectedId}
              busyIds={busyIds}
              progressByResume={progressByResume}
              onSelect={handleSelect}
              onToggleApplied={handleToggleApplied}
              onToggleFailed={handleToggleFailed}
              onRetry={handleRetry}
              onLoadMore={() => void loadMore("applied")}
              loadingMore={loadingMore === "applied"}
              empty="Click a job and generate its resume — it moves here once the resume is ready."
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
