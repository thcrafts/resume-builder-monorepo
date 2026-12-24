# API reference

Base URL: `http://localhost:3001/api` (global prefix `api`).  
Auth header for protected routes: `Authorization: Bearer <access_token>`.

> **Removed:** `POST /api/resumes` (generic create) — use `POST /api/resumes/generate` or `POST /api/resumes/from-json`.

## Health

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api` | Public | `{ status: 'ok' }` |

## Auth (2)

| Method | Path | Auth | Body | Response |
|--------|------|------|------|----------|
| `POST` | `/api/auth/register` | Public | `{ email, name, password }` | `{ user, access_token }` |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | `{ user, access_token }` |

## Users (8)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/users/profile` | JWT | Current user (public shape) |
| `PUT` | `/api/users/profile` | JWT | Update profile / settings / key |
| `POST` | `/api/users/profile/reveal-api-keys` | JWT | Body `{ currentPassword }` → decrypted key |
| `GET` | `/api/users/profile/openrouter-usage` | JWT | OpenRouter usage for stored key |
| `GET` | `/api/users` | JWT + Admin | List users |
| `POST` | `/api/users` | JWT + Admin | Create user |
| `PUT` | `/api/users/:id` | JWT + Admin | Update user |
| `DELETE` | `/api/users/:id` | JWT + Admin | Delete user |

## Resumes (20)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/resumes` | JWT | Slim list (no JSON/JD/cover letter); optional query: `companyName`, `roleType`, `startDate`, `endDate`. Each row has `job` (board job + application) or `offBoard` (`{ appliedAt, failedAt }` kept on the resume) |
| `GET` | `/api/resumes/search?q=` | JWT | `{ ids }` matching company or role (Typesense, typo-tolerant); `ids: null` = search offline |
| `GET` | `/api/resumes/templates/:template/preview` | JWT | Sample template PDF |
| `GET` | `/api/resumes/folder` | JWT | `{ local, folder, exists }`: the resume folder, when the browser runs on the computer running the app (`local`) |
| `POST` | `/api/resumes/folder/check` | JWT, local only | Body `{ path?, create? }` → `{ folder, exists, created }` |
| `POST` | `/api/resumes/:id/save-to-folder?kind=resume\|cover-letter&name=full` | JWT, local only | Render and write the PDF into the resume folder: `Name.pdf`, or with `name=full` (extension) `Name_Role_Company.pdf` → `{ path, fileName, folder }`; `409 FOLDER_MISSING` / `FILE_LOCKED` |
| `POST` | `/api/resumes/generate` | JWT | SSE: `{ type:'started', resumeId }` then background AI |
| `POST` | `/api/resumes/extract-job-posting` | JWT | Company, title and description from page text (extension) |
| `POST` | `/api/resumes/from-json` | JWT | Manual resume; returns PDF |
| `POST` | `/api/resumes/answer-questions` | JWT | Body `{ resumeId, questions }` |
| `GET` | `/api/resumes/:id` | JWT | Get resume |
| `PUT` | `/api/resumes/:id` | JWT | Rename: `{ companyName, roleType }` |
| `GET` | `/api/resumes/:id/download` | JWT | Resume PDF, named after the account (`Name.pdf`); `?name=full` → `Name_Role_Company.pdf` |
| `POST` | `/api/resumes/:id/retry` | JWT | Restart failed AI generation |
| `PUT` | `/api/resumes/:id/application` | JWT | `{ applied?, failed? }`: Applied / Rejected / Not applied. For a board job's resume this is the job's application; otherwise it is kept on the resume ("Not on board"). Returns `{ appliedAt, failedAt }` |
| `POST` | `/api/resumes/:id/link-job` | JWT | `{ jobId }`: the extension used this resume for that board job; marks it Applied (now, or when the resume finishes) |
| `POST` | `/api/resumes/:id/regenerate` | JWT | Generate a completed resume again. Optional body `{ mode?: "normal" \| "optimized", model?: "provider/model-id" }` for this run only: `mode` replaces the profile's generation mode; `model` runs every step on that model. Empty body = profile settings |
| `GET` | `/api/resumes/:id/download-cover-letter?format=pdf\|txt` | JWT | Cover letter (written on first download) |
| `DELETE` | `/api/resumes/bulk/delete` | JWT | Body `{ ids: string[] }` |
| `DELETE` | `/api/resumes/:id` | JWT | Delete resume |

### Errors and limits

- Request bodies and `:id` params are validated: a malformed id or a wrong
  value type is **400** (with the reason), never a 500. Unknown body fields are
  ignored (a profile update can't change `role` or `email`).
- Rate limits per signed-in user (or per client address before sign-in), per
  minute: login / register 10, reveal API key 5, generate / extract job
  posting / answer questions 30, open a job 60. Over the limit: **429** with
  `Retry-After`.

### Generate body

```json
{
  "companyName": "string",
  "roleType": "string",
  "jobDescription": "string",
  "aiModel": "string",
  "aiVersion": "string",
  "jobId": "string (optional)",
  "reuseExisting": "boolean (optional, the extension)"
}
```

`jobId` (a collected job's id) puts the job under **Generating** on the job
board; it becomes **Applied** when the resume completes.

`reuseExisting` (sent by the extension): when the user already has a resume
for this job (same `jobId`, else same normalized company + title), nothing is
created: `data: {"type":"existing","resumeId":"…","status":"completed|in_progress"}`.
A failed one is retried instead: `{ "type":"started", "resumeId":"…", "retried":true }`.

SSE error shape: `data: {"type":"error","message":"..."}`.

### From-json body

```json
{
  "companyName": "string",
  "roleType": "string",
  "jobDescription": "string",
  "aiModel": "string",
  "aiVersion": "string",
  "jsonContent": "<JSON string>",
  "jobId": "string (optional)"
}
```

With `jobId`, the job is marked applied right away; without one, the board
job with the same company + title is (see [jobs/workflow.md](../jobs/workflow.md#how-a-resume-marks-its-job-applied)). The PDF response carries
the new resume's id in `X-Resume-Id`, so the web app can save it into the
resume folder.

## AI (1)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/ai/models` | JWT | `{ providers, defaults, economyModel }` catalog with prices (USD / 1M tokens) |

## Jobs (6)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/jobs` | JWT | Job board for a date window: not applied / generating / applied sections, facets |
| `GET` | `/api/jobs/match?url=&company=&title=` | JWT | Board job a tab URL belongs to (posting or its application form) + `appliedBefore` (extension) |
| `GET` | `/api/jobs/lookup?company=&title=` | JWT | Board jobs for a company + title (resume form): `{ jobs: [{ id, title, company, url, postedAt, closed, exact, application }] }` |
| `GET` | `/api/jobs/:id` | JWT | Job detail with description, application state, `appliedBefore` |
| `PUT` | `/api/jobs/:id/application` | JWT | `{ applied }` |
| `PUT` | `/api/jobs/:id/application/failed` | JWT | `{ failed }` (rejected) |

## Stats (4)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/stats/me?from=&to=&tz=` | JWT | Daily counts, KPIs and the OpenRouter financial report |
| `GET` | `/api/jobs-status` | JWT | Collector / search health for the sidebar |
| `GET` | `/api/admin/stats` | Super admin | All users: activity, AI cost, collector health |
| `GET` | `/api/admin/stats/users/:id` | Super admin | One user's stats |

## Route count

| Area | Count |
|------|------:|
| Health | 1 |
| Auth | 2 |
| Users | 8 |
| Resumes | 18 |
| AI | 1 |
| Jobs | 5 |
| Stats | 4 |
| **REST total** | **39** |

## WebSocket (Socket.IO)

Connect to the Nest origin (via Vite proxy `/socket.io` in local dev). CORS follows `FRONTEND_URL` / credentials (same as HTTP).

| Direction | Event | Payload | When |
|-----------|-------|---------|------|
| Server → clients | `generate:progress` | `{ id, step, index?, total? }` | A generation step started (`step`, in order: `jd-requirements`, `experience`, `title` (headline), `summary` and `skills` (in parallel), `ats`; `index`/`total` for experience) |
| Server → clients | `generate:done` | `{ id: string }` | AI resume completed |
| Server → clients | `generate:failed` | `{ id: string, message?: string }` | AI resume failed |

Emitted from `ResumesGateway` (`apps/backend/src/resumes/resumes.gateway.ts`). Frontend client: `apps/frontend/src/pages/resumes/socket.tsx`.
