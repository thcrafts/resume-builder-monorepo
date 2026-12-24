import * as React from "react";
import { Link2, Search } from "lucide-react";
import { shortDate } from "@/lib/time";
import { lookupBoardJobs, type BoardJobCandidate } from "../../services/jobService";

const DEBOUNCE_MS = 500;

/**
 * Board jobs matching the company + title typed in the form. One exact
 * match is linked automatically when the resume finishes; the chip shows
 * it, and lets you pick one when several (or only similar ones) match.
 */
export function BoardMatchChip({
  company,
  title,
  onLink,
}: {
  company: string;
  title: string;
  onLink: (job: BoardJobCandidate) => void;
}) {
  const c = company.trim();
  const t = title.trim();
  const key = `${c}\n${t}`;
  /** The answer for `key` (null = search offline); stale answers are ignored. */
  const [result, setResult] = React.useState<{ key: string; jobs: BoardJobCandidate[] | null } | null>(null);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    setOpen(false);
    if (c.length < 2 || t.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      lookupBoardJobs(c, t, controller.signal)
        .then((jobs) => setResult({ key, jobs }))
        .catch((error: unknown) => {
          if ((error as { name?: string }).name !== "CanceledError") setResult({ key, jobs: null });
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [c, t, key]);

  const jobs = result?.key === key ? result.jobs : undefined;
  if (!jobs?.length) {
    // Only say "not on the board" once the board was actually asked.
    return jobs && c.length >= 2 && t.length >= 2 ? (
      <p className="text-xs text-muted-foreground">
        Not on the job board: this resume will count as applied ("Not on board"), and is linked if the job shows up
        on the board within 30 days.
      </p>
    ) : null;
  }

  const exact = jobs.filter((j) => j.exact);
  const describe = (j: BoardJobCandidate) =>
    `${j.title} · ${j.company} · posted ${shortDate(j.postedAt)}${j.closed ? " · closed" : ""}`;
  const status = (j: BoardJobCandidate) =>
    j.application ? (j.application.failedAt ? " (rejected)" : " (already applied)") : "";

  if (exact.length === 1 && !open) {
    const [job] = exact;
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-xs"
      >
        <Link2 className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span>
          Matches board job: <span className="font-semibold">{describe(job)}</span>
          {status(job)}. It moves to Applied when the resume is ready.
        </span>
        <button type="button" className="font-semibold underline" onClick={() => onLink(job)}>
          Link
        </button>
        {jobs.length > 1 ? (
          <button type="button" className="underline" onClick={() => setOpen(true)}>
            Other matches
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div role="status" className="space-y-1.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
      <div className="flex items-center gap-2 font-medium">
        <Search className="h-3.5 w-3.5 shrink-0" />
        {exact.length > 1
          ? `${exact.length} board jobs match this company and title. Pick the one you're applying to:`
          : "Similar jobs on the board. Is it one of these?"}
      </div>
      <ul className="space-y-1 pl-5">
        {jobs.map((job) => (
          <li key={job.id} className="list-disc">
            {describe(job)}
            {status(job)}{" "}
            <button type="button" className="font-semibold underline" onClick={() => onLink(job)}>
              Link
            </button>
          </li>
        ))}
      </ul>
      {exact.length > 1 ? null : (
        <p className="text-muted-foreground">Not linked unless you pick one; otherwise it counts as "Not on board".</p>
      )}
    </div>
  );
}
