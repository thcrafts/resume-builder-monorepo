# Job collector (`resume-builder-service`)

Python 3.10+ service that collects remote job postings from public company
job boards into MongoDB and Typesense for the job board. `npm run dev` starts
it with everything else; full description in
[docs/jobs/workflow.md](../../docs/jobs/workflow.md).

| Command (from the repository root) | What it does |
|---|---|
| `npm run service:setup` | Create or repair the virtualenv (`.venv`, with dev tools) |
| `npm run dev:service` | Run the collector continuously |
| `npm run service:once` | Scan the boards that are due, then exit |
| `npm run test -w resume-builder-service` | pytest |
| `npm run lint -w resume-builder-service` | ruff |

**Configuration.** Shared settings (MongoDB, Typesense) come from
`apps/backend/.env`; collector tuning from `apps/service/.env` (see
`.env.example`), which overrides the backend file for the collector.
