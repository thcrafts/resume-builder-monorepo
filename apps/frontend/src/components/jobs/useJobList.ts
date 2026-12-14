import * as React from "react";
import {
  dayBounds,
  listJobs,
  previewNewJobs,
  type JobApplicationState,
  type JobListItem,
  type JobListResponse,
  type JobOutcome,
} from "../../services/jobService";

export interface JobFilters {
  q: string;
  regions: string[];
  platforms: string[];
  outcome: JobOutcome;
  hideClosed: boolean;
}

const PER_PAGE = 100;
const POLL_MS = 3 * 60_000;

function errorMessage(error: unknown): string {
  const e = error as { response?: { data?: { message?: string } }; message?: string };
  return e.response?.data?.message || e.message || "Could not load jobs";
}

/**
 * Move a job between sections locally after an applied/rejected change.
 * Applied wins over Generating; un-applying sends a job back to Not applied
 * (the next refresh puts it under Generating if a resume is still running).
 */
function applyLocalUpdate(
  data: JobListResponse,
  id: string,
  application: JobApplicationState | null,
  outcome: JobOutcome,
): JobListResponse {
  const find = (items: JobListItem[]) => items.find((j) => j.id === id);
  const job = find(data.notApplied.items) ?? find(data.generating.items) ?? find(data.applied.items);
  if (!job) return data;
  const isApplied = application !== null;
  const updated: JobListItem = { ...job, application, generation: isApplied ? null : job.generation };
  const without = (items: JobListItem[]) => items.filter((j) => j.id !== id);
  const replace = (items: JobListItem[]) => items.map((j) => (j.id === id ? updated : j));
  const wasApplied = !!find(data.applied.items);
  const failed = application?.failedAt != null;
  const visibleInApplied = isApplied && (outcome === "all" || (outcome === "failed" ? failed : !failed));
  const byPosted = (a: JobListItem, b: JobListItem) => b.postedAt.localeCompare(a.postedAt);

  const notAppliedItems = isApplied
    ? without(data.notApplied.items)
    : wasApplied
      ? [...data.notApplied.items, updated].sort(byPosted)
      : replace(data.notApplied.items);
  const generatingItems = isApplied ? without(data.generating.items) : replace(data.generating.items);
  const appliedItems = visibleInApplied
    ? wasApplied
      ? replace(data.applied.items)
      : [updated, ...data.applied.items].sort(byPosted)
    : without(data.applied.items);

  const withItems = (section: JobListResponse["notApplied"], items: JobListItem[]) => ({
    ...section,
    items,
    total: section.total + (items.length - section.items.length),
  });
  return {
    ...data,
    notApplied: withItems(data.notApplied, notAppliedItems),
    generating: withItems(data.generating, generatingItems),
    applied: withItems(data.applied, appliedItems),
  };
}

export function useJobList(day: string, filters: JobFilters, isToday: boolean, refreshKey: number) {
  const [data, setData] = React.useState<JobListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [loadingMore, setLoadingMore] = React.useState<"notApplied" | "applied" | null>(null);
  const [newCount, setNewCount] = React.useState(0);
  const pageRequest = React.useRef<AbortController | null>(null);
  const pages = React.useRef({ notApplied: 1, applied: 1 });
  const dataRef = React.useRef<JobListResponse | null>(null);
  dataRef.current = data;

  const query = React.useMemo(() => {
    const { from, to } = dayBounds(day);
    return { from, to, ...filters, perPage: PER_PAGE };
  }, [day, filters]);

  const load = React.useCallback(
    async (signal?: AbortSignal, silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await listJobs({ ...query, notAppliedPage: 1, appliedPage: 1 }, signal);
        pages.current = { notApplied: 1, applied: 1 };
        setData(res);
        setNewCount(0);
      } catch (e) {
        if ((e as { name?: string }).name === "CanceledError") return;
        setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [query],
  );

  // Reload on day/filter change and when other parts of the app signal a change.
  React.useEffect(() => {
    const controller = new AbortController();
    setLoadingMore(null);
    void load(controller.signal, dataRef.current !== null && refreshKey > 0);
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
    };
  }, [load, refreshKey]);

  // Today's list grows during the day: poll, but don't reshuffle what the user
  // is looking at — surface a "N new" pill instead.
  React.useEffect(() => {
    if (!isToday) return;
    const controller = new AbortController();
    let pending = false;
    const timer = window.setInterval(async () => {
      if (document.hidden || !dataRef.current || pending) return;
      pending = true;
      try {
        const res = await previewNewJobs({ ...query, perPage: 10 }, controller.signal);
        if (controller.signal.aborted || !dataRef.current) return;
        const known = new Set(dataRef.current.notApplied.items.map((j) => j.id));
        const fresh = res.total - dataRef.current.notApplied.total;
        const unseen = res.ids.filter((id) => !known.has(id)).length;
        setNewCount(Math.max(fresh, unseen, 0));
      } catch {
        // transient: next tick will retry
      } finally {
        pending = false;
      }
    }, POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [isToday, query, refreshKey]);

  const loadMore = React.useCallback(
    async (section: "notApplied" | "applied") => {
      if (!dataRef.current || pageRequest.current) return;
      const controller = new AbortController();
      pageRequest.current = controller;
      setLoadingMore(section);
      try {
        const next = pages.current[section] + 1;
        const res = await listJobs({
          ...query,
          notAppliedPage: section === "notApplied" ? next : 1,
          appliedPage: section === "applied" ? next : 1,
        }, controller.signal, section);
        if (controller.signal.aborted) return;
        pages.current[section] = next;
        setData((prev) => {
          if (!prev) return prev;
          const seen = new Set(prev[section].items.map((j) => j.id));
          return {
            ...prev,
            [section]: {
              ...res[section],
              items: [...prev[section].items, ...res[section].items.filter((j) => !seen.has(j.id))],
            },
          };
        });
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e));
      } finally {
        if (pageRequest.current === controller) {
          pageRequest.current = null;
          setLoadingMore(null);
        }
      }
    },
    [query],
  );

  const updateLocal = React.useCallback(
    (id: string, application: JobApplicationState | null) => {
      setData((prev) => (prev ? applyLocalUpdate(prev, id, application, filters.outcome) : prev));
    },
    [filters.outcome],
  );

  return {
    data,
    loading,
    error,
    loadingMore,
    newCount,
    reload: () => void load(undefined, true),
    loadMore,
    updateLocal,
  };
}
