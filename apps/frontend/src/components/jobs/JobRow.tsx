import * as React from "react";
import { Check, ExternalLink, RotateCcw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/time";
import type { JobListItem } from "../../services/jobService";

interface JobRowProps {
  job: JobListItem;
  selected: boolean;
  busy: boolean;
  onSelect: (job: JobListItem) => void;
  onToggleApplied: (job: JobListItem) => void;
  onToggleFailed: (job: JobListItem) => void;
}

const REGION_STYLE: Record<string, string> = {
  Worldwide: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  Unspecified: "bg-muted text-muted-foreground",
};

function IconButton({
  label,
  onClick,
  className,
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
        className,
      )}
    >
      {children}
    </button>
  );
}

export const JobRow = React.memo(function JobRow({
  job,
  selected,
  busy,
  onSelect,
  onToggleApplied,
  onToggleFailed,
}: JobRowProps) {
  const applied = job.application !== null;
  const failed = job.application?.failedAt != null;
  const region = job.regions[0] ?? "Unspecified";

  return (
    <li
      className={cn(
        "group relative border-l-[3px] border-transparent transition-colors",
        applied && !failed && "border-l-emerald-500 bg-emerald-500/[0.07]",
        failed && "border-l-rose-500 bg-rose-500/[0.07]",
        selected && "bg-primary/15 ring-1 ring-inset ring-primary/60",
      )}
    >
      {/* A real link: Ctrl/⌘/middle-click opens the posting; a plain click opens it in the builder. */}
      <a
        href={job.url}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onSelect(job);
        }}
        aria-current={selected ? "true" : undefined}
        className="block py-2.5 pl-3 pr-[5.5rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div
          className={cn(
            "line-clamp-2 text-sm font-semibold leading-snug text-foreground",
            failed && "text-muted-foreground line-through decoration-rose-500/60",
          )}
        >
          {job.title}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn("truncate font-medium", !failed && "text-foreground/80")}>{job.company}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{relativeTime(job.postedAt)}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <span
            className={cn(
              "rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide",
              REGION_STYLE[region] ?? "bg-violet-500/15 text-violet-700 dark:text-violet-300",
            )}
          >
            {job.regions.length > 1 ? `${region} +${job.regions.length - 1}` : region}
          </span>
          <span className="rounded bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
            {job.platform}
          </span>
          {job.hasSalary ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              $
            </span>
          ) : null}
          {job.closed ? (
            <span className="rounded bg-muted px-1.5 py-px text-[10px] font-semibold text-muted-foreground">
              Closed
            </span>
          ) : null}
          {failed ? (
            <span className="rounded bg-rose-500/15 px-1.5 py-px text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">
              Failed
            </span>
          ) : applied ? (
            <span className="rounded bg-emerald-500/15 px-1.5 py-px text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
              Applied
            </span>
          ) : null}
        </div>
      </a>

      <div className="absolute right-2 top-2 flex items-center gap-0.5">
        <IconButton label="Open original posting in a new tab" onClick={() => window.open(job.url, "_blank", "noopener,noreferrer")}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </IconButton>
        {applied ? (
          <>
            <IconButton
              label="Unmark applied"
              disabled={busy}
              onClick={() => onToggleApplied(job)}
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </IconButton>
            {/* One-click failed toggle: always visible on applied rows. */}
            <IconButton
              label={failed ? "Undo failed" : "Mark as failed"}
              disabled={busy}
              onClick={() => onToggleFailed(job)}
              className={cn(
                failed
                  ? "bg-rose-500 text-white hover:bg-rose-600 hover:text-white"
                  : "border border-rose-500/40 text-rose-600 hover:bg-rose-500 hover:text-white dark:text-rose-400",
              )}
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.5} />
            </IconButton>
          </>
        ) : (
          <IconButton
            label="Mark as applied"
            disabled={busy}
            onClick={() => onToggleApplied(job)}
            className="border border-emerald-500/40 text-emerald-600 opacity-0 hover:bg-emerald-500 hover:text-white group-hover:opacity-100 focus-visible:opacity-100 dark:text-emerald-400"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
          </IconButton>
        )}
      </div>
    </li>
  );
});
