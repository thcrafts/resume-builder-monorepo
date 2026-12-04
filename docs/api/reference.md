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

## Resumes (15)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/resumes` | JWT | Slim list (no JSON/JD/cover letter); optional query: `companyName`, `roleType`, `startDate`, `endDate` |
| `GET` | `/api/resumes/search?q=` | JWT | `{ ids }` matching company or role (Typesense, typo-tolerant); `ids: null` = search offline |
| `GET` | `/api/resumes/templates/:template/preview` | JWT | Sample template PDF |
| `POST` | `/api/resumes/generate` | JWT | SSE: `{ type:'started', resumeId }` then background AI |
| `POST` | `/api/resumes/extract-job-posting` | JWT | Company, title and description from page text (extension) |
| `POST` | `/api/resumes/from-json` | JWT | Manual resume; returns PDF |
| `POST` | `/api/resumes/answer-questions` | JWT | Body `{ resumeId, questions }` |
| `GET` | `/api/resumes/:id` | JWT | Get resume |
| `PUT` | `/api/resumes/:id` | JWT | Rename: `{ companyName, roleType }` |
| `GET` | `/api/resumes/:id/download` | JWT | Resume PDF |
| `POST` | `/api/resumes/:id/retry` | JWT | Restart failed AI generation |
| `POST` | `/api/resumes/:id/regenerate` | JWT | Generate a completed resume again |
| `GET` | `/api/resumes/:id/download-cover-letter?format=pdf\|txt` | JWT | Cover letter (written on first download) |
| `DELETE` | `/api/resumes/bulk/delete` | JWT | Body `{ ids: string[] }` |
| `DELETE` | `/api/resumes/:id` | JWT | Delete resume |

### Generate body

```json
{
  "companyName": "string",
  "roleType": "string",
  "jobDescription": "string",
  "aiModel": "string",
  "aiVersion": "string",
  "jobId": "string (optional)"
}
```

`jobId` (a collected job's id) puts the job under **Generating** on the job
board; it becomes **Applied** when the resume completes.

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

With `jobId`, the job is marked applied right away.

## AI (1)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/ai/models` | JWT | `{ providers, defaults, economyModel }` catalog with prices (USD / 1M tokens) |

## Jobs (5)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/jobs` | JWT | Job board for a date window: not applied / generating / applied sections, facets |
| `GET` | `/api/jobs/match?url=&company=&title=` | JWT | Board job a tab URL belongs to (posting or its application form) + `appliedBefore` (extension) |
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
| Resumes | 15 |
| AI | 1 |
| Jobs | 5 |
| Stats | 4 |
| **REST total** | **36** |

## WebSocket (Socket.IO)

Connect to the Nest origin (via Vite proxy `/socket.io` in local dev). CORS follows `FRONTEND_URL` / credentials (same as HTTP).

| Direction | Event | Payload | When |
|-----------|-------|---------|------|
| Server → clients | `generate:progress` | `{ id, step, index?, total? }` | A generation step started (`step`: `title`, `jd-requirements`, `summary`, `experience`, `skills`, `ats`; `index`/`total` for experience) |
| Server → clients | `generate:done` | `{ id: string }` | AI resume completed |
| Server → clients | `generate:failed` | `{ id: string, message?: string }` | AI resume failed |

Emitted from `ResumesGateway` (`apps/backend/src/resumes/resumes.gateway.ts`). Frontend client: `apps/frontend/src/pages/resumes/socket.tsx`.
