import * as React from "react";
import { cn } from "@/lib/utils";
import type { ResumeAts } from "../../services/resumeService";

/** Tooltip text: what the score means and which job keywords are missing. */
function atsTooltip(ats: ResumeAts): string {
  const lines = [`ATS match ${ats.score}/100 for this job.`];
  if (ats.before < ats.score) {
    lines.push(`Raised from ${ats.before} by the keyword pass.`);
  }
  lines.push(`Job title match: ${Math.round(ats.titleMatch * 100)}%.`);
  const unsupported = new Set(ats.unsupported ?? []);
  const missing = ats.required.missing.filter((k) => !unsupported.has(k));
  if (missing.length) {
    lines.push(`Missing job keywords: ${missing.join(", ")}.`);
  }
  if (unsupported.size) {
    lines.push(`You may be missing (not in your profile): ${[...unsupported].join(", ")}.`);
  }
  if (ats.added?.length) {
    lines.push(`Added for this job: ${ats.added.join(", ")}.`);
  }
  return lines.join("\n");
}

/** Small colored pill: green 80+, amber 60–79, red below 60. */
const AtsBadge: React.FC<{ ats?: ResumeAts | null; className?: string }> = ({ ats, className }) => {
  if (!ats || typeof ats.score !== "number") return null;
  const tone =
    ats.score >= 80
      ? "bg-success/12 text-success ring-success/25"
      : ats.score >= 60
        ? "bg-amber-500/12 text-amber-700 ring-amber-500/30 dark:text-amber-300"
        : "bg-rose-500/12 text-rose-700 ring-rose-500/30 dark:text-rose-300";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums ring-1 ring-inset",
        tone,
        className,
      )}
      title={atsTooltip(ats)}
      aria-label={`ATS match ${ats.score} out of 100`}
    >
      ATS {ats.score}
    </span>
  );
};

export default AtsBadge;
