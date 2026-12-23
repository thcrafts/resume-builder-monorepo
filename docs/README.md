# Rolefit Documentation

AI-powered resume tailor: NestJS backend + React (Vite) frontend, MongoDB storage, OpenRouter for model inference.

**New here?** Start with **[Getting started](./getting-started.md)** — install from scratch and use Rolefit step by step.

## System overview

| Layer | Package | Role |
|-------|---------|------|
| Backend | `apps/backend` (`resume-builder-backend`) | REST API under `/api`, Socket.IO progress events, PDFKit PDFs, OpenRouter calls |
| Frontend | `apps/frontend` (`resume-builder-frontend`) | Auth UI, resume list/generate, profile settings, admin users |
| Shared | `packages/shared` (`@resume-builder/shared`) | Templates, AI defaults, resume settings, messages, filename sanitize |
| Service | `apps/service` (`resume-builder-service`) | Python loop collecting remote jobs into MongoDB + Typesense — see [jobs/workflow.md](./jobs/workflow.md) |
| Extension | `apps/extension` (`resume-builder-extension`) | Rolefit Apply: tailor, answer and fill applications from any job tab — see [extension/README.md](./extension/README.md) |

```mermaid
flowchart LR
  Browser["Browser :5173"] -->|Vite proxy /api /socket.io| Nest["NestJS :3001"]
  Nest --> Mongo[(MongoDB)]
  Nest --> OR[OpenRouter API]
  Nest --> TS[(Typesense)]
  Service["apps/service"] --> Mongo
  Service --> TS
```

## How the apps connect

1. Frontend axios client uses `VITE_API_BASE_URL` when set; otherwise same-origin `/api` (Vite proxy → Nest).
2. Socket.IO client uses `VITE_SOCKET_URL` when set; otherwise `window.location.origin` so `/socket.io` is also proxied.
3. JWT Bearer token from login/register is stored in `localStorage` as `access_token` and sent on API requests.
4. Resume generation: `POST /api/resumes/generate` returns an SSE `started` event with `resumeId`, then work continues in the background; progress and completion/failure are pushed via Socket.IO (`generate:progress` / `generate:done` / `generate:failed`). Sockets authenticate with the same JWT (`auth.token`) and receive only their own user's events.

## Local development

**Ports**

| Service | Port |
|---------|------|
| Backend (Nest) | **3001** |
| Frontend (Vite, https) | **5173** |
| Typesense (Docker, localhost only) | **8118** |
| MongoDB (Docker, when started; localhost only) | **27017** |

**Setup:** follow [getting-started.md](./getting-started.md) (from a machine
with nothing installed) or the quick start in the
[root README](../README.md#quick-start): `npm run setup` once, then
`npm run dev`.

- Backend: http://localhost:3001/api  
- Frontend: https://localhost:5173 (self-signed certificate; `VITE_HTTPS=0` = http)  

Optional frontend env (`apps/frontend/.env`):

```env
# Leave empty in local dev to use Vite proxy
VITE_API_BASE_URL=
VITE_SOCKET_URL=
VITE_BACKEND_PORT=3001
# Optional override if proxy cannot reach Nest on loopback
# VITE_PROXY_TARGET=http://192.168.x.x:3001
```

Vite proxies `/api` and `/socket.io` to Nest on port `VITE_BACKEND_PORT` (default `3001`), preferring a non-loopback LAN IP when available (see `apps/frontend/vite.config.ts`).

## Doc index

| Doc | Topic |
|-----|--------|
| [getting-started.md](./getting-started.md) | Install, first resume, extension, WSL, LAN, troubleshooting |
| [windows-and-wsl.md](./windows-and-wsl.md) | Windows and WSL copies, moving data (`db:export` / `db:import`), WSL only |
| [new-pc.md](./new-pc.md) | Move Rolefit to a new PC (WSL): data, keys, `.env` files, step by step |
| [jobs/workflow.md](./jobs/workflow.md) | Job collector, job board, applied / rejected |
| [extension/README.md](./extension/README.md) | Browser extension (Rolefit Apply) |
| [auth/workflow.md](./auth/workflow.md) | Register, login, JWT, guards |
| [users/workflow.md](./users/workflow.md) | Profile, admin CRUD, encrypted keys, resume settings |
| [resumes/workflow.md](./resumes/workflow.md) | Generate, from-json, retry, filters, Q&A |
| [ai/workflow.md](./ai/workflow.md) | OpenRouter, model catalog, prompts, JSON parsing |
| [pdf-templates/workflow.md](./pdf-templates/workflow.md) | Templates, PDFKit, cover letters |
| [frontend/workflow.md](./frontend/workflow.md) | Routes, ProtectedLayout, theme, proxy |
| [api/reference.md](./api/reference.md) | REST routes + WebSocket events |
| [architecture/overview.md](./architecture/overview.md) | Module map, data flow, refactor boundaries |
| [testing/smoke-checklist.md](./testing/smoke-checklist.md) | Manual smoke tests |
