import * as React from "react";
import {
  CircleCheck,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  MailCheck,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import type { ResumeResponse } from "../../services/resumeService";
import AiVersionBadge from "../../components/resumes/AiVersionBadge";
import AtsBadge from "../../components/resumes/AtsBadge";
import { Checkbox, GeneratingSpinner } from "../../components/ui/misc";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/time";
import {
  formatProgressLabel,
  headlineTooltip,
  hueFor,
  initials,
  postingHost,
  progressFraction,
  resumeOutcome,
  ROW_GRID,
  type GenerateProgress,
} from "./resumeListHelpers";

export interface RowActions {
  select: (id: string) => void;
  viewJobDescription: (resume: ResumeResponse) => void;
  editMeta: (resume: ResumeResponse) => void;
  download: (resume: ResumeResponse) => void;
  openCoverMenu: (resume: ResumeResponse, anchor: HTMLElement) => void;
  answerQuestions: (resume: ResumeResponse) => void;
  openMoreMenu: (resume: ResumeResponse, anchor: HTMLElement) => void;
  retry: (resume: ResumeResponse) => void;
  toggleRejected: (resume: ResumeResponse) => void;
  /** Resumes not on the board: Applied ⇄ Not applied. */
  setApplied: (resume: ResumeResponse, applied: boolean) => void;
}

interface Props {
  resume: ResumeResponse;
  progress?: GenerateProgress;
  selected: boolean;
  downloaded: boolean;
  coverBusy: boolean;
  retrying: boolean;
  jobBusy: boolean;
  actions: RowActions;
}

const iconButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35";

function CompanyAvatar({ name }: { name: string }) {
  const hue = hueFor(name);
  return (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[13px] font-bold tracking-tight"
      style={{
        background: `hsl(${hue} 70% 50% / 0.14)`,
        color: `hsl(${hue} 65% 38%)`,
        boxShadow: `inset 0 0 0 1px hsl(${hue} 60% 50% / 0.22)`,
      }}
    >
      <span className="dark:brightness-[1.9]">{initials(name)}</span>
    </span>
  );
}

/** Shown next to the outcome when the resume's job isn't on the job board. */
function NotOnBoardTag({ compact }: { compact: boolean }) {
  if (compact) return null;
  return (
    <span
      className="shrink-0 text-[11px] text-muted-foreground"
      title="This job isn't on the job board, so the state is kept on the resume. It is linked if the job shows up on the board within 30 days."
    >
      Not on board
    </span>
  );
}

/**
 * Application outcome: the board job's, or the resume's own when its job
 * isn't on the board ("Not on board"). A job counts as applied only once a
 * resume for it finished: until then the pill is a plain "Generating" /
 * "Not applied" label; afterwards one pill flips Applied ⇄ Rejected.
 */
function OutcomePill({ resume, busy, onToggle, onApply, compact = false }: {
  resume: ResumeResponse;
  busy: boolean;
  onToggle: () => void;
  onApply: () => void;
  compact?: boolean;
}) {
  const outcome = resumeOutcome(resume);
  const generating = resume.status === "in_progress";
  if (!outcome) {
    return <span className="hidden text-xs text-muted-foreground/60 @3xl:inline">—</span>;
  }
  if (!outcome.appliedAt) {
    if (outcome.offBoard && !generating) {
      return (
        <span className="hidden items-center gap-2 @3xl:inline-flex">
          <button
            type="button"
            disabled={busy}
            onClick={onApply}
            title="Mark this application as applied"
            className="inline-flex h-7 min-w-[132px] items-center justify-center rounded-full border border-border px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-emerald-500/40 hover:text-emerald-700 disabled:opacity-60 dark:hover:text-emerald-300"
          >
            Not applied
          </button>
          <NotOnBoardTag compact={compact} />
        </span>
      );
    }
    return (
      <span
        title={generating ? "The job becomes Applied when this resume is ready" : "This job is not marked applied"}
        className={cn(
          "hidden h-7 min-w-[132px] items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold @3xl:inline-flex",
          generating
            ? "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "border-border text-muted-foreground",
        )}
      >
        {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {generating ? "Generating" : "Not applied"}
      </span>
    );
  }
  const rejected = !!outcome.failedAt;
  const since = rejected ? outcome.failedAt : outcome.appliedAt;
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={onToggle}
        aria-pressed={rejected}
        aria-label={rejected ? "Rejected — click to undo" : "Applied — click to mark rejected"}
        title={rejected ? "Undo: mark as still applied" : "Mark this application as rejected"}
        className={cn(
          "group/outcome relative inline-flex shrink-0 items-center gap-1.5 overflow-hidden rounded-full border font-semibold transition-colors disabled:opacity-60",
          compact ? "h-5 px-1.5 text-[10px]" : "h-7 min-w-[132px] px-2.5 text-xs",
          rejected
            ? "border-rose-500/35 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-700 dark:text-emerald-300 dark:hover:text-rose-300",
        )}
      >
        {/* Resting label */}
        <span className={cn("inline-flex items-center gap-1.5", !compact && "transition-opacity group-hover/outcome:opacity-0 group-focus-visible/outcome:opacity-0")}>
          {rejected ? <XCircle className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
          {rejected ? "Rejected" : "Applied"}
          {since && !compact ? <span className="font-normal opacity-70">· {relativeTime(since)}</span> : null}
        </span>
        {/* Hover label: what a click does */}
        {!compact ? (
          <span className="absolute inset-0 inline-flex items-center justify-center gap-1.5 opacity-0 transition-opacity group-hover/outcome:opacity-100 group-focus-visible/outcome:opacity-100">
            {rejected ? <RotateCcw className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
            {rejected ? "Undo rejected" : "Mark rejected"}
          </span>
        ) : null}
      </button>
      {outcome.offBoard ? <NotOnBoardTag compact={compact} /> : null}
    </span>
  );
}

function StatusCell({
  resume,
  progress,
  retrying,
  onRetry,
}: {
  resume: ResumeResponse;
  progress?: GenerateProgress;
  retrying: boolean;
  onRetry: () => void;
}) {
  if (resume.status === "in_progress") {
    const pct = Math.round(progressFraction(progress) * 100);
    return (
      <div className="flex min-w-0 items-center gap-2" aria-label={`Generating, ${pct}%`}>
        <GeneratingSpinner className="h-5 w-5" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium">{formatProgressLabel(progress) ?? "Tailoring…"}</div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>
    );
  }
  if (resume.status === "failed") {
    return (
      <div className="flex items-center gap-1.5">
        <span
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive"
          title={resume.failureMessage || "Generation failed"}
        >
          <span className="h-2 w-2 rounded-full bg-destructive" />
          Failed
        </span>
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-destructive/40 px-2 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive hover:text-destructive-foreground disabled:opacity-50"
          title={resume.failureMessage ? `Retry — ${resume.failureMessage}` : "Retry generation"}
        >
          {retrying ? <GeneratingSpinner className="h-3.5 w-3.5" /> : <RefreshCw className="h-3 w-3" />}
          Retry
        </button>
      </div>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-success">
      <span className="h-2 w-2 rounded-full bg-success shadow-[0_0_0_3px] shadow-success/15" />
      Ready
    </span>
  );
}

function ResumeRowImpl({ resume, progress, selected, downloaded, coverBusy, retrying, jobBusy, actions }: Props) {
  const ready = resume.status === "completed";
  const manual = resume.generationSource === "manual";
  const rejected = !!resume.job?.failedAt;
  const hasCover = !!(resume.hasCoverLetter || resume.coverLetter?.trim());
  const canViewDescription = !!(resume.hasJobDescription || resume.jobDescription);
  const host = resume.job?.url ? postingHost(resume.job.url) : null;

  return (
    <div
      onClick={canViewDescription ? (event) => {
        const target = event.target;
        if (event.defaultPrevented || !(target instanceof Element) ||
          target.closest("button, a, input, label, select, textarea, [role='button']")) return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) return;
        actions.viewJobDescription(resume);
      } : undefined}
      className={cn(
        ROW_GRID,
        "group relative min-h-[68px] border-b border-border/70 px-3 py-2.5 transition-colors hover:bg-accent/40",
        selected && "bg-primary/[0.07] hover:bg-primary/10",
        canViewDescription && "cursor-pointer",
      )}
    >
      {canViewDescription ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`View job description for ${resume.companyName}, ${resume.roleType}`}
          className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:inset-0 focus-visible:z-10 focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => actions.viewJobDescription(resume)}
        />
      ) : null}
      {/* Accent rail: red for a rejected application, primary while generating. */}
      {rejected || resume.status === "in_progress" ? (
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-2 left-0 w-[3px] rounded-r-full",
            rejected ? "bg-rose-500" : "animate-pulse bg-primary",
          )}
        />
      ) : null}

      <Checkbox
        checked={selected}
        onCheckedChange={() => actions.select(resume._id)}
        aria-label={`Select ${resume.companyName} — ${resume.roleType}`}
      />

      {/* Company + role + posting */}
      <div className="flex min-w-0 items-center gap-3">
        <CompanyAvatar name={resume.companyName} />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => actions.editMeta(resume)}
              className="group/name flex min-w-[4.5rem] shrink items-center gap-1 text-left"
              title="Rename company or role"
            >
              <span className="truncate text-sm font-semibold">{resume.companyName}</span>
              <Pencil className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/name:opacity-100" />
            </button>
            {resume.job?.url ? (
              <a
                href={resume.job.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex min-w-0 shrink-[4] items-center gap-1 rounded-full bg-sky-500/10 px-1.5 py-px text-[11px] font-medium text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
                title={`Open the original posting: ${resume.job.title}`}
              >
                <ExternalLink className="h-3 w-3 shrink-0" />
                <span className="max-w-[120px] truncate">{host ?? "Posting"}</span>
              </a>
            ) : null}
            {resume.job?.closed ? (
              <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Closed
              </span>
            ) : null}
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs text-muted-foreground" title={headlineTooltip(resume)}>
              {resume.roleType}
            </span>
            {resumeOutcome(resume)?.appliedAt ? (
              <div className="shrink-0 @3xl:hidden">
                <OutcomePill
                  resume={resume}
                  busy={jobBusy}
                  compact
                  onToggle={() => actions.toggleRejected(resume)}
                  onApply={() => actions.setApplied(resume, true)}
                />
              </div>
            ) : null}
            {ready ? <AtsBadge ats={resume.ats} /> : null}
          </div>
        </div>
      </div>

      {/* Application outcome (board job, or kept on the resume) */}
      <div className="hidden @3xl:block">
        <OutcomePill
          resume={resume}
          busy={jobBusy}
          onToggle={() => actions.toggleRejected(resume)}
          onApply={() => actions.setApplied(resume, true)}
        />
      </div>

      {/* Generation status */}
      <div className="hidden min-w-0 @3xl:block">
        <StatusCell resume={resume} progress={progress} retrying={retrying} onRetry={() => actions.retry(resume)} />
      </div>

      {/* Model */}
      <div className="hidden min-w-0 @6xl:block">
        <AiVersionBadge aiModel={resume.aiModel} aiVersion={resume.aiVersion} generationSource={resume.generationSource} />
      </div>

      {/* When */}
      <div
        className="hidden text-xs tabular-nums text-muted-foreground @6xl:block"
        title={resume.createdAt ? new Date(resume.createdAt).toLocaleString() : undefined}
      >
        {resume.createdAt ? relativeTime(resume.createdAt) : "—"}
      </div>

      {/* Actions: one primary (PDF), two quick tools, everything else in ⋯ */}
      <div className="flex items-center justify-end gap-0.5">
        <button
          type="button"
          onClick={() => actions.download(resume)}
          disabled={!ready}
          className={cn(
            "mr-1 inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors disabled:opacity-35",
            downloaded
              ? "border-success/40 bg-success/10 text-success hover:bg-success/15"
              : "border-border bg-card hover:border-primary/50 hover:bg-primary/10",
          )}
          title={downloaded ? "Download the PDF again" : "Download the resume PDF"}
        >
          {downloaded ? <CircleCheck className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
          PDF
        </button>
        <button
          type="button"
          className={cn(iconButton, "hidden @lg:inline-flex", hasCover && "text-primary")}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => actions.openCoverMenu(resume, e.currentTarget)}
          disabled={!ready || manual || coverBusy}
          title={manual ? "No cover letter for manual resumes" : hasCover ? "Cover letter (ready)" : "Generate a cover letter"}
          aria-label="Cover letter"
        >
          {coverBusy ? (
            <GeneratingSpinner className="h-4 w-4" />
          ) : hasCover ? (
            <MailCheck className="h-4 w-4" />
          ) : (
            <FileText className="h-4 w-4" />
          )}
        </button>
        <button
          type="button"
          className={cn(iconButton, "hidden @lg:inline-flex")}
          onClick={() => actions.answerQuestions(resume)}
          disabled={!ready || manual}
          title={manual ? "Not available for manual resumes" : "Answer application questions"}
          aria-label="Answer application questions"
        >
          <MessageSquare className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={iconButton}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => actions.openMoreMenu(resume, e.currentTarget)}
          title="More actions"
          aria-label="More actions"
          aria-haspopup="menu"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export const ResumeRow = React.memo(ResumeRowImpl);

