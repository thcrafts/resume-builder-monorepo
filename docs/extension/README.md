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
| **1. Tailor resume** | Reads the posting. A job on your Rolefit board reuses its stored description (no AI extraction) and is linked, so it moves to *Applied* when the resume is ready. Other sites: company, title and description are extracted from the page. |
| **2. Draft answers** (optional) | Reads the questions on the application form and drafts answers from the resume. |
| **3. Fill form** | Types your details like a person and uploads the resume (and cover letter if one exists). Fields it is unsure about stay for you. **Never clicks Submit.** After submitting, *Mark as applied* (board jobs). |

Before step 1 the popup shows the job, whether it is on your board, a red
**"You applied to this role before"** warning (same company + title as an
earlier resume or application), and the resume you already built for it.

Hotkeys run the same steps on the active tab: `Alt+Shift+1` / `2` / `3`
(change at `chrome://extensions/shortcuts`).

Never filled: passwords, CAPTCHAs, SSNs, salary, demographic (EEO) questions
and legal consents.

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
