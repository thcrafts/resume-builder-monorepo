# Resume Builder

Monorepo for the AI resume tailor application: a remote job board on the left
(collected worldwide from public company job boards), the resume builder on the
right. Click a job → the builder opens prefilled → generate → the job moves to
**Applied**; one click marks it **Failed** later.

## Documentation

Full system docs live under **[docs/](./docs/README.md)** (workflows, API reference, architecture, smoke checklist).

## Structure

```
resume-builder/
├── apps/
│   ├── backend/    # NestJS API (MongoDB, OpenRouter, Typesense search)
│   ├── frontend/   # React + Vite UI (job board sidebar + resume app)
│   ├── service/    # Python job collector (runs continuously)
│   └── extension/  # Browser extension
├── packages/
│   └── shared/     # @resume-builder/shared (templates, AI defaults, settings)
├── scripts/        # Cross-platform helpers (Docker Compose launcher)
├── docker-compose.yml  # Typesense (+ optional MongoDB)
├── docs/           # Workflow and API documentation
├── package.json    # Workspace root
└── README.md
```

## Prerequisites

- Node.js 18+
- MongoDB (local install, or `npm run infra:up -- --mongo` to run it in Docker)
- Docker — Docker Desktop, Docker Engine on Ubuntu, **or Docker inside WSL** (used automatically on Windows when `docker` is not on PATH). On Ubuntu add your user to the `docker` group: `sudo usermod -aG docker $USER`.
- Python 3.11+ for the job collector (`sudo apt install python3 python3-venv` on Ubuntu)
- OpenRouter API key (per user in Profile)

## Setup

1. Install dependencies from the repo root:

```bash
npm install
```

2. Configure the backend environment in `apps/backend/.env`:

```bash
cp apps/backend/.env.example apps/backend/.env   # then set ENCRYPTION_KEY and JWT_SECRET
```

The backend `.env` is shared with the job collector (MongoDB + Typesense
settings). Each user adds their own OpenRouter API key in **Profile** settings. Keys are encrypted at rest in the database.

3. (Optional) Configure the frontend in `apps/frontend/.env`:

```env
VITE_API_BASE_URL=
VITE_SOCKET_URL=
VITE_BACKEND_PORT=3001
```

Leave `VITE_API_BASE_URL` empty during local dev to use the Vite proxy to the Nest backend on port **3001**. Set `VITE_SOCKET_URL` only when the socket server is on a different host (e.g. a LAN IP). See [docs/README.md](./docs/README.md) for proxy details.

3. Create the collector's Python virtualenv (once):

```bash
npm run service:setup
```

## Development

Run everything — Typesense (Docker), backend, frontend and the job collector:

```bash
npm run dev
```

`predev` builds `@resume-builder/shared` first (the backend imports its built
output). Ctrl+C stops all four, including the Typesense container.

Or run individually:

```bash
npm run dev:backend
npm run dev:frontend
```

Frontend only with host:

```bash
npm run dev -w resume-builder-frontend
```

- Backend API: http://localhost:3001/api
- Frontend: http://localhost:5173 (network-accessible via `--host`)
- Typesense: http://localhost:8118 (`npm run infra:up` / `npm run infra:down`)

Job collector helpers: `npm run service:once` (one cycle, then exit) and
`npm run dev:service`. See [docs/jobs/workflow.md](./docs/jobs/workflow.md).

## Build

```bash
npm run build
```

Builds `@resume-builder/shared`, then backend and frontend.

## AI models

Model options are loaded dynamically from the [OpenRouter models API](https://openrouter.ai/docs/api-reference/models/list-models). The backend caches the catalog for one hour and exposes it at `GET /api/ai/models`.

- **Provider** (`aiModel`) — OpenRouter provider slug (e.g. `anthropic`, `openai`, `google`)
- **Version** (`aiVersion`) — full OpenRouter model ID (e.g. `anthropic/claude-sonnet-4.6`)

The frontend uses this catalog for model selectors in Profile settings, Generate Resume, and resume list badges. Provider icons come from [`@lobehub/icons`](https://github.com/lobehub/lobe-icons).

### Changing default models

Edit defaults in `apps/backend/src/ai/openrouter-models.service.ts` (`pickDefaults`). The same values are returned in the catalog `defaults` field and used by the frontend when a user has no saved preference.

Legacy resumes that stored `claude` / short version IDs are normalized automatically via `apps/backend/src/ai/ai-models.ts` and shared helpers in `@resume-builder/shared`.

No manual enum or hardcoded model list updates are required when OpenRouter adds new models — they appear in the UI after the cache refreshes.

## Workspaces

| Package | Path | Description |
|---------|------|-------------|
| `resume-builder-backend` | `apps/backend` | NestJS API |
| `resume-builder-frontend` | `apps/frontend` | React frontend |
| `@resume-builder/shared` | `packages/shared` | Shared constants and helpers |
| `resume-builder-service` | `apps/service` | Python remote-job collector |
| `resume-builder-extension` | `apps/extension` | Browser extension |

Run a script in one workspace:

```bash
npm run start:dev -w resume-builder-backend
npm run dev -w resume-builder-frontend
npm run build -w @resume-builder/shared
```
