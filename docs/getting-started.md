# Getting started with Rolefit

A step-by-step guide that starts from a computer with nothing installed and ends
with you applying to jobs. Follow the parts in order; each one ends with a
check so you know it worked.

1. [Install the tools](#1-install-the-tools)
2. [Get the code and set it up](#2-get-the-code-and-set-it-up)
3. [Start Rolefit](#3-start-rolefit)
4. [Create your account and settings](#4-create-your-account-and-settings)
5. [Find jobs and build resumes](#5-find-jobs-and-build-resumes)
6. [Apply with the browser extension](#6-apply-with-the-browser-extension)
7. [Let others on your network use it](#7-let-others-on-your-network-use-it)
8. [Admin accounts](#8-admin-accounts)
9. [Everyday use and updates](#9-everyday-use-and-updates)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Install the tools

You need four programs. Install them once per computer.

| Tool | Why | Version |
|---|---|---|
| **Node.js** | Runs the website and the API | 20.19+ or 22.12+ (the LTS download is fine) |
| **Python** | Runs the job collector | 3.10 or newer |
| **Docker** | Runs the search engine (Typesense), and MongoDB if you don't have one | any recent |
| **Git** | Downloads the code | any |

MongoDB does **not** need to be installed separately — if none is running,
Rolefit starts one in Docker for you.

### Windows 10 / 11

1. **Node.js** — download the LTS installer from <https://nodejs.org> and run it
   with the default options.
2. **Python** — download from <https://www.python.org/downloads/>. On the
   first installer screen tick **"Add python.exe to PATH"**, then *Install Now*.
3. **Docker** — install **Docker Desktop** from
   <https://www.docker.com/products/docker-desktop/>. Restart when asked, open
   Docker Desktop once and wait until it says *Engine running*.
   (Docker Engine inside WSL also works; Rolefit uses it automatically.)
4. **Git** — download from <https://git-scm.com> and install with the defaults.

### Ubuntu 22.04 / 24.04

```bash
# Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Python, Git, Docker
sudo apt install -y python3 python3-venv python3-pip git docker.io docker-compose-v2
sudo usermod -aG docker $USER      # then log out and back in
```

### macOS

Install [Homebrew](https://brew.sh), then:

```bash
brew install node python git
brew install --cask docker         # open Docker.app once afterwards
```

**Check:** open a **new** terminal (PowerShell on Windows) and run:

```bash
node -v        # v20.19+ or v22.12+
python --version   # 3.10+   (Ubuntu/macOS: python3 --version)
docker version     # shows Client and Server
git --version
```

If a command is "not found", reopen the terminal; if it still fails, reinstall
that tool.

---

## 2. Get the code and set it up

```bash
git clone <repo-url> rolefit
cd rolefit
npm run setup
```

`npm run setup` does everything else for you:

- installs the JavaScript packages;
- creates `apps/backend/.env` with fresh random secrets (an existing `.env` is
  never overwritten; a missing `JWT_SECRET` is added to it);
- creates the Python environment for the job collector;
- builds the shared package, then prepares the local headline model (about
  80 MB, downloaded once into `apps/backend/.dev/headline-models`; without a
  network it is retried later in the background);
- starts Typesense (and MongoDB when needed) in Docker and waits until they are ready.

Each step prints how to fix it if something is missing. You can re-run it any
time; `npm run doctor` checks the installation without changing anything.

**Check:** the last line says setup finished with no ✗ marks.

---

## 3. Start Rolefit

```bash
npm run dev
```

This one command starts four things together (each has its own colour in the
terminal): `infra` (Docker), `backend` (API), `frontend` (website) and
`service` (job collector). Keep this terminal open — **Ctrl+C** stops everything.

| What | Address |
|---|---|
| Website | <https://localhost:5173> |
| API | <http://localhost:3001/api> |

**Check:** open <https://localhost:5173> — you see the sign-in page. The
first time, the browser warns about the certificate (the website uses its own
self-signed one): click **Advanced → Proceed to localhost**. Each browser asks
once. Plain `http://` does not work on port 5173.

**Running it in Ubuntu (WSL) and browsing from Windows:** start it in the
WSL terminal and open <https://localhost:5173> in the Windows browser. If that
doesn't load, open the WSL address instead (`npm run dev` prints it, e.g.
`https://172.20.175.198:5173`). Run **one copy at a time**: if the project is
also started from a Windows folder (e.g. `D:\...\resume-builder-monorepo`),
Windows `localhost` reaches that copy instead — `npm run dev` in WSL warns
when it sees one. Stop the other copy with Ctrl+C in its terminal.

**A copy on Windows and one in WSL?** Each has its own database, so accounts
made in one aren't in the other. To move them, and to run in WSL only, see
[Windows and WSL](./windows-and-wsl.md).

> The job collector needs a few minutes on the first run to fill the job board
> (it looks back 3 days). After that it keeps checking for new postings on its
> own.

---

## 4. Create your account and settings

1. On the sign-in page click **Create one** (under *Don't have an account?*) and enter your name, email and password.
2. Open **Settings** (left menu) and fill in, top to bottom:
   - **OpenRouter API key** — required for AI resumes. Create one at
     <https://openrouter.ai/keys>, add some credit, paste it here and save.
     The key is stored encrypted.
   - **Contacts** — email, phone, LinkedIn, location. These go on your resumes
     and are what the extension types into application forms.
   - **Companies** — your work history (company, title, dates).
   - **Professional title, Education, Certifications, Baseline skills** — the
     facts the AI builds every resume from.
   - **General** — the AI model and the **Normal / Optimization** switch.
     **Normal** uses your chosen model (best quality);
     **Optimization** uses the cheapest suitable model to save money.
   - **Resume settings** — template, resume options, and the **Resume folder**
     (required): where Rolefit saves every resume PDF, by default
     `C:\Users\<you>\Documents\Resumes`. If the folder doesn't exist, a
     message offers **Create folder**. Other websites keep using your normal
     Downloads folder.
   - **Prompts** — optional; leave the defaults unless you want to change how
     resumes are written.

**Check:** Settings shows your key as saved, and **Overview** opens without errors.

---

## 5. Find jobs and build resumes

**Job board (left sidebar).** Remote jobs collected from public company job
boards, newest first. Search by title or company, filter by region and date.

**Build a resume for a job:**

1. Click a job in the sidebar. The builder on the right opens with the company,
   role and job description filled in.
   - A **red warning** means you already applied to the same company and role.
2. Check the AI model, then click **Generate Resume**.
3. The job moves to **Generating** in the sidebar and shows the current step.
   When the resume is ready, the job moves to **Applied**. If generation
   fails, the job goes back to **Not applied** with a **Generation failed ·
   Retry** button.
4. The PDF is saved into your resume folder by itself as `Eric Wang.pdf`
   (your account name; each save replaces the previous one). **Download** on
   the Resumes page saves it there the same way. A resume the browser
   extension tailors is kept as `Eric Wang_Software Engineer_Acme.pdf` (with
   the role and company), and the extension uploads it to applications as
   just `Eric Wang.pdf`.

   **Each save replaces the file**, never "Eric Wang (1).pdf":

   - *On the computer running Rolefit* (`https://localhost:5173`): the app
     writes the file into the folder from **Settings → Resume folder**
     (default `Documents\Resumes`). When Rolefit runs inside WSL, that is the
     Windows folder (`C:\Users\you\Documents\Resumes`), and Windows paths
     can be typed in Settings.
   - *On another computer* (Chrome or Edge): choose a folder once in
     **Settings → Resume folder**. Every save, including the automatic one
     when a resume finishes, replaces the file there. Without a chosen folder,
     the first **Download** asks where to save; pick *Replace* and later
     downloads replace that file. When the browser needs permission again
     (after a restart), a **Save (replace)** button appears.
   - Firefox and Safari can't replace files from a web page: they always save
     a new copy in Downloads. Use Chrome or Edge.

   **Regenerate…** (⋯ menu on a resume) asks for Normal or Optimization for
   that run, and optionally one model to use for every step.

**Resume for a job that isn't on the board:** on the **Resumes** page click
**Generate resume**, type the company, role and job description, and generate.
You can also switch the builder to *From JSON* to save a resume you already
have as JSON.

**Resumes page.** All your resumes: search by company or role, sort by any
column, open the posting, download the **PDF**, or click **Mark rejected** when
an application is turned down.

**Overview page.** Your activity and the money spent on OpenRouter (per model
and per day).

---

## 6. Apply with the browser extension

The **Rolefit Apply** extension tailors a resume to the job in your current
tab, drafts answers to the form's questions and fills the form. It never
clicks Submit — you always review first.

**Install (Chrome, Edge or Brave):**

1. In the project folder: `npm run build:extension`
2. Open `chrome://extensions` (Edge: `edge://extensions`) and switch on
   **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder `apps/extension/dist`.
4. Pin the orange Rolefit icon (puzzle-piece menu → pin).

**Use it:**

1. With Rolefit running, open a job application page (Greenhouse, Lever,
   Ashby, Workable, …).
2. Click the Rolefit icon and sign in with your Rolefit account (once).
   If Rolefit runs on another computer, open *Advanced: server address* and
   enter `http://<that computer's IP>:3001`.
3. Follow the three steps:
   1. **Tailor resume** — builds a resume for this job, or reuses the one you
      already made for it (you can also *pick one you built*).
   2. **Draft answers** — AI answers for the form's own questions.
   3. **Fill form** — types your details and answers and attaches the resume.
4. Check the form and click the site's Submit button yourself.

Hotkeys: `Alt+Shift+1` / `2` / `3` run the three steps without opening the popup.

After updating the code, run `npm run build:extension` again and click the
reload icon on the extension card. More detail: [extension/README.md](./extension/README.md).

---

## 7. Let others on your network use it

Rolefit can run on one computer and be used by everyone on the same Wi-Fi/LAN.
Each person registers their own account and uses their own OpenRouter key.

1. On the computer running Rolefit, find its IP address:
   - Windows: `ipconfig` → *IPv4 Address* (e.g. `192.168.1.20`)
   - Ubuntu/macOS: `ip addr` or `ifconfig`
2. Allow incoming connections on ports **5173** (website) and **3001** (API,
   only needed for the extension). On Windows, accept the firewall prompt for
   Node.js, or run once in an **admin** PowerShell:

   ```powershell
   New-NetFirewallRule -DisplayName "Rolefit" -Direction Inbound -Protocol TCP -LocalPort 5173,3001 -Action Allow -Profile Private
   ```

   Make sure the network is set to **Private** in Windows settings.
3. Start Rolefit as usual with `npm run dev`.
4. Others open `https://192.168.1.20:5173` (your IP) in their browser, accept
   the certificate warning once (**Advanced → Proceed**), and register.
5. Extension users on other computers set the server address to
   `http://192.168.1.20:3001`.

The website is served over https so that browsers on other computers may
replace downloaded resumes (over plain http they save "Name (1).pdf").
`VITE_HTTPS=0` in `apps/frontend/.env` switches back to http.

**Rolefit inside WSL:** by default other computers can't reach programs
running in WSL. Put this in `C:\Users\<you>\.wslconfig` (Windows 11 22H2+),
then run `wsl --shutdown` and start Rolefit again:

```ini
[wsl2]
networkingMode=mirrored
```

and, once, in an **admin** PowerShell:

```powershell
Set-NetFirewallHyperVVMSetting -Name '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -DefaultInboundAction Allow
```

**Check:** from a phone or second computer on the same network, the sign-in
page opens.

The computer must stay on with `npm run dev` running. This setup is for a
trusted home/office network; it is not hardened for the public internet.

---

## 8. Admin accounts

There is no built-in admin login. Admin rights are given to an existing account
from the terminal:

```bash
# see everyone's activity and costs ("All users" menu item)
npm run sa -w resume-builder-backend -- --email you@example.com
npm run sa -w resume-builder-backend -- --list                      # who has it
npm run sa -w resume-builder-backend -- --email you@example.com --revoke
```

The person must sign out and in again to see the change.

---

## 9. Everyday use and updates

| Task | Command |
|---|---|
| Start everything | `npm run dev` |
| Stop everything | **Ctrl+C** in that terminal |
| Check the installation | `npm run doctor` |
| Get the latest version | `git pull`, then `npm run setup`, then `npm run dev` |
| Rebuild the extension after an update | `npm run build:extension`, then reload it in `chrome://extensions` |
| Scan job boards once and exit | `npm run service:once` |
| Stop Docker containers | `npm run infra:down` |
| Copy all data to another copy (e.g. Windows → WSL) | `npm run db:export`, then `npm run db:import -- <file>` there ([guide](./windows-and-wsl.md)) |
| Move to a new PC | [Step-by-step guide](./new-pc.md) |

You can turn the computer off any time: next time `npm run dev` continues where
it stopped and the collector resumes each board from its last complete scan.
Recovery covers postings still available from each source.

---

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| Windows browser: `localhost:5173` refused or shows another copy (Rolefit in WSL) | Stop any copy started from Windows (the WSL `npm run dev` names its folder), use `https://` not `http://`, or open the WSL address `npm run dev` prints. If localhost stopped working after sleep: `wsl --shutdown` in PowerShell, then start again. |
| `EADDRINUSE ... :3001` | Rolefit is already running in another terminal. Stop it there with Ctrl+C (or close that terminal), then run `npm run dev` again. |
| Setup says Docker is not running | Open Docker Desktop and wait for *Engine running* (Ubuntu: `sudo systemctl start docker`), then re-run `npm run setup`. |
| `python` not found (Windows) | Reinstall Python with **Add python.exe to PATH** ticked, open a new terminal, run `npm run service:setup`. |
| Job board is empty | Wait a few minutes after the first start; watch the green `service` lines in the terminal. |
| "Invalid API key" or generation fails | Check the OpenRouter key and its credit in **Settings**. |
| Others can't open the site | Same network? Firewall rule from step 7? Using the IP, not `localhost`? |
| Extension can't connect | Rolefit must be running; on another computer set the server address to `http://<IP>:3001`. |
| Search shows nothing after Docker restarted | `npm run infra:status`; if Typesense is down, `npm run infra:up`. |

Still stuck? `npm run doctor` lists what is wrong and how to fix it.
