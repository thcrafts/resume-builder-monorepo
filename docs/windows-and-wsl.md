# Windows and WSL: one computer, two ways to run Rolefit

Rolefit runs natively on Windows **or** inside Ubuntu on WSL. Each copy of the
project has **its own database**, and that is the most common surprise. An
account you made in the Windows copy doesn't exist in the WSL copy until you
copy the data over (see [Move your data](#move-your-data-windows--wsl)).

| | Windows copy (e.g. `D:\…\resume-builder-monorepo`) | WSL copy (e.g. `~/resume-builder-monorepo`) |
|---|---|---|
| Started from | PowerShell / Command Prompt | the Ubuntu terminal |
| MongoDB | the MongoDB installed on Windows (service *MongoDB*), or Docker | Docker MongoDB inside WSL (started automatically) |
| Typesense (search) | Docker | Docker |
| Settings | `apps\backend\.env` | `apps/backend/.env` |
| Browser | `https://localhost:5173` | `https://localhost:5173` (same address, forwarded by WSL) |

WSL can't reach programs that listen only on Windows' `127.0.0.1`, so the WSL
copy can't use the Windows MongoDB. `npm run setup` / `npm run doctor` in WSL
say so when they find one.

**Run only one copy at a time.** Both use ports 5173 (website), 3001 (API) and
27017 (MongoDB) on Windows' `localhost`, and WSL forwards its ports there. With
both running, the browser and the backends may reach the wrong one. Stop a copy
with **Ctrl+C** in its terminal.

---

## Run on Windows

As in [Getting started](./getting-started.md): `npm run setup` once, then
`npm run dev`, then open <https://localhost:5173>.

**Update the Windows copy** after changes were made elsewhere (in PowerShell,
in the project folder):

```powershell
git pull                 # or: git fetch; git switch <branch>
npm install
npm run setup            # safe to re-run; adds anything new to apps\backend\.env
npm run dev
```

The backend needs a `JWT_SECRET` in `apps\backend\.env`. `npm run setup` (and
`npm run dev`) add a random one when it is missing. Everyone then signs in once
more; passwords and data don't change.

## Run in WSL only

1. Stop the Windows copy (Ctrl+C in its terminal).
2. Optional: stop the Windows MongoDB so it can't be confused with the WSL one.
   In PowerShell as administrator, run `Stop-Service MongoDB`. To keep it from
   starting with Windows, also run `Set-Service MongoDB -StartupType Manual`.
   Undo with `-StartupType Automatic` and `Start-Service MongoDB`.
3. In the Ubuntu terminal, in the project folder: `npm run setup` once, then
   `npm run dev`.
4. Open <https://localhost:5173> in the Windows browser. If it doesn't load,
   open the WSL address `npm run dev` prints (e.g. `https://172.20.x.x:5173`).

To bring your accounts and resumes along, do the next section first.

## Move your data (Windows → WSL)

`npm run db:export` writes the whole database to one file, and
`npm run db:import` loads it into another copy. They copy everything: accounts,
resumes, applications, AI usage and the collected jobs. No MongoDB tools need
to be installed.

**1. Export on Windows** (PowerShell, in the Windows copy's folder; stop that
copy first so nothing changes during the export):

```powershell
npm run db:export
```

It prints where the file went and how to reach it from WSL, for example:

```
[db] saved D:\…\resume-builder-monorepo\.dev\backups\rolefit-ResumeBuilder-20261223-081500.ndjson.gz
     (from WSL: /mnt/d/…/resume-builder-monorepo/.dev/backups/rolefit-ResumeBuilder-20261223-081500.ndjson.gz)
```

The export only reads the database. Exporting again later makes a new file.

**2. Use the same `ENCRYPTION_KEY` in WSL.** Saved OpenRouter API keys are
encrypted with `ENCRYPTION_KEY` from `apps/backend/.env`. Copy that line from
the Windows copy's `.env` into the WSL copy's `.env`, replacing the line
already there. From the Ubuntu terminal:

```bash
grep '^ENCRYPTION_KEY=' /mnt/d/…/resume-builder-monorepo/apps/backend/.env
nano apps/backend/.env      # replace the ENCRYPTION_KEY= line with it
```

Leave `JWT_SECRET` as it is; it only means everyone signs in once more.

**3. Import in WSL** (Ubuntu terminal, in the WSL copy's folder, with
`npm run dev` stopped):

```bash
npm run db:import -- /mnt/d/…/.dev/backups/rolefit-ResumeBuilder-….ndjson.gz --replace
```

`--replace` is needed when the WSL database already has something in it, even
just a test account. The import then saves a backup of it to `.dev/backups/`
before overwriting it. You can also paste the Windows path (`D:\…`) as printed
on Windows.

**4. Start and sign in.** Run `npm run dev` and sign in with your usual email and
password. The job board and resume search rebuild themselves from the
imported data within minutes (the import queues every job for the collector).

**5. Delete the export file** when you no longer need it (see
[Security](#security)).

### What the import checks

| Message | Meaning / fix |
|---|---|
| `The database "…" already has data (N users)` | Add `--replace`. The current data is backed up to `.dev/backups/` first. |
| `ENCRYPTION_KEY … differs from the exporting copy's` | Do step 2, or add `--ignore-key`. Everything is imported, but saved API keys can't be read, so each user re-enters theirs in **Settings**. |
| `The app is running` | Stop `npm run dev` (Ctrl+C), then import. |
| `… is incomplete (no end marker)` / `can't be read` | The file was cut off or damaged. Export again. Nothing was changed. |

The whole file is checked before anything is replaced, and the number of
documents in each collection is compared with the export.

**Moving to a new PC?** Follow [Move Rolefit to a new PC](./new-pc.md): it
covers the keys, the `.env` files and GitHub access step by step.

### Moving back (WSL → Windows) or between two computers

Same commands in the other direction: `npm run db:export` in the copy that has
the data, then `npm run db:import -- <file> --replace` in the other. Copy
`ENCRYPTION_KEY` the same way. From Windows, a file made in WSL is reachable at
`\\wsl.localhost\<distro>\home\<you>\…\.dev\backups\…` (`wsl -l` lists the
distro names, e.g. `Ubuntu`).

Both commands use the database in `DATABASE_URL` (`apps/backend/.env`).
`--db-url <url>` and `--db <name>` choose another one, e.g. a scratch database
for a trial import: `npm run db:import -- <file> --db rolefit-trial`.

## Security

- An export file contains every account's **password hash** and **encrypted
  API key**. Keep it on your own computer, don't commit or share it, and
  delete it after importing. `.dev/` is ignored by git.
- The encryption only helps while `ENCRYPTION_KEY` stays private. Don't send
  the export file and the `.env` together.
- MongoDB has no password here. Keep it on `127.0.0.1`, the default. Only set
  `INFRA_BIND=0.0.0.0` on a network you trust.
- If generating says *"Your saved OpenRouter API key can't be read"*, that
  key was saved under a different `ENCRYPTION_KEY` (for example, before the
  key in `.env` was changed). Enter it again in **Settings**.
