# Rolefit

Monorepo for the AI resume tailor application: a remote job board on the left
(collected worldwide from public company job boards), the resume builder on the
right. Click a job → the builder opens prefilled → generate → the job shows as
**Generating**, then **Applied** when the resume is ready; one click marks it
**Rejected** later.

## New here?

**[Getting started](./docs/getting-started.md)** — step-by-step from a computer
with nothing installed: tools, setup, first resume, the browser extension,
sharing on your local network, and troubleshooting.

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
├── scripts/        # Installer (setup.mjs) and Docker Compose launcher
├── docker-compose.yml  # Typesense (+ optional MongoDB)
├── docs/           # Workflow and API documentation
├── package.json    # Workspace root
└── README.md
```

## Installation

### 1. Prerequisites (once per machine)

| Tool | Version | Ubuntu 22.04 / 24.04 | Windows |
|---|---|---|---|
| Node.js | 20.19+ or 22.12+ | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt install -y nodejs` (or nvm) | [nodejs.org](https://nodejs.org) LTS |
| Docker + Compose | any recent | `sudo apt install -y docker.io docker-compose-v2 && sudo usermod -aG docker $USER` (log out/in) | Docker Desktop, or Docker Engine inside WSL (used automatically) |
| Python | 3.10+ | `sudo apt install -y python3 python3-venv python3-pip` | [python.org](https://www.python.org/downloads/) |
| Git | any | `sudo apt install -y git` | [git-scm.com](https://git-scm.com) |

MongoDB does **not** need to be installed: if nothing is listening on the
`DATABASE_URL` host/port, a MongoDB container is started automatically.

### 2. Clone and set up (once)

```bash
git clone <repo-url> resume-builder && cd resume-builder
npm run setup
```

`npm run setup` uses only Node built-ins, so it runs straight after cloning. It:

1. checks the Node version;
2. runs `npm install` and prepares the optional local CPU headline matching model and sample embeddings;
3. creates `apps/backend/.env` from `.env.example` with random `ENCRYPTION_KEY` and `JWT_SECRET` (an existing `.env` is never overwritten);
4. creates the Python virtualenv for the job collector;
5. builds `@resume-builder/shared`;
6. starts Typesense (and MongoDB when needed) in Docker and waits until healthy.

Every step prints how to fix it if something is missing. `npm run doctor`
runs the same checks without changing anything.

### 3. Run (one command)

```bash
npm run dev        # or: npm start
```

Starts infrastructure, backend, frontend and the job collector together, and
first re-runs the setup checks quickly (anything missing is fixed on the spot —
so after cloning, `npm run dev` alone also works). Ctrl+C stops everything.

During backend startup, the local semantic headline model and reference
embeddings are checked in under a second. Missing assets are downloaded
(resuming where a download stopped) and built **in the background** while the
backend starts; they are cached in `apps/backend/.dev/headline-models` (log:
`setup.log` there). Until they are ready, or when offline, résumé generation
uses the deterministic headline rules; after a failed attempt, starts skip the
network for an hour. The frontend and job collector start independently of
model provisioning.

- App: https://localhost:5173 — accept the certificate warning once (Advanced → Proceed), register, then add your OpenRouter API key in **Settings**
- API: http://localhost:3001/api
- Typesense: http://localhost:8118

### Individual commands

| Command | What it does |
|---|---|
| `npm run setup` | One-time install (safe to re-run) |
| `npm run doctor` | Check the installation, change nothing |
| `npm run headline:setup -w resume-builder-backend` | Download or refresh local semantic headline assets (once per model/sample version) |
| `npm run headline:check -w resume-builder-backend` | Verify cached model assets without downloading them |
| `npm run dev` / `npm start` | Everything at once |
| `npm run infra:up` · `infra:down` · `infra:status` | Typesense (+ MongoDB when needed) in Docker. `infra:up -- --mongo` forces the MongoDB container |
| `npm run dev:backend` | NestJS API only (needs infra) |
| `npm run dev:frontend` | Vite UI only |
| `npm run dev:service` | Job collector only (needs infra) |
| `npm run service:setup` | (Re)create the collector's Python virtualenv |
| `npm run service:once` | Scan the job boards that are due now, then exit |
| `npm run dev:extension` | Browser extension dev build |
| `npm run build` · `test` · `lint` | Build / test / lint all workspaces |

### Configuration

`apps/backend/.env` is shared by the backend and the job collector (see
`apps/backend/.env.example`). Collector tuning lives in
`apps/service/.env.example`. The frontend needs no `.env` for local
development (Vite proxies `/api` and `/socket.io` to the backend); see
`apps/frontend/.env.example` for overrides.

Docker inside WSL: if Windows' `localhost` forwarding to WSL breaks (it can
after sleep), setup detects it and points the backend and collector at the WSL
IP automatically. `wsl --shutdown` restores normal forwarding.

## Browser extension (Rolefit Apply)

Tailors a resume to the job in your current tab, drafts the application
answers and fills the form. It never clicks Submit.

**Install (Chrome, Edge, Brave):**

1. `npm run build:extension`
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick `apps/extension/dist`.
4. A welcome page opens. Pin the orange icon (puzzle piece → pin).

**Use:** with Rolefit running (`npm run dev`), open a job posting, click the
icon, sign in once, then follow the three steps: **Tailor resume →
Draft answers → Fill form**. Hotkeys do the same without the popup:
`Alt+Shift+1` / `2` / `3`. Jobs from your Rolefit board are recognized and
move to *Applied*; a red warning appears if you applied to the same role
before. Details: [docs/extension/README.md](docs/extension/README.md).

After pulling changes, run `npm run build:extension` again and click the
reload icon on the extension card.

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
