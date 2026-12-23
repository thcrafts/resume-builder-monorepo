import { resolveApiModelId, type GenerationStep } from "@resume-builder/shared";
import type { ResumeResponse } from "../../services/resumeService";
import { localDayString } from "../../services/jobService";
import { dayLabel } from "@/lib/time";

export type GenerateProgressStep = GenerationStep;

export type GenerateProgress = {
  step: GenerateProgressStep;
  index?: number;
  total?: number;
};

/** Tabs above the list. `rejected` = the job application was marked failed. */
export type StatusTab = "all" | "completed" | "in_progress" | "failed" | "rejected" | "manual";
export type ChipFilter = StatusTab | `provider:${string}`;
type ResumeStatusTab = Exclude<StatusTab, "all" | "manual">;

export interface TabCounts {
  all: number;
  completed: number;
  in_progress: number;
  failed: number;
  rejected: number;
  manual: number;
  providers: Map<string, number>;
}

export type SortKey = "newest" | "oldest" | "company" | "role" | "status";

export const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "company", label: "Company A–Z" },
  { key: "role", label: "Role A–Z" },
  { key: "status", label: "Status" },
];

/** The provider of a resume's model ("anthropic/…" → anthropic; legacy "claude" too). */
function normalizeResumeProvider(aiModel?: string, aiVersion?: string): string {
  return resolveApiModelId(aiModel ?? "", aiVersion ?? "").split("/")[0] || "other";
}

/**
 * Applied / Rejected of a resume: its board job's application, or its own
 * when the job isn't on the board. Null = nothing to show.
 */
export function resumeOutcome(
  resume: ResumeResponse,
): { appliedAt: string | null; failedAt: string | null; offBoard: boolean } | null {
  if (resume.job) return { appliedAt: resume.job.appliedAt, failedAt: resume.job.failedAt, offBoard: false };
  if (resume.offBoard) return { ...resume.offBoard, offBoard: true };
  return null;
}

const isRejected = (resume: ResumeResponse) => !!resumeOutcome(resume)?.failedAt;

/** Generation and retry states take precedence. Finished resumes have exactly
 * one outcome tab, including older rows without a recorded generation status. */
function statusTabForResume(resume: ResumeResponse): ResumeStatusTab {
  if (resume.status === "in_progress" || resume.status === "failed") return resume.status;
  return isRejected(resume) ? "rejected" : "completed";
}

export function countResumeTabs(resumes: readonly ResumeResponse[]): TabCounts {
  const counts: TabCounts = { all: resumes.length, completed: 0, in_progress: 0, failed: 0, rejected: 0, manual: 0, providers: new Map() };
  for (const resume of resumes) {
    counts[statusTabForResume(resume)]++;
    if (resume.generationSource === "manual") counts.manual++;
    else {
      const provider = normalizeResumeProvider(resume.aiModel, resume.aiVersion);
      counts.providers.set(provider, (counts.providers.get(provider) ?? 0) + 1);
    }
  }
  return counts;
}

export const matchesChipFilter = (resume: ResumeResponse, filter: ChipFilter) => {
  switch (filter) {
    case "all":
      return true;
    case "completed":
    case "in_progress":
    case "failed":
    case "rejected":
      return statusTabForResume(resume) === filter;
    case "manual":
      return resume.generationSource === "manual";
    default: {
      const providerId = filter.slice("provider:".length);
      return (
        resume.generationSource !== "manual" &&
        normalizeResumeProvider(resume.aiModel, resume.aiVersion) === providerId
      );
    }
  }
};

/** Local fallback when search is offline: every word in company or role. */
export function matchesTextLocally(resume: ResumeResponse, q: string): boolean {
  const hay = `${resume.companyName} ${resume.roleType}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

const STATUS_ORDER: Record<string, number> = { in_progress: 0, failed: 1, completed: 2 };
const time = (r: ResumeResponse) => (r.createdAt ? Date.parse(r.createdAt) : 0);
const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

export function sortResumes(list: ResumeResponse[], key: SortKey): ResumeResponse[] {
  const out = [...list];
  switch (key) {
    case "oldest":
      return out.sort((a, b) => time(a) - time(b));
    case "company":
      return out.sort((a, b) => text(a.companyName, b.companyName) || time(b) - time(a));
    case "role":
      return out.sort((a, b) => text(a.roleType, b.roleType) || time(b) - time(a));
    case "status":
      return out.sort(
        (a, b) =>
          (STATUS_ORDER[a.status ?? "completed"] ?? 3) - (STATUS_ORDER[b.status ?? "completed"] ?? 3) ||
          time(b) - time(a),
      );
    default:
      return out.sort((a, b) => time(b) - time(a));
  }
}

export type ListItem =
  | { type: "day"; key: string; label: string; count: number }
  | { type: "row"; key: string; resume: ResumeResponse };

/** "Today", "Yesterday", or "Mon, Nov 24" for a resume's local day. */
function dayHeading(day: string, today = localDayString()): string {
  if (day === today) return "Today";
  const [y, m, d] = today.split("-").map(Number);
  if (day === localDayString(new Date(y, m - 1, d - 1))) return "Yesterday";
  return dayLabel(day);
}

/**
 * Flatten into virtual-list items. Date sorts get a heading per day (with its
 * count); other sorts are a plain list.
 */
export function toListItems(sorted: ResumeResponse[], key: SortKey): ListItem[] {
  if (key !== "newest" && key !== "oldest") {
    return sorted.map((resume) => ({ type: "row", key: resume._id, resume }));
  }
  const items: ListItem[] = [];
  let current: { type: "day"; key: string; label: string; count: number } | null = null;
  const today = localDayString();
  for (const resume of sorted) {
    const day = resume.createdAt ? localDayString(new Date(resume.createdAt)) : "unknown";
    if (!current || current.key !== `day:${day}`) {
      current = {
        type: "day",
        key: `day:${day}`,
        label: day === "unknown" ? "Undated" : dayHeading(day, today),
        count: 0,
      };
      items.push(current);
    }
    current.count += 1;
    items.push({ type: "row", key: resume._id, resume });
  }
  return items;
}

/** "greenhouse.io" from a posting URL (job-board subdomains dropped). */
export function postingHost(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^(www|jobs|boards|careers|apply|job-boards)\./, "");
    return host || null;
  } catch {
    return null;
  }
}

/** Initials for the company avatar ("Stripe" → "ST", "3Y Health" → "3H"). */
export function initials(name: string): string {
  // Split on anything that is not a letter/digit: "1-StopAsia" → 1, StopAsia.
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return "?";
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

/** Stable hue (0–359) per company, so its avatar color never changes. */
export function hueFor(name: string): number {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function formatProgressLabel(progress?: GenerateProgress): string | null {
  if (!progress) return null;
  const stepLabel =
    progress.step === "jd-requirements"
      ? "JD requirements"
      : progress.step === "ats"
        ? "ATS check"
        : progress.step === "title"
        ? "Headline"
        : progress.step === "experience"
        ? "Experience"
        : progress.step.charAt(0).toUpperCase() + progress.step.slice(1);
  if (progress.step === "experience" && progress.index != null && progress.total != null) {
    return `${stepLabel} ${progress.index}/${progress.total}`;
  }
  return stepLabel;
}

/**
 * Rough 0–1 progress through the generation steps, for the inline bar.
 * Order: JD requirements → experience → headline → summary + skills → ATS.
 */
export function progressFraction(progress?: GenerateProgress): number {
  if (!progress) return 0.05;
  switch (progress.step) {
    case "jd-requirements":
      return 0.1;
    case "experience":
      return progress.index && progress.total ? 0.1 + 0.6 * (progress.index / progress.total) : 0.4;
    case "title":
      return 0.74;
    case "summary":
      return 0.8;
    case "skills":
      return 0.9;
    case "ats":
      return 0.96;
    default:
      return 0.1;
  }
}

/**
 * Column template, shared with the list header. Container queries (on the
 * list card) so columns follow the list width, not the window: the job
 * sidebar takes a third of the screen.
 */
export const ROW_GRID =
  [
  "grid items-center gap-x-3",
  // Actions get a FIXED width (never auto): header and rows are separate
  // grids, so an auto column would size to "Actions" in one and to the
  // buttons in the other, shifting every column. 108px = PDF + menu;
  // 176px adds the cover-letter and answers buttons (shown from @lg).
  "grid-cols-[28px_minmax(0,1fr)_108px]",
  "@lg:grid-cols-[28px_minmax(0,1fr)_176px]",
  "@3xl:grid-cols-[28px_minmax(0,1fr)_164px_150px_176px]",
  "@6xl:grid-cols-[28px_minmax(0,1fr)_164px_150px_160px_80px_176px]",
].join(" ");

const HEADLINE_REASONS: Record<string, string> = {
  strict: "Strict mode keeps your profile title",
  "missing-profile-title": "Your profile has no professional title",
  "ambiguous-or-unknown-title": "The job title wasn't recognized, so your title was kept",
  "occupation-evidence-tied": "Two occupations fit the experience equally, so your title was kept",
  "occupation-unconfirmed": "The experience doesn't confirm the job's occupation, so your title was kept",
  "original-identity": "The job is the same role as your title",
  "insufficient-generated-evidence": "The experience doesn't show the job's specialty, so your title was kept",
  "supported-specialty": "Tailored: the experience shows the job's specialty",
  "supported-partial-specialty": "Partly tailored: the experience shows part of the job's specialty",
  "supported-occupation": "Tailored: the experience shows the job's occupation",
};

/** Tooltip for the role line: the posting title, the headline and why. */
export function headlineTooltip(resume: Pick<ResumeResponse, "roleType" | "headline">): string {
  const decision = resume.headline;
  if (!decision) return resume.roleType;
  const reason = HEADLINE_REASONS[decision.reason] ?? decision.reason;
  const model =
    decision.semanticStatus && !["used", "skipped"].includes(decision.semanticStatus)
      ? ` (local model ${decision.semanticStatus}: rules only)`
      : "";
  return `Job: ${resume.roleType}\nHeadline: ${decision.headline} (${decision.mode})\n${reason}${model}`;
}
