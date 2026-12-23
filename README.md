# Rolefit

AI resume tailoring with a built-in remote job board: jobs collected worldwide
from public company job boards on the left, the resume builder on the right.
Click a job → the builder opens prefilled → generate → the job shows as
**Generating**, then **Applied** when the resume is ready; one click marks it
**Rejected** later. A browser extension tailors a resume to any job posting,
drafts the application answers and fills the form (it never clicks Submit).

## Quick start

Needs Node.js 22 (20.19+ works), Docker, Python 3.10+ and Git — step-by-step
installation for Windows, Ubuntu and macOS is in
**[Getting started](./docs/getting-started.md)**.

```bash
git clone <repo-url> rolefit && cd rolefit
npm run setup   # once: dependencies, .env with random secrets, Python venv, Docker infra
npm run dev     # everything: infra, API, website, job collector (Ctrl+C stops)
```

Open **<https://localhost:5173>** (accept the self-signed certificate once:
*Advanced → Proceed*), register, and add your OpenRouter API key in
**Settings**. API: <http://localhost:3001/api> · Typesense: <http://localhost:8118>.

- Running it inside WSL and browsing from Windows, sharing it on your network,
  the browser extension, troubleshooting: [Getting started](./docs/getting-started.md).
- A copy on Windows and one in WSL, moving accounts and resumes between them:
  [Windows and WSL](./docs/windows-and-wsl.md).
- Moving to a new PC (data, keys and `.env` files): [Move to a new PC](./docs/new-pc.md).
- How it works (workflows, API, architecture): [docs/](./docs/README.md).
- Browser extension: [docs/extension/README.md](./docs/extension/README.md).

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | One-time install; safe to re-run |
| `npm run doctor` | Check the installation, change nothing |
| `npm run dev` / `npm start` | Everything at once (re-runs the quick setup checks first) |
| `npm run dev:backend` · `dev:frontend` · `dev:service` · `dev:extension` | One piece |
| `npm run infra:up` · `infra:down` · `infra:status` | Typesense (+ MongoDB when needed) in Docker; `infra:up -- --mongo` forces MongoDB |
| `npm run db:export` · `db:import -- <file>` | Copy the whole database to a file · load it into this copy ([guide](./docs/windows-and-wsl.md)) |
| `npm run service:setup` · `service:once` | Collector virtualenv · scan the due job boards once |
| `npm run build` | Build shared, backend, frontend and extension |
| `npm run typecheck` | Typecheck shared, backend, frontend and extension |
| `npm run lint` | Lint backend, frontend, extension and collector (no files changed) |
| `npm run test` | Unit tests: backend (jest), frontend and extension (Vitest), collector (pytest), scripts (node:test) |
| `npm run test:e2e` | Backend end-to-end tests (needs MongoDB; uses its own database) |
| `npm run headline:setup -w resume-builder-backend` | Download / rebuild the local headline model (normally automatic) |
| `npm run headline:explain -w resume-builder-backend` | Show, read-only, which headline each mode gives your saved resumes |

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the typecheck,
lint, tests and builds on every push to `main` and every pull request.

## Configuration

- `apps/backend/.env` (from `.env.example`; `npm run setup` fills in random
  `ENCRYPTION_KEY` and `JWT_SECRET` — the backend won't start without
  `JWT_SECRET`). Shared with the job collector.
- `apps/service/.env` — optional collector tuning (`.env.example`).
- `apps/frontend/.env` — optional; the website is served over https by default
  (`VITE_HTTPS=0` for http).
- MongoDB and Typesense are published on `127.0.0.1` only (MongoDB has no
  password); `INFRA_BIND=0.0.0.0` opens them to the network.

## AI models

The model catalog comes from the [OpenRouter models API](https://openrouter.ai/docs/api-reference/models/list-models)
(cached for an hour, `GET /api/ai/models`); new models appear without code
changes. Defaults are named constants in
[`packages/shared/src/ai-models.ts`](packages/shared/src/ai-models.ts):
`DEFAULT_AI_VERSION` / `DEFAULT_FROM_JSON_AI_VERSION` (a user's defaults) and the
per-step generation models (`DEFAULT_SUMMARY_MODEL`, `DEFAULT_EXPERIENCE_MODEL`,
…). Legacy provider names such as `claude` are mapped by `resolveApiModelId`.

The resume headline (strict / balanced / adaptive) is chosen without AI calls,
from the generated experience, with a small local model
(`Xenova/all-MiniLM-L6-v2`, prepared in the background on first start under
`apps/backend/.dev/headline-models`) — see [docs/ai/workflow.md](docs/ai/workflow.md).

## Repository

```
apps/
  backend/     NestJS API (MongoDB, OpenRouter, Typesense)
  frontend/    React + Vite website (job board + resume app)
  extension/   Browser extension (Rolefit Apply)
  service/     Python job collector
packages/
  shared/      @resume-builder/shared — code used by backend, frontend and extension
scripts/       setup / doctor / dev launcher, Docker Compose helpers
docs/          workflows, API reference, architecture
```

Third-party data and fonts: [NOTICE.md](NOTICE.md).
