import { AlertTriangle, Banknote, Briefcase, ExternalLink, Loader2, MapPin, X } from "lucide-react";
import { relativeTime, shortDate } from "@/lib/time";
import type { JobDetail } from "../../services/jobService";
import { Alert } from "../../components/ui/misc";

export function JobPrefillCard({
  job,
  loading,
  error,
  onClear,
  companyChanged = false,
}: {
  job: JobDetail | null;
  loading: boolean;
  error: string | null;
  onClear: () => void;
  /** The form's company is now a different one: this job won't be marked. */
  companyChanged?: boolean;
}) {
  if (loading && !job) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Fetching job description…
      </div>
    );
  }
  if (error) {
    return (
      <Alert variant="destructive" className="flex items-center justify-between gap-3">
        <span>{error}</span>
        <button type="button" className="text-xs font-semibold underline" onClick={onClear}>
          Clear job
        </button>
      </Alert>
    );
  }
  if (!job) return null;

  const applied = job.application;
  return (
    <div className="space-y-2">
      <div className="relative rounded-lg border border-border bg-gradient-to-br from-primary/15 via-card to-card p-4">
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear selected job"
          title="Clear selected job"
          className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="pr-8">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Building for
          </div>
          <h2 className="mt-0.5 text-lg font-bold leading-tight">{job.title}</h2>
          <div className="mt-0.5 text-sm font-medium">{job.company}</div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          {job.location ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" />
              {job.location}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <Briefcase className="h-3.5 w-3.5" />
            {job.platform}
            {job.employmentType ? ` · ${job.employmentType}` : ""}
          </span>
          {job.salary ? (
            <span className="inline-flex items-center gap-1 font-medium text-foreground">
              <Banknote className="h-3.5 w-3.5" />
              {job.salary}
            </span>
          ) : null}
          <span>Posted {job.dateOnly ? shortDate(job.postedAt) : relativeTime(job.postedAt)}</span>
          <a
            href={job.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 font-semibold text-foreground underline-offset-2 hover:underline"
          >
            Open posting
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        </div>
      </div>

      {companyChanged ? (
        <Alert variant="warning">
          Not linked: the company changed. This resume won&apos;t mark {job.company} — {job.title} as applied.
          Change the company back to link it, or clear the job.
        </Alert>
      ) : null}
      {job.appliedBefore?.length ? (
        <Alert variant="destructive" className="space-y-1.5">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            You already applied to {job.company} — {job.title}
          </div>
          <ul className="space-y-0.5 pl-6 text-xs text-foreground">
            {job.appliedBefore.map((entry, i) => (
              <li key={`${entry.kind}-${entry.resumeId ?? entry.jobId ?? i}`} className="list-disc">
                {entry.kind === "resume" ? "Resume built" : "Marked applied"} {shortDate(entry.at)}
                {entry.kind === "resume" && entry.status
                  ? ` · ${entry.status === "failed" ? "resume generation failed" : entry.status.replace("_", " ")}`
                  : ""}
                {entry.failed ? (
                  <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-px text-[11px] font-bold text-white">
                    <X className="h-3 w-3" strokeWidth={3} />
                    Application failed{entry.failedAt ? ` ${shortDate(entry.failedAt)}` : ""}
                  </span>
                ) : null}
                {entry.jobId === job.id ? " · this posting" : ""}
                {entry.url && entry.jobId !== job.id ? (
                  <>
                    {" · "}
                    <a href={entry.url} target="_blank" rel="noreferrer noopener" className="font-medium underline">
                      that posting
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Alert>
      ) : applied ? (
        <Alert variant={applied.failedAt ? "destructive" : "success"}>
          {applied.failedAt
            ? `You marked this job as failed on ${shortDate(applied.failedAt)}.`
            : `Already applied on ${shortDate(applied.appliedAt)}.`}
        </Alert>
      ) : null}
      {job.closed ? <Alert variant="warning">This posting looks closed on the company's job board.</Alert> : null}
      {job.nonRemoteHint ? (
        <Alert variant="warning">
          Heads up: the posting text mentions a hybrid or on-site location even though the job board lists it as remote.
        </Alert>
      ) : null}
      {job.descriptionMissing ? (
        <Alert variant="warning">
          Couldn&apos;t fetch the job description automatically — paste it from the posting below.
        </Alert>
      ) : job.descriptionSource === "ai" || job.descriptionSource === "page" ? (
        <p className="text-xs text-muted-foreground">
          The description was extracted from the posting page
          {job.descriptionSource === "ai" ? " with a low-cost model" : ""}; skim it before generating.
        </p>
      ) : null}
    </div>
  );
}
