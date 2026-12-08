# Rolefit Apply (browser extension)

`apps/extension` — Manifest V3, React popup, built with Vite + CRXJS.

## For users

1. Build and load it: `npm run build:extension`, then `chrome://extensions` →
   Developer mode → **Load unpacked** → `apps/extension/dist`.
2. A welcome page opens on first install (also: popup → ⚙ → *How it works*).
3. Click the icon on a job page and sign in with your Rolefit account. The
   server is found automatically (`127.0.0.1:3001`, `localhost:3001`, then
   LAN addresses). If you run the API elsewhere, open *Advanced: server address*.
   An address you type is always tried first.

### The three steps

| Step | What happens |
|---|---|
| **1. Tailor resume** | Reads the posting. A job on your Rolefit board reuses its stored description (no AI extraction) and is linked, so it moves to *Applied* when the resume is ready. Other sites: company, title and description are extracted from the page. When it is ready, a copy is saved as `Your Name_Role_Company.pdf` in your resume folder (Rolefit → Settings), or in Downloads when the app runs on another computer. |
| **2. Draft answers** (optional) | Reads the questions on the application form and drafts answers from the resume. |
| **3. Fill form** | Fills your details and uploads the resume as `Your Name.pdf` into the resume field. A cover letter (`Your Name Cover Letter.pdf`) goes only into a cover-letter field, and is written only when the form has one. Other **required** file fields (e.g. a transcript) are listed as "Needs your file". Fields it is unsure about stay for you. **Never clicks Submit.** After submitting, *Mark as applied* (board jobs). |

Before step 1 the popup shows the job, whether it is on your board and a red
**"You applied to this role before"** warning (same company + title as an
earlier resume or application).

**One resume per job from the extension.** If this job already has a resume
(the board job's, or one sent with an earlier application to the same company
+ role), step 1 is already done and there is no *Tailor* button: the popup
links to the web app, where another version can be made. Tailoring (button
or hotkey) also asks the server first: it returns the job's finished resume,
waits for one still being written, or retries a failed one instead of
creating a second. *Pick one you built* stays available.

**Several jobs at once.** Each tab runs its own steps and keeps its own
progress: start step 1 in one tab and work on another job in a second tab
meanwhile. The badge, overlays and Fill always go to the tab a step started
in.

**Fill style** (⚙ → Filling): **Instant** (default) fills each field at once;
**Type letter by letter** types like a person.

### Your details

Forms get your name (account), and from your **primary contact** in Rolefit →
Settings → Candidate: email (falls back to the account email), phone, address
and LinkedIn; GitHub and website come from the resume. The popup shows
*Fills as …* above step 3, warns when email, phone or LinkedIn is missing, and
lists everything under ⚙ → *Your details*. Nothing is stored in the
extension: the profile is read from the server on every fill.

Hotkeys run the same steps on the active tab: `Alt+Shift+1` / `2` / `3`
(change at `chrome://extensions/shortcuts`).

Never filled: passwords, CAPTCHAs, SSNs / national IDs (CPF, DNI…), salary,
demographic (EEO) questions and legal consents — in English, Portuguese and
Spanish.

### How questions are read

Each form field's question is taken, in order, from:

1. its own `<label>` (`for=` or wrapping) — text only, without the nested
   input, buttons, dropdown status text or the `*` / `✱` required mark;
2. `aria-labelledby` / `aria-label`;
3. for radio / checkbox groups, the group's question: `<fieldset><legend>`,
   `role="group"` labels, Greenhouse's `label[for="question_1[]"]`;
4. otherwise the question block above the field (Lever's
   `.application-label`): the nearest label-like text in the smallest block
   that holds only this question, skipping hint text and option labels.

Choice questions are sent with their options (`[Options: Yes | No]`) so the
drafted answer is one of them. Contact fields (name, email, phone, LinkedIn,
address, school…) come from your profile and are not sent to the AI. A
question your saved defaults cannot answer (e.g. visa sponsorship) is
answered by the AI instead of being left blank.

## For developers

- **Background** (`src/background`): `commands.ts` holds the three steps,
  shared by the popup (`RUN_STEP` message) and the hotkeys. Progress is
  saved in `chrome.storage` (`applyCapture`) and broadcast as
  `CAPTURE_PROGRESS`, so the popup can close and reopen mid-step.
- **Popup** (`src/popup`): `GET_TAB_STATE` returns the page context plus
  `GET /api/jobs/match?url=…` (board job + applied-before).
- **Content scripts** (`src/content`, `src/adapters`): per-ATS form filling.
- **Welcome page**: `welcome.html` / `src/welcome`.
- `npm run dev:extension` for a dev build with HMR (load `apps/extension/dist`).
