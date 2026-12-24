import * as React from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Copy,
  Eye,
  FileStack,
  Pencil,
  Plus,
  RefreshCw,
  SearchX,
  Send,
  Sparkles,
  Trash2,
  Type,
  X as XIcon,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import { toast } from "react-toastify";
import {
  getResumes,
  getResumeGenerationStatuses,
  getResumeJobDescription,
  deleteResume,
  updateResume,
  bulkDeleteResumes,
  downloadCoverLetter,
  retryResume,
  regenerateResume,
  setResumeApplication,
  searchResumeIds,
  type ResumeResponse,
  type CoverLetterFormat,
  type RegenerateOptions,
} from "../../services/resumeService";
import QuestionsDialog from "../../components/resumes/QuestionsDialog";
import RegenerateDialog from "../../components/resumes/RegenerateDialog";
import { useAiModels } from "../../components/common/AiModelsContext";
import { loadDownloadedResumePdfIds, markResumePdfDownloaded } from "../../constants/downloadedResumePdfs";
import { getAxiosErrorStatus } from "../../utils/authSession";
import { fallbackAnchorDownload, getFilenameFromContentDisposition } from "../../utils/downloadPdfWithOverwrite";
import { markForAutoSave, saveResumeFile } from "../../utils/saveResumeFile";
import { useGenerationEvents } from "./useGenerationEvents";
import { socket } from "./socket";
import {
  ROW_GRID,
  countResumeTabs,
  matchesChipFilter,
  matchesTextLocally,
  sortResumes,
  toListItems,
  type ChipFilter,
  type SortKey,
} from "./resumeListHelpers";
import { ResumeRow, type RowActions } from "./ResumeRow";
import { ResumeToolbar } from "./ResumeToolbar";
import { Button } from "../../components/ui/button";
import { PageHeader } from "../../components/layout/PageHeader";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Dialog } from "../../components/ui/dialog";
import { Checkbox } from "../../components/ui/misc";
import { cn } from "../../lib/utils";
import { readStored, writeStored } from "../../lib/storage";
import { localDayString, setJobFailed } from "../../services/jobService";
import { useJobBoard } from "../../components/jobs/JobBoardContext";
import { errorMessage } from "../../lib/apiError";

const SORT_KEY = "resumes.sort";
const ROW_HEIGHT = 69;
const DAY_HEIGHT = 40;

type MenuState = { kind: "cover" | "more"; resume: ResumeResponse; top: number; left: number } | null;


const Resumes: React.FC = () => {
  const { catalog } = useAiModels();
  const navigate = useNavigate();
  const [resumes, setResumes] = React.useState<ResumeResponse[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [filter, setFilter] = React.useState<ChipFilter>("all");
  const [sort, setSort] = React.useState<SortKey>(() => readStored<SortKey>(SORT_KEY, "newest"));
  React.useEffect(() => writeStored(SORT_KEY, sort), [sort]);

  // ---- search ------------------------------------------------------------------
  const [query, setQuery] = React.useState("");
  /** Typesense ids for `query`; null = offline (local match); undefined = pending. */
  const [matchIds, setMatchIds] = React.useState<{ q: string; ids: Set<string> | null } | null>(null);
  const [searching, setSearching] = React.useState(false);

  React.useEffect(() => {
    const q = query.trim();
    if (!q) {
      setMatchIds(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchResumeIds(q, controller.signal)
        .then((ids) => setMatchIds({ q, ids: ids ? new Set(ids) : null }))
        .catch((error: { name?: string }) => {
          if (error.name !== "CanceledError") setMatchIds({ q, ids: null });
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  // ---- data --------------------------------------------------------------------
  const loadAbortRef = React.useRef<AbortController | null>(null);
  const loadResumes = React.useCallback(async (options?: { silent?: boolean }) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    try {
      setResumes(await getResumes(undefined, controller.signal));
      setLoaded(true);
    } catch (error: unknown) {
      if ((error as { name?: string }).name === "CanceledError") return;
      if (getAxiosErrorStatus(error) === 401) return;
      if (!options?.silent) toast.error("Failed to load resumes");
      setLoaded(true);
    }
  }, []);
  const loadRef = React.useRef(loadResumes);
  React.useEffect(() => {
    loadRef.current = loadResumes;
  }, [loadResumes]);
  React.useEffect(() => {
    void loadResumes();
    return () => loadAbortRef.current?.abort();
  }, [loadResumes]);

  // Socket events update the list immediately. Poll only the active IDs as a fallback.
  const { refreshKey: jobBoardKey, refresh: refreshJobBoard } = useJobBoard();
  const activeResumeIds = React.useMemo(
    () => resumes.filter((resume) => resume.status === "in_progress").map((resume) => resume._id).sort().join(","),
    [resumes],
  );
  React.useEffect(() => {
    if (!activeResumeIds) return;
    const ids = activeResumeIds.split(",");
    const controller = new AbortController();
    let pending = false;
    const check = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        for (let offset = 0; offset < ids.length; offset += 100) {
          const batch = ids.slice(offset, offset + 100);
          const statuses = await getResumeGenerationStatuses(batch, controller.signal);
          if (controller.signal.aborted) return;
          if (statuses.length !== batch.length || statuses.some(({ status }) => status !== "in_progress")) {
            await loadRef.current({ silent: true });
            // Without the socket the job board never hears it finished either.
            if (!socket.connected) refreshJobBoard();
            break;
          }
        }
      } catch {
        // Retry on the next scheduled check.
      } finally {
        pending = false;
      }
    };
    // Socket events normally report the end; while connected the poll is only
    // a safety net (every 30 s), while disconnected it runs every 5 s.
    let lastCheck = 0;
    const tick = () => {
      if (socket.connected && Date.now() - lastCheck < 30_000) return;
      lastCheck = Date.now();
      void check();
    };
    const id = window.setInterval(tick, 5000);
    const onVisibility = () => { if (!document.hidden) void check(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeResumeIds, refreshJobBoard]);

  // One reload for a burst of triggers: a finished generation fires both the
  // socket event here and a job-board refresh from the sidebar.
  const reloadTimerRef = React.useRef<number | undefined>(undefined);
  const reloadSoon = React.useCallback(() => {
    window.clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = window.setTimeout(() => void loadRef.current({ silent: true }), 200);
  }, []);
  React.useEffect(() => () => window.clearTimeout(reloadTimerRef.current), []);

  const { generateProgressById, clearProgress } = useGenerationEvents(resumes, setResumes, reloadSoon);

  React.useEffect(() => {
    if (jobBoardKey > 0) reloadSoon();
  }, [jobBoardKey, reloadSoon]);

  // ---- derived -----------------------------------------------------------------
  const counts = React.useMemo(() => countResumeTabs(resumes), [resumes]);

  const providers = React.useMemo(() => {
    const ordered = (catalog?.providers ?? []).map((p) => p.id).filter((id) => counts.providers.has(id));
    for (const id of counts.providers.keys()) if (!ordered.includes(id)) ordered.push(id);
    return ordered;
  }, [catalog, counts.providers]);

  const trimmed = query.trim();
  const settled = matchIds && matchIds.q === trimmed;
  const searchOffline = !!settled && matchIds.ids === null;

  const visible = React.useMemo(() => {
    let list = filter === "all" ? resumes : resumes.filter((r) => matchesChipFilter(r, filter));
    if (trimmed) {
      // Until Typesense answers (or when it is offline), match locally so
      // typing never waits; Typesense then adds typo-tolerant hits.
      list = settled && matchIds.ids ? list.filter((r) => matchIds.ids!.has(r._id)) : list.filter((r) => matchesTextLocally(r, trimmed));
    }
    return sortResumes(list, sort);
  }, [resumes, filter, trimmed, settled, matchIds, sort]);

  const items = React.useMemo(() => toListItems(visible, sort), [visible, sort]);
  const todayCount = React.useMemo(() => {
    const today = localDayString();
    return resumes.filter((r) => r.createdAt && localDayString(new Date(r.createdAt)) === today).length;
  }, [resumes]);

  // Drop selections that are no longer visible.
  React.useEffect(() => {
    setSelected((prev) => {
      if (!prev.size) return prev;
      const ids = new Set(visible.map((r) => r._id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visible]);

  // ---- virtual list ------------------------------------------------------------
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i]?.type === "day" ? DAY_HEIGHT : ROW_HEIGHT),
    getItemKey: (i) => items[i]?.key ?? i,
    overscan: 10,
  });
  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [filter, sort, trimmed]);

  // ---- per-row state -----------------------------------------------------------
  const [downloaded, setDownloaded] = React.useState<Set<string>>(() => loadDownloadedResumePdfIds());
  const [coverBusy, setCoverBusy] = React.useState<Set<string>>(new Set());
  const [retryingId, setRetryingId] = React.useState<string | null>(null);
  const [regenTarget, setRegenTarget] = React.useState<ResumeResponse | null>(null);
  const [jobBusy, setJobBusy] = React.useState<Set<string>>(new Set());
  const [menu, setMenu] = React.useState<MenuState>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  /** The button that opened the menu: focus returns there on Escape. */
  const menuAnchorRef = React.useRef<HTMLElement | null>(null);
  const [metaResume, setMetaResume] = React.useState<ResumeResponse | null>(null);
  const [metaCompany, setMetaCompany] = React.useState("");
  const [metaRole, setMetaRole] = React.useState("");
  const [savingMeta, setSavingMeta] = React.useState(false);
  const [questionsId, setQuestionsId] = React.useState<string | null>(null);
  const [jd, setJd] = React.useState<{ text?: string; failed?: boolean } | null>(null);
  const jdRequest = React.useRef<{ id: string; controller: AbortController } | null>(null);
  const jdTrigger = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => () => jdRequest.current?.controller.abort(), []);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  React.useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(null);
    const items = () =>
      [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    // Keyboard: focus starts on the first item; arrows, Home and End move;
    // Escape closes and returns to the button; Tab closes.
    items()[0]?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        menuAnchorRef.current?.focus();
        return;
      }
      if (e.key === "Tab") return setMenu(null);
      const list = items();
      if (!list.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const at = list.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === "Home" ? 0
        : e.key === "End" ? list.length - 1
        : e.key === "ArrowDown" ? (at + 1) % list.length
        : (at - 1 + list.length) % list.length;
      list[next].focus();
    };
    const onScroll = () => setMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    const el = scrollRef.current;
    el?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
      el?.removeEventListener("scroll", onScroll);
    };
  }, [menu]);

  const toggleIn = (set: React.Dispatch<React.SetStateAction<Set<string>>>, id: string, on: boolean) =>
    set((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  // ---- handlers ----------------------------------------------------------------
  const handleDownload = async (resume: ResumeResponse) => {
    try {
      // Saves into the resume folder (or downloads); it shows its own toast.
      const result = await saveResumeFile(resume._id, "resume");
      if (result.mode !== "failed") {
        markResumePdfDownloaded(resume._id);
        toggleIn(setDownloaded, resume._id, true);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return void toast.info("Download cancelled");
      toast.error("Failed to download resume");
    }
  };

  const saveBlob = (blob: Blob, headers: Record<string, string>, fallback: string) =>
    fallbackAnchorDownload(blob, getFilenameFromContentDisposition(headers["content-disposition"], fallback));

  const handleCoverLetter = async (resume: ResumeResponse, format: CoverLetterFormat) => {
    setMenu(null);
    toggleIn(setCoverBusy, resume._id, true);
    const had = !!(resume.hasCoverLetter || resume.coverLetter?.trim());
    try {
      if (format === "pdf") {
        // Saves into the resume folder (or downloads); it shows its own toast.
        const result = await saveResumeFile(resume._id, "cover-letter");
        if (result.mode === "failed") return;
      } else {
        const response = await downloadCoverLetter(resume._id, format);
        saveBlob(response.data, response.headers, "Cover Letter.txt");
        toast.success(had ? "Cover letter downloaded as TXT" : "Cover letter written and downloaded as TXT");
      }
      setResumes((prev) => prev.map((r) => (r._id === resume._id ? { ...r, hasCoverLetter: true } : r)));
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") return void toast.info("Download cancelled");
      toast.error(errorMessage(error, "Failed to download cover letter"));
    } finally {
      toggleIn(setCoverBusy, resume._id, false);
    }
  };

  const handleRestart = async (resume: ResumeResponse, mode: "retry" | "regenerate", options?: RegenerateOptions) => {
    setMenu(null);
    setRetryingId(resume._id);
    try {
      await (mode === "regenerate" ? regenerateResume(resume._id, options) : retryResume(resume._id));
      markForAutoSave(resume._id);
      clearProgress(resume._id);
      setResumes((prev) =>
        prev.map((r) =>
          r._id === resume._id
            ? { ...r, status: "in_progress", headlineMode: options?.headlineMode ?? r.headlineMode, failureMessage: undefined, hasCoverLetter: mode === "regenerate" ? false : r.hasCoverLetter }
            : r,
        ),
      );
      toast.success(mode === "regenerate" ? "Regenerating the resume" : "Generation restarted");
    } catch (error) {
      toast.error(errorMessage(error, mode === "regenerate" ? "Failed to regenerate" : "Failed to retry"));
    } finally {
      setRetryingId(null);
    }
  };

  /** Applied / Rejected / Not applied kept on a resume whose job isn't on the board. */
  const changeOffBoard = async (resume: ResumeResponse, change: { applied?: boolean; failed?: boolean }) => {
    const before = resume.offBoard ?? { appliedAt: null, failedAt: null };
    const now = new Date().toISOString();
    const guess =
      change.failed !== undefined
        ? { appliedAt: before.appliedAt ?? now, failedAt: change.failed ? now : null }
        : change.applied
          ? { appliedAt: before.appliedAt ?? now, failedAt: before.failedAt }
          : { appliedAt: null, failedAt: null };
    const patch = (offBoard: typeof before) =>
      setResumes((prev) => prev.map((r) => (r._id === resume._id ? { ...r, offBoard } : r)));
    toggleIn(setJobBusy, resume._id, true);
    patch(guess);
    try {
      patch(await setResumeApplication(resume._id, change));
    } catch {
      patch(before);
      toast.error("Could not update the application");
    } finally {
      toggleIn(setJobBusy, resume._id, false);
    }
  };

  const handleSetApplied = (resume: ResumeResponse, applied: boolean) => {
    setMenu(null);
    if (!resume.job) void changeOffBoard(resume, { applied });
  };

  const handleToggleRejected = async (resume: ResumeResponse) => {
    const job = resume.job;
    if (!job) {
      if (resume.offBoard?.appliedAt) await changeOffBoard(resume, { failed: !resume.offBoard.failedAt });
      return;
    }
    const failed = !job.failedAt;
    const patch = (failedAt: string | null) =>
      setResumes((prev) => prev.map((r) => (r.job?.id === job.id && r.job ? { ...r, job: { ...r.job, failedAt } } : r)));
    toggleIn(setJobBusy, job.id, true);
    patch(failed ? new Date().toISOString() : null);
    try {
      const application = await setJobFailed(job.id, failed);
      patch(application?.failedAt ?? null);
      refreshJobBoard();
    } catch {
      patch(job.failedAt);
      toast.error("Could not update the application");
    } finally {
      toggleIn(setJobBusy, job.id, false);
    }
  };

  const openMeta = (resume: ResumeResponse) => {
    setMenu(null);
    setMetaResume(resume);
    setMetaCompany(resume.companyName);
    setMetaRole(resume.roleType);
  };

  const saveMeta = async () => {
    if (!metaResume) return;
    const companyName = metaCompany.trim();
    const roleType = metaRole.trim();
    if (!companyName || !roleType) return void toast.warning("Company name and role are required");
    setSavingMeta(true);
    try {
      const updated = await updateResume(metaResume._id, { companyName, roleType });
      setResumes((prev) =>
        prev.map((r) => (r._id === String(updated._id) ? { ...r, companyName: updated.companyName, roleType: updated.roleType } : r)),
      );
      toast.success("Company and role updated");
      setMetaResume(null);
    } catch (error) {
      toast.error(errorMessage(error, "Failed to update resume"));
    } finally {
      setSavingMeta(false);
    }
  };

  const editAsJson = (resume: ResumeResponse) => {
    setMenu(null);
    if (resume.status !== "completed") return void toast.warning("Only completed resumes can be edited");
    navigate(`/resumes/new?fromJson=1&resumeId=${encodeURIComponent(resume._id)}`);
  };

  const closeJd = () => {
    jdRequest.current?.controller.abort();
    jdRequest.current = null;
    setJd(null);
    const trigger = jdTrigger.current;
    jdTrigger.current = null;
    if (trigger?.isConnected) trigger.focus();
  };

  const viewJd = async (resume: ResumeResponse) => {
    if (jdRequest.current?.id === resume._id) return;
    if (!jdRequest.current && document.activeElement instanceof HTMLElement) {
      jdTrigger.current = document.activeElement;
    }
    setMenu(null);
    jdRequest.current?.controller.abort();
    const controller = new AbortController();
    jdRequest.current = { id: resume._id, controller };
    if (resume.jobDescription) {
      setJd({ text: resume.jobDescription });
      return;
    }
    setJd({});
    try {
      const text = await getResumeJobDescription(resume._id, controller.signal);
      if (!controller.signal.aborted) setJd({ text });
    } catch {
      if (!controller.signal.aborted) setJd({ failed: true });
    }
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await deleteResume(deleteId);
      setResumes((prev) => prev.filter((r) => r._id !== deleteId));
      toast.success("Resume deleted");
      setDeleteId(null);
    } catch {
      toast.error("Failed to delete resume");
    } finally {
      setDeleting(false);
    }
  };

  const confirmBulkDelete = async () => {
    setDeleting(true);
    try {
      const result = await bulkDeleteResumes({ ids: [...selected] });
      toast.success(`Deleted ${result.deleted} resume(s)${result.failed.length ? `, ${result.failed.length} failed` : ""}`);
      setSelected(new Set());
      setBulkDeleteOpen(false);
      await loadResumes();
    } catch {
      toast.error("Failed to delete resumes");
    } finally {
      setDeleting(false);
    }
  };

  const anchorMenu = (kind: "cover" | "more", resume: ResumeResponse, anchor: HTMLElement) => {
    menuAnchorRef.current = anchor;
    const rect = anchor.getBoundingClientRect();
    const width = kind === "more" ? 216 : 176;
    const height = kind === "more" ? 236 : 92;
    const below = rect.bottom + 6 + height < window.innerHeight;
    setMenu((m) =>
      m?.resume._id === resume._id && m.kind === kind
        ? null
        : {
            kind,
            resume,
            top: below ? rect.bottom + 6 : rect.top - 6 - height,
            left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
          },
    );
  };

  // Rows are memoized: hand them stable callbacks that always see fresh state.
  const latest = React.useRef({ handleDownload, openMeta, handleRestart, handleToggleRejected, handleSetApplied, anchorMenu, viewJd });
  const selectedRef = React.useRef(selected);
  React.useLayoutEffect(() => {
    latest.current = { handleDownload, openMeta, handleRestart, handleToggleRejected, handleSetApplied, anchorMenu, viewJd };
    selectedRef.current = selected;
  });
  const actions = React.useMemo<RowActions>(
    () => ({
      select: (id) => toggleIn(setSelected, id, !selectedRef.current.has(id)),
      viewJobDescription: (r) => void latest.current.viewJd(r),
      editMeta: (r) => latest.current.openMeta(r),
      download: (r) => void latest.current.handleDownload(r),
      openCoverMenu: (r, el) => latest.current.anchorMenu("cover", r, el),
      answerQuestions: (r) => setQuestionsId(r._id),
      openMoreMenu: (r, el) => latest.current.anchorMenu("more", r, el),
      retry: (r) => void latest.current.handleRestart(r, "retry"),
      toggleRejected: (r) => void latest.current.handleToggleRejected(r),
      setApplied: (r, applied) => latest.current.handleSetApplied(r, applied),
    }),
    [],
  );

  const allSelected = visible.length > 0 && selected.size === visible.length;
  const someSelected = selected.size > 0 && !allSelected;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r._id)));

  const menuItem =
    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40";

  // ---- render ------------------------------------------------------------------
  return (
    <div className="mx-auto flex h-full max-w-[1400px] flex-col gap-4">
      <PageHeader
        icon={FileStack}
        title="Resumes"
        subtitle={
          loaded ? (
            <>
              <span className="font-semibold text-foreground tabular-nums">{counts.all.toLocaleString()}</span> built
              {" · "}
              <span className="font-semibold text-foreground tabular-nums">{todayCount}</span> today
              {counts.in_progress ? (
                <>
                  {" · "}
                  <span className="font-semibold text-foreground tabular-nums">{counts.in_progress}</span> generating
                </>
              ) : null}
            </>
          ) : (
            "Loading…"
          )
        }
        actions={
          <Link to="/resumes/new">
            <Button type="button" className="shadow-md shadow-primary/25">
              <Sparkles className="h-4 w-4" />
              Generate resume
            </Button>
          </Link>
        }
      />

      <ResumeToolbar
        query={query}
        onQueryChange={setQuery}
        searching={searching}
        searchOffline={searchOffline}
        filter={filter}
        onFilterChange={setFilter}
        counts={counts}
        providers={providers}
        sort={sort}
        onSortChange={setSort}
      />

      {/* List */}
      <div className="@container flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div
          className={cn(
            ROW_GRID,
            // Same scrollbar gutter as the list below, so columns line up.
            "overflow-y-hidden border-b border-border bg-muted/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground [scrollbar-gutter:stable]",
          )}
        >
          <Checkbox
            checked={allSelected}
            indeterminate={someSelected}
            onCheckedChange={toggleAll}
            aria-label="Select all visible resumes"
            disabled={!visible.length}
          />
          <span>
            {trimmed || filter !== "all" ? `${visible.length.toLocaleString()} of ${counts.all.toLocaleString()}` : "Company & role"}
          </span>
          <span className="hidden @3xl:block">Application</span>
          <span className="hidden @3xl:block">Status</span>
          <span className="hidden @6xl:block">Model</span>
          <span className="hidden @6xl:block">Created</span>
          <span className="pr-1 text-right">Actions</span>
        </div>

        {!loaded ? (
          <div className="space-y-px p-3" aria-label="Loading resumes">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="flex h-[60px] items-center gap-3 px-1">
                <div className="h-9 w-9 animate-pulse rounded-lg bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-40 animate-pulse rounded bg-muted" />
                  <div className="h-2.5 w-64 animate-pulse rounded bg-muted/70" />
                </div>
              </div>
            ))}
          </div>
        ) : counts.all === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <Sparkles className="h-6 w-6" />
            </span>
            <div>
              <div className="font-semibold">No resumes yet</div>
              <p className="text-sm text-muted-foreground">Pick a job from the board on the left, or start one by hand.</p>
            </div>
            <Link to="/resumes/new">
              <Button type="button">
                <Plus className="h-4 w-4" /> Generate your first resume
              </Button>
            </Link>
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
            <SearchX className="h-8 w-8 text-muted-foreground" />
            <div>
              <div className="font-semibold">Nothing matches</div>
              <p className="text-sm text-muted-foreground">
                {trimmed ? `No company or role matches “${trimmed}”` : "No resumes in this view"}
                {filter !== "all" ? " with the current filter." : "."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              <XIcon className="h-4 w-4" /> Clear search and filters
            </Button>
          </div>
        ) : (
          <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]" role="list" aria-label="Resumes">
            <div style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
              {virtualizer.getVirtualItems().map((v) => {
                const item = items[v.index];
                return (
                  <div
                    key={v.key}
                    data-index={v.index}
                    ref={virtualizer.measureElement}
                    className="absolute left-0 top-0 w-full"
                    style={{ transform: `translateY(${v.start}px)` }}
                    role="listitem"
                  >
                    {item.type === "day" ? (
                      <div className="flex h-10 items-end gap-2 border-b border-border/70 bg-gradient-to-b from-transparent to-muted/40 px-4 pb-1.5">
                        <span className="text-xs font-bold uppercase tracking-wider">{item.label}</span>
                        <span className="rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold tabular-nums text-foreground">
                          {item.count}
                        </span>
                      </div>
                    ) : (
                      <ResumeRow
                        resume={item.resume}
                        progress={generateProgressById[item.resume._id]}
                        selected={selected.has(item.resume._id)}
                        downloaded={downloaded.has(item.resume._id)}
                        coverBusy={coverBusy.has(item.resume._id)}
                        retrying={retryingId === item.resume._id}
                        jobBusy={jobBusy.has(item.resume.job?.id ?? item.resume._id)}
                        actions={actions}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Floating bulk bar */}
      {selected.size > 0 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-border bg-popover/95 py-1.5 pl-4 pr-1.5 shadow-2xl backdrop-blur">
            <span className="text-sm font-semibold tabular-nums">{selected.size} selected</span>
            {!allSelected ? (
              <button type="button" onClick={toggleAll} className="text-xs font-medium text-primary hover:underline">
                Select all {visible.length.toLocaleString()}
              </button>
            ) : null}
            <Button type="button" size="sm" variant="destructive" className="rounded-full" onClick={() => setBulkDeleteOpen(true)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Clear selection"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Row menus */}
      {menu ? (
        <div
          ref={menuRef}
          role="menu"
          className="fixed z-50 rounded-lg border border-border bg-popover p-1 shadow-xl"
          style={{ top: menu.top, left: menu.left, width: menu.kind === "more" ? 216 : 176 }}
        >
          {menu.kind === "cover" ? (
            <>
              <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Cover letter
              </div>
              <button type="button" role="menuitem" className={menuItem} onClick={() => void handleCoverLetter(menu.resume, "pdf")}>
                Download PDF
              </button>
              <button type="button" role="menuitem" className={menuItem} onClick={() => void handleCoverLetter(menu.resume, "txt")}>
                Download TXT
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className={menuItem}
                disabled={!(menu.resume.hasJobDescription || menu.resume.jobDescription)}
                onClick={() => void viewJd(menu.resume)}
              >
                <Eye className="h-4 w-4 text-muted-foreground" /> View job description
              </button>
              <button type="button" role="menuitem" className={menuItem} onClick={() => openMeta(menu.resume)}>
                <Type className="h-4 w-4 text-muted-foreground" /> Rename company / role
              </button>
              <button
                type="button"
                role="menuitem"
                className={menuItem}
                disabled={menu.resume.status !== "completed"}
                onClick={() => void editAsJson(menu.resume)}
              >
                <Pencil className="h-4 w-4 text-muted-foreground" /> Edit as JSON
              </button>
              <button
                type="button"
                role="menuitem"
                className={menuItem}
                disabled={menu.resume.status !== "completed" || menu.resume.generationSource === "manual" || retryingId === menu.resume._id}
                onClick={() => {
                  setRegenTarget(menu.resume);
                  setMenu(null);
                }}
              >
                <RefreshCw className="h-4 w-4 text-muted-foreground" /> Regenerate…
              </button>
              {!menu.resume.job && menu.resume.status === "completed" ? (
                <button
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => handleSetApplied(menu.resume, !menu.resume.offBoard?.appliedAt)}
                >
                  <Send className="h-4 w-4 text-muted-foreground" />
                  {menu.resume.offBoard?.appliedAt ? "Mark as not applied" : "Mark as applied"}
                </button>
              ) : null}
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                className={cn(menuItem, "text-destructive hover:bg-destructive/10")}
                onClick={() => {
                  setDeleteId(menu.resume._id);
                  setMenu(null);
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            </>
          )}
        </div>
      ) : null}

      <RegenerateDialog
        resume={regenTarget}
        onClose={() => setRegenTarget(null)}
        onConfirm={(resume, options) => {
          setRegenTarget(null);
          void handleRestart(resume, "regenerate", options);
        }}
      />

      <Dialog
        open={Boolean(metaResume)}
        onOpenChange={(open) => !open && !savingMeta && setMetaResume(null)}
        title="Rename company & role"
        description="Changes how this resume appears in your list. The PDF is unchanged."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setMetaResume(null)} disabled={savingMeta}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void saveMeta()} disabled={savingMeta}>
              {savingMeta ? "Saving…" : "Save"}
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void saveMeta();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="metadata-company">Company name</Label>
            <Input id="metadata-company" value={metaCompany} onChange={(e) => setMetaCompany(e.target.value)} disabled={savingMeta} autoFocus />
          </div>
          <div className="space-y-2">
            <Label htmlFor="metadata-role">Role</Label>
            <Input id="metadata-role" value={metaRole} onChange={(e) => setMetaRole(e.target.value)} disabled={savingMeta} />
          </div>
          <button type="submit" hidden />
        </form>
      </Dialog>

      <Dialog
        open={deleteId !== null}
        onOpenChange={(open) => !open && setDeleteId(null)}
        title="Delete resume?"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setDeleteId(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmDelete()} disabled={deleting}>
              <Trash2 className="h-4 w-4" />
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </>
        }
      >
        <p className="text-sm">This resume and its cover letter are removed for good.</p>
      </Dialog>

      <Dialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Delete ${selected.size} resume${selected.size === 1 ? "" : "s"}?`}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setBulkDeleteOpen(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmBulkDelete()} disabled={deleting}>
              <Trash2 className="h-4 w-4" />
              {deleting ? "Deleting…" : `Delete ${selected.size}`}
            </Button>
          </>
        }
      >
        <p className="text-sm">The selected resumes and their cover letters are removed for good.</p>
      </Dialog>

      <QuestionsDialog open={questionsId !== null} resumeId={questionsId} handleClose={() => setQuestionsId(null)} />

      <Dialog
        open={jd !== null}
        onOpenChange={(open) => !open && closeJd()}
        title="Job description"
        className="max-w-2xl"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={!jd?.text}
              onClick={() =>
                void navigator.clipboard
                  .writeText(jd?.text ?? "")
                  .then(() => toast.success("Copied"))
                  .catch(() => toast.error("Could not copy"))
              }
            >
              <Copy className="h-4 w-4" /> Copy
            </Button>
            <Button type="button" variant="secondary" onClick={closeJd} autoFocus>
              Close
            </Button>
          </>
        }
      >
        {jd?.failed ? (
          <p role="alert" className="text-sm text-destructive">Could not load the job description.</p>
        ) : jd?.text === undefined ? (
          <p role="status" className="text-sm text-muted-foreground">Loading job description…</p>
        ) : (
          <p className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words text-sm">
            {jd.text || "No job description is available."}
          </p>
        )}
      </Dialog>

    </div>
  );
};

export default Resumes;
