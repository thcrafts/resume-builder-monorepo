# Move Rolefit to a new PC (run it in WSL)

This guide moves everything (accounts, resumes, applications, collected jobs
and saved OpenRouter keys) from the old PC to a new one where Rolefit runs in
**Ubuntu on WSL**.

Git carries the code but **not** your data or secrets. You carry three things
yourself:

| Carry | Why | How |
|---|---|---|
| **The database export file** | All accounts and resumes | `npm run db:export` on the old PC (Part A) |
| **`ENCRYPTION_KEY`** from `apps/backend/.env` | Saved OpenRouter API keys are encrypted with it. Without it, every user has to enter their key again. | Copy the line (Part A, step 4) |
| `JWT_SECRET` from the same file | Optional. Without it, everyone just signs in once more. | Copy the line |
| `apps/service/.env`, `apps/frontend/.env` | Only if you created them (optional tuning) | Copy the files |
| Access to GitHub | To clone the code | A new SSH key, or HTTPS sign-in (Part B, step 3) |

Don't copy these. `npm run setup` and the app recreate them:
- `node_modules`, the Python `.venv`, `.dev/`;
- the headline model;
- the https certificate;
- the Typesense search index: it only holds a searchable copy of the jobs and
  resumes in the database, so the import queues every job and the collector
  rebuilds the whole index (older dates included) within minutes;
- Docker volumes.

Each step says where to type it: **old PC, PowerShell** or **new PC, Ubuntu**.

---

## Part A — on the old PC

These steps assume your data is in the **Windows copy** (e.g.
`D:\Workspace\Windows\resume-builder-monorepo`). If it's in a WSL copy, run the
same commands in its Ubuntu terminal.

**1. Update the project** (old PC, PowerShell, in the project folder). The
export command is new.

```powershell
git pull
npm install
npm run setup
```

Check the new commands are there: `npm run | Select-String db:` should list
`db:export` and `db:import`.

**2. Stop Rolefit:** press **Ctrl+C** in the terminal running `npm run dev`.

**3. Export the database:**

```powershell
npm run db:export
```

It lists every collection and ends with the file's location, for example:

```
[db] saved D:\Workspace\Windows\resume-builder-monorepo\.dev\backups\rolefit-ResumeBuilder-20261223-081500.ndjson.gz
```

**4. Save the keys.** Show the two secret lines:

```powershell
Select-String '^(ENCRYPTION_KEY|JWT_SECRET)=' apps\backend\.env | ForEach-Object Line
```

Copy both lines into a password manager or another private note. Don't
send them through chat or email together with the export file.

Then check for other settings you changed (any line printed with `=>`):

```powershell
Compare-Object (Get-Content apps\backend\.env.example) (Get-Content apps\backend\.env) | Where-Object SideIndicator -eq '=>'
Test-Path apps\service\.env, apps\frontend\.env
```

Besides `ENCRYPTION_KEY` and `JWT_SECRET`, note any other changed line.
Skip lines tied to this PC: addresses such as `FRONTEND_URL` or
`TYPESENSE_HOST` with this PC's IP. If `Test-Path` prints `True` for a file,
copy that file too.

**5. Carry the export file** (and any `.env` files from step 4) to the new PC,
on a USB stick or a private cloud folder. The file contains password hashes and
encrypted API keys: keep it private.

Keep the old PC as it is until Part B works.

---

## Part B — on the new PC

**1. Install WSL with Ubuntu.** Open PowerShell **as administrator**:

```powershell
wsl --install -d Ubuntu
```

Restart Windows when asked. Ubuntu then opens and asks for a Linux user name
and password (they can differ from Windows'). From now on, **Ubuntu** means
the *Ubuntu* app from the Start menu.

**2. Install the tools** (new PC, Ubuntu):

```bash
# Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Python, Git, Docker
sudo apt install -y python3 python3-venv python3-pip git docker.io docker-compose-v2
sudo usermod -aG docker $USER
sudo systemctl enable --now docker
```

Close Ubuntu, run `wsl --terminate Ubuntu` in PowerShell, and open Ubuntu
again (this applies the docker group). Then check:

```bash
node -v          # v22.x
docker ps        # an empty table, no "permission denied"
```

**3. Get access to GitHub and clone** (new PC, Ubuntu). Pick one:

- **New SSH key** (recommended: one key per computer):

  ```bash
  ssh-keygen -t ed25519 -C "new-pc"        # Enter for the default file; choose a passphrase
  cat ~/.ssh/id_ed25519.pub                # add this on GitHub: Settings → SSH and GPG keys → New SSH key
  ssh -T git@github.com                    # "Hi <name>! You've successfully authenticated"
  git clone git@github.com:thcrafts/resume-builder-monorepo.git ~/resume-builder-monorepo
  ```

- **Or HTTPS:** `git clone https://github.com/thcrafts/resume-builder-monorepo.git ~/resume-builder-monorepo`
  (GitHub asks you to sign in, with a personal access token as the password).

Clone into your Linux home (`~`), not under `/mnt/c`, where everything is much
slower.

The old PC's WSL used an SSH alias `tiger` (`git@tiger:…`, from
`~/.ssh/config`). You only need that on the new PC if you copy that key and
config too; `git@github.com:…` works with the new key.

**4. Set up** (new PC, Ubuntu):

```bash
cd ~/resume-builder-monorepo
npm run setup
```

This takes a few minutes the first time (packages, Python, headline model,
Docker containers). It creates `apps/backend/.env` with new random keys,
which you replace next.

**5. Put your keys in** (new PC, Ubuntu):

```bash
nano apps/backend/.env
```

Replace the `ENCRYPTION_KEY=…` line with the one you saved, and `JWT_SECRET=…`
too if you saved it. Add any other changed lines from Part A, step 4. Save
with **Ctrl+O**, **Enter**, then exit with **Ctrl+X**.

If you brought `apps/service/.env` or `apps/frontend/.env`, put them in the
same place in the new copy.

**6. Import the database** (new PC, Ubuntu). Windows drives appear under
`/mnt/<letter>`. Copy the file into WSL first, e.g. from Downloads (replace
`<you>` with your Windows user name):

```bash
ls /mnt/c/Users/<you>/Downloads/rolefit-*.ndjson.gz      # find the file
cp /mnt/c/Users/<you>/Downloads/rolefit-ResumeBuilder-20261223-081500.ndjson.gz ~/
npm run db:import -- ~/rolefit-ResumeBuilder-20261223-081500.ndjson.gz
```

(Use your file's real name. A Windows path such as `C:\Users\<you>\Downloads\…`
works as well.)

The import checks the whole file, then lists each collection with ✔. If it
stops instead:

| It says | Do this |
|---|---|
| `ENCRYPTION_KEY … differs from the exporting copy's` | The key from step 5 isn't in place: check the line in `apps/backend/.env` (no spaces or quotes around it) |
| `already has data` | Add `--replace` (you probably ran the app once already); the current contents are backed up to `.dev/backups/` first |
| `The app is running` | Stop `npm run dev` (Ctrl+C) and import again |
| `incomplete` / `can't be read` | The copy is damaged: copy the file again, or export again on the old PC |

**7. Start Rolefit** (new PC, Ubuntu):

```bash
npm run dev
```

In the Windows browser open **<https://localhost:5173>**. Accept the
certificate warning once (*Advanced → Proceed*), then sign in with your usual
email and password.

**8. Check that everything came along:**

- **Resumes:** your list is there. Generate one resume to check that the
  OpenRouter key works.
- **Job board:** fills up within a few minutes, older dates included, while
  the collector rebuilds the search index (the `service` lines in the
  `npm run dev` output).
- **Settings → Resume folder:** if it shows the old PC's path (for example
  another Windows user name), change it, or click **Create folder** when
  asked.
- **Browser extension:** build it, then load it in Chrome or Edge:

  ```bash
  npm run build:extension
  ```

  In `chrome://extensions`, turn on *Developer mode*, then *Load unpacked*, and
  pick `\\wsl.localhost\Ubuntu\home\<linux user>\resume-builder-monorepo\apps\extension\dist`.
  (`wsl -l` in PowerShell shows the distro name if it isn't `Ubuntu`.) Sign in
  from its popup.
- In a browser on another computer: a folder chosen there for saving resumes
  has to be chosen again.

**9. Clean up:**

- Delete the export file everywhere you put it: the USB stick, Downloads, `~`
  in WSL, and `.dev\backups\` on the old PC.
- Delete the note with the keys if it isn't in a password manager.
- Once the new PC has run fine for a while, you can stop using the old one:
  stop its copy, and if you like, stop its MongoDB service
  (`Stop-Service MongoDB`, as administrator).

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Sign-in says the email or password is wrong | The import didn't go into the database the app uses. Run `npm run db:import -- <file> --replace` again from the same folder you run `npm run dev` in, with `npm run dev` stopped. |
| Generating says *"Your saved OpenRouter API key can't be read"* | That key was saved under a different `ENCRYPTION_KEY` (also possible on the old PC). Enter the key again in **Settings → OpenRouter API key**. |
| Can I copy Typesense too? | Not needed. Everything in it comes from the database: jobs are pushed by the collector, resumes by the backend. `db:import` queues every job, so the new index ends up the same as the old one. |
| Job board stays empty after 10 minutes | Check that the `service` lines in the `npm run dev` output show no errors, and that `npm run doctor` passes. |
| `localhost:5173` doesn't load in the Windows browser | Use `https://`, not `http://`. Or open the WSL address `npm run dev` prints. More in [Getting started → Troubleshooting](./getting-started.md#10-troubleshooting). |
| `docker: permission denied` | Step 2: run `sudo usermod -aG docker $USER`, then `wsl --terminate Ubuntu`, then reopen Ubuntu. |

More on running from WSL and moving data: [Windows and WSL](./windows-and-wsl.md).
