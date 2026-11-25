# Remote job board

The left sidebar lists fully-remote software/AI jobs collected from public
company job boards. Clicking a job opens **Generate Resume** prefilled with the
company, role and job description; generating marks the job **applied**.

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

- Vendored from `remote-job-collector`; runs as a loop (`npm run dev` starts it).
- Each cycle: refresh the public board directory (daily), scan every board with
  32 workers and a per-host delay, keep remote software/AI postings published in
  the last 3 days, upsert into Mongo, push changes to Typesense.
- **Regions:** `Worldwide` (explicit "worldwide/anywhere" wording wins), `US`,
  `UK`, `Europe`, `Americas`, `LATAM`, `APAC`, else `Unspecified`.
- **Remote check:** the ATS workplace field, title/location wording, the opening
  of the description; a `Location: … hybrid/on-site` line overrides a remote flag.
- **Dedup:** stable id per `platform|board|job`; the same posting on another
  board (same company+title+day, or same URL) is stored as `duplicateOf` and not
  indexed.
- **Closed:** a posting that disappears from a successfully scanned board gets
  `closedAt` (shown as "Closed", hidden with *Hide closed*).
- **Dead boards** (404 / non-JSON twice) are skipped for 7 days.
- Health is written to `collector_runs`; the sidebar warns when Typesense is down
  or no cycle has reported for 3 hours.

Commands: `npm run service:setup` (venv), `npm run service:once` (one cycle),
`npm run test -w resume-builder-service`, `npm run lint -w resume-builder-service`.
Tuning: `apps/service/.env.example`.

## API

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/jobs?from&to&q&regions&platforms&outcome&hideClosed&notAppliedPage&appliedPage&perPage` | `from`/`to` are the browser's local-day bounds (ISO). Returns `notApplied`, `applied`, `facets`. |
| GET | `/api/jobs/:id` | Full posting. A missing/short description is filled on first open: schema.org JSON-LD on the page (free), else the user's OpenRouter key with `JOB_ENRICH_MODEL`, else visible page text. SSRF-guarded fetch. |
| PUT | `/api/jobs/:id/application` | `{ "applied": boolean }` |
| PUT | `/api/jobs/:id/application/failed` | `{ "failed": boolean }` — marking failed also marks applied. |
| GET | `/api/jobs-status` | Typesense up + last collector run (sidebar banner). |
| GET | `/api/stats/me?from&to&tz` | Daily builds / applications for the signed-in user. |
| GET | `/api/admin/stats?from&to&tz` | Super admin only: every user + collector health. |
| GET | `/api/admin/stats/users/:id?from&to&tz` | Super admin only: one user's stats. |

`POST /api/resumes/generate` and `POST /api/resumes/from-json` accept an optional
`jobId`; the job is then marked applied (`source: auto`) and linked to the resume.

Applied/failed state is per user (`jobapplications` collection).

## Super admin

The flag cannot be set through any API. Grant/revoke from the backend:
`npm run sa -w resume-builder-backend -- --email someone@example.com [--revoke | --list]`.
