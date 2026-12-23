# Remote job board

The left sidebar lists fully-remote software/AI jobs collected from public
company job boards. Clicking a job opens **Generate Resume** prefilled with the
company, role and job description.

Each job is in one of three sections:

| Section | When |
|---------|------|
| **Not applied** | No application yet. A red "Generation failed · Retry" button shows when its last resume failed. |
| **Generating** | A resume for the job is being built (the row shows the current step). |
| **Applied** | The resume finished, or the job was marked applied by hand. **Rejected** marks an applied job as turned down. |

Applied wins: marking a job applied by hand keeps it applied whatever its
resumes do. The Generating / failed state is read from the user's resumes
(last 14 days); nothing extra is stored.

```mermaid
flowchart LR
  ATS["Public ATS APIs<br/>Greenhouse, Lever, Ashby,<br/>Workday, Workable, …"] --> Service["apps/service<br/>(Python loop)"]
  Service -->|upsert| Mongo[(MongoDB jobs)]
  Service -->|index| TS[(Typesense :8118)]
  Browser --> Nest["NestJS /api/jobs"]
  Nest -->|search + facets| TS
  Nest -->|detail, applied state| Mongo
```

## Collector service (`apps/service`)

There is **no "new job posted" push API**: ATS webhooks (Greenhouse, Lever,
Ashby, …) only reach the company that owns the board. The service therefore
polls, but adaptively and without repeating work.

**Schedule** (per board, stored in `collector_boards`):

| Board state | Re-checked every |
|---|---|
| Matched a remote software/AI job in the last 7 days ("hot") | 30 min |
| Matched in the last 30 days | 4 h |
| No match in 30 days / never | 12 h |
| Transient error | 1 h → 2 h → 4 h |
| Confirmed missing (404 or 410 twice) | 7 days |

Tune with `HOT_INTERVAL_MIN`, `WARM_INTERVAL_MIN`, `COLD_INTERVAL_MIN`.

**The service does not have to run all the time.**
- Each board keeps a checkpoint (`lastStartedAt`, `lastSucceededAt`,
  `lastMatchAt`, `nextDueAt`). On start, never-scanned boards go first, then the
  most overdue — a restart resumes, it never starts over.
- Each board resumes from its last complete scan with a six-hour overlap.
  New boards use the `COLLECT_DAYS` window (3 days). Partial scans save the jobs
  they fetched and preserve the previous checkpoint and pending requests.
- Transport failures across several platforms pause new scans. The collector
  probes for connectivity, then prioritizes interrupted boards and ramps up
  its workers. Status appears in the job sidebar and service logs. Recovery
  can only retrieve listings still available from the source.
- Conditional GETs reuse recent responses when servers return `304`. The
  collector records requests and response bytes handled by its HTTP helpers.
  The large Workable global feed is opt-in via `WORKABLE_GLOBAL_INTERVAL_H`.
- One posting URL is one job: a posting seen again under another id, on
  another board or with a newer date updates the stored job instead of adding
  one, and the job stays on the day it was first posted.
- No repeated fetching: jobs already stored skip their detail call (only
  `lastSeenAt` is refreshed), detail calls that proved a posting irrelevant
  (too old, hybrid) are remembered per board, and Typesense is only updated when
  a visible field changed.
- One record per service session in `collector_runs`: `startedAt`,
  `finishedAt`, `status` (`running`, `completed`, `stopped`, `interrupted`,
  `crashed`), counts and coverage. Progress is written every ~20 s; a session
  that was killed is marked `interrupted` on the next start.
- Only one collector runs at a time (a lease in `collector_state`); a lease left
  by a killed process on the same machine is taken over immediately.

**Company names.** Board directories often only know a slug (`3y-health`).
Names are resolved once per board and cached in `company_names`:
1. the name in the ATS response (Workable, SmartRecruiters, Recruitee, Breezy,
   Rippling, Greenhouse board info);
2. schema.org `hiringOrganization.name` from one job page of the board;
3. the directory name when it is a real name;
4. otherwise the slug is prettified — no dashes, words capitalized, `3y` → `3Y`,
   acronyms (`AI`, `IO`, …) and legal suffixes (`Inc.`, `LLC`, `GmbH`, `Ltd`)
   normalized, trailing `careers`/`jobs` dropped — and retried after 30 days.

When the backend later reads a posting page with schema.org data, it upgrades
a guessed name for the whole board.

**Other rules.**
- Regions: `Worldwide` (explicit "worldwide/anywhere" wording wins), `US`, `UK`,
  `EMEA`, `Europe`, `Americas`, `LATAM`, `APAC`, else `Unspecified`. `EMEA`
  covers EMEA-wide postings (tagged `Europe` too) and the Middle East and
  Africa; Europe-only locations stay `Europe`.
- Remote check: ATS workplace field, title/location wording, the opening of the
  description; a `Location: … hybrid/on-site` line overrides a remote flag.
- Dedup: one job per posting URL (stable id per `platform|board|job`); the same
  posting with a different URL on another board (same company, title and day)
  is stored as `duplicateOf` and not indexed. Vanished postings get `closedAt`.

Commands: `npm run service:setup` (venv), `npm run service:once` (scan what is
due, then exit), `npm run test -w resume-builder-service`,
`npm run lint -w resume-builder-service`. Tuning: `apps/service/.env.example`.

### Monthly review and public remote feed

The first collector run due in a UTC calendar month verifies new board candidates
from the public directories. A partial source refresh preserves existing boards.
Optional AI ranking uses `COLLECT_REVIEW_OPENROUTER_KEY` and
`COLLECT_REVIEW_MODEL`. The collector verifies candidates using their public
ATS responses. It stores the report in MongoDB and shows a matching service log,
an admin job-board alert, and the full admin dashboard report. Network counters
cover the reporting month through completion of the review.

[Himalayas](https://himalayas.app/docs/remote-jobs-api) adds attributed remote
postings to the existing job list. The collector polls its feed every two hours,
applies the usual job filters, and closes listings when their source expiry passes.
If the feed exceeds the 10-page budget, the next poll resumes from its saved cursor.

## API

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/jobs?from&to&q&regions&platforms&outcome&hideClosed&notAppliedPage&appliedPage&perPage` | `from`/`to` are the browser's local-day bounds (ISO). Returns `notApplied`, `generating`, `applied` (each `{items, total, page, hasMore}`), `facets`. Items carry `application` and `generation` (`{status: generating\|failed, resumeId}` for jobs not applied). `outcome`: `all`, `pending` (applied, not rejected), `failed` (rejected). |
| GET | `/api/jobs/:id` | Full posting. A missing/short description is filled on first open: schema.org JSON-LD on the page (free), else the user's OpenRouter key with `JOB_ENRICH_MODEL`, else visible page text. SSRF-guarded fetch. |
| PUT | `/api/jobs/:id/application` | `{ "applied": boolean }` |
| PUT | `/api/jobs/:id/application/failed` | `{ "failed": boolean }` — "failed" means rejected by the employer; marking it also marks applied. |
| GET | `/api/jobs-status` | Typesense up + last collector run (sidebar banner). |
| GET | `/api/stats/me?from&to&tz` | Daily builds / applications for the signed-in user. |
| GET | `/api/admin/stats?from&to&tz` | Super admin only: every user + collector health. |
| GET | `/api/admin/stats/users/:id?from&to&tz` | Super admin only: one user's stats. |

| GET | `/api/jobs/lookup?company&title` | Board jobs for a company + title typed in the resume form: `exact` (same company and title) and similar ones, each with the user's `application`. |

## How a resume marks its job Applied

Every way of making a resume ends in the same place: when the resume
**finishes** (Generate, Retry, Regenerate, from JSON), `BoardLinkService`
(`apps/backend/src/jobs/board-link.service.ts`) links it. A failed
generation never marks anything.

1. **The resume has a board job** (`jobId`): that job is marked Applied
   (`source: auto`, linked to the resume). The job is read again at the end,
   so one attached while the resume was generating counts too.
2. **It has none** (typed in by hand, a retried hand-made resume, an extension
   page the board doesn't know by URL): the board is searched for the same
   company + title (`BoardJobFinder`: case, punctuation, legal suffixes and
   run-together names like "Motorolasolutions" ignored). **Exactly one** match
   is linked and marked Applied. With several postings none is guessed.
3. **Otherwise the job isn't on the board**: the resume itself is Applied
   (`appliedAt` / `failedAt` on the resume; the resumes list shows
   **Not on board**). For 30 days the board is searched again every 10
   minutes; if the job shows up, the resume is linked and its Applied /
   Rejected state moves to the job.

| Way of making a resume | Linked by |
|---|---|
| Board job → Generate / From JSON | the `jobId` (1) |
| New resume, typed by hand | company + title (2), or Not on board (3). The form shows the match while you type and lets you pick among several. |
| Prefilled from a board job, then the company changed to another one | not linked to that job (the form says so; the server checks too), then (2)/(3) |
| Retry / Regenerate | the resume's job (1), or (2)/(3) |
| Extension, page URL is a board job | the `jobId` (1); also when it reuses a resume you already had (`POST /resumes/:id/link-job`) |
| Extension, page not known by URL | company + title (2), or (3) |
| Marked by hand (board, extension, resumes list) | `source: manual` |

Applied/rejected state is per user: `jobapplications` for board jobs, the
resume's own fields for jobs not on the board (both counted in the stats).

## Super admin

The flag cannot be set through any API. Grant/revoke from the backend:
`npm run sa -w resume-builder-backend -- --email someone@example.com [--revoke | --list]`.
