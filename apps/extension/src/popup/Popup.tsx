import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { clearSession, getApiBaseUrl, getDefaults, getToken, getUser } from '../background/storage';
import { discoverLanApiBases } from '../shared/lan';
import { tokenOverlap } from '../shared/fuzzy';
import { webAppUrl } from './webAppUrl';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_APPLY_DEFAULTS,
  type ApplyCapture,
  type ApplyDefaults,
  type FillStyle,
  type JobMatch,
  type PageContext,
  type ProfileResponse,
  type ResumeListItem,
  type SessionUser,
  type StepName,
} from '../shared/types';

type View = 'apply' | 'settings';
type TabState = { page: PageContext | null; match: JobMatch | null; running: StepName | null };

const ATS_LABEL: Record<string, string> = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  workable: 'Workable',
  ashby: 'Ashby',
  applytojob: 'JazzHR',
  paylocity: 'Paylocity',
  generic: 'this site',
};
const BUSY: ApplyCapture['status'][] = ['extracting', 'generating', 'answering', 'filling'];
/** A capture older than this is stale (the browser was closed mid-step). */
const STALE_MS = 10 * 60 * 1000;

async function requestOrigin(apiBaseUrl: string): Promise<void> {
  const origin = `${new URL(apiBaseUrl).origin}/*`;
  if (await chrome.permissions.contains({ origins: [origin] })) return;
  if (!(await chrome.permissions.request({ origins: [origin] }))) {
    throw new Error(`Rolefit needs permission to reach ${new URL(apiBaseUrl).host}.`);
  }
}

function friendly(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/unknown message|receiving end does not exist/i.test(text)) {
    return 'The extension was just updated. Close this popup and open it again.';
  }
  if (/could not reach nest|failed to fetch|networkerror/i.test(text)) {
    return 'Cannot reach your Rolefit server. Is it running (npm run dev)? Check Settings → Server.';
  }
  if (/unauthorized|401/i.test(text)) return 'Your session expired. Sign in again.';
  return text;
}

function send<T>(message: unknown, timeoutMs = 25000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Rolefit is not responding. Reopen the popup.')), timeoutMs);
    chrome.runtime.sendMessage(message, (response: T & { error?: string }) => {
      clearTimeout(timer);
      const err = chrome.runtime.lastError?.message;
      if (err) return reject(new Error(err));
      if (response && typeof response === 'object' && response.error) return reject(new Error(response.error));
      resolve(response);
    });
  });
}


const shortDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';

/** The tab this popup was opened on: every request and progress update is for it. */
const popupTabId: Promise<number | undefined> = chrome.tabs
  .query({ active: true, currentWindow: true })
  .then(([t]) => t?.id)
  .catch(() => undefined);

/**
 * This tab's saved progress still describes the page it shows: the same board
 * job, or the same site (the posting and its application form). Each tab has
 * its own progress, so another tab's job never shows up here.
 */
function captureIsFor(capture: ApplyCapture | null, page: PageContext | null, match: JobMatch | null): boolean {
  if (!capture) return false;
  if (match?.job && capture.jobId) return capture.jobId === match.job.id;
  if (!page?.url || !capture.sourceUrl) return false;
  try {
    return new URL(capture.sourceUrl).host === new URL(page.url).host;
  } catch {
    return false;
  }
}

/** `applied`: sent with an application; `latest`: newest built for the role. */
type Preferred = { resume: ResumeListItem; reason: string; tag: 'applied' | 'latest' };

const newestFirst = (list: ResumeListItem[]) =>
  [...list].sort((a, b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? ''));

/**
 * The resume to use without tailoring again, newest application first:
 * 1. the one sent with your application to this exact board job,
 * 2. the one from your latest earlier application to the same company + role,
 * 3. the latest one you built for that company + role.
 */
function preferredResumeFor(
  resumes: ResumeListItem[],
  match: JobMatch | null,
  company: string,
  role: string,
): Preferred | null {
  const ready = new Map(resumes.map((r) => [r._id, r]));
  const app = match?.job?.application;
  if (app?.resumeId && ready.has(app.resumeId)) {
    return { resume: ready.get(app.resumeId)!, reason: `Sent with your application on ${shortDate(app.appliedAt)}`, tag: 'applied' };
  }
  // appliedBefore is newest first.
  for (const entry of match?.appliedBefore ?? []) {
    const r = entry.resumeId ? ready.get(entry.resumeId) : undefined;
    if (r) {
      return {
        resume: r,
        reason:
          entry.kind === 'application'
            ? `From your application on ${shortDate(entry.at)}`
            : `Built ${shortDate(r.createdAt)} for this role`,
        tag: entry.kind === 'application' ? 'applied' : 'latest',
      };
    }
  }
  if (!company) return null;
  for (const r of newestFirst(resumes)) {
    const c = tokenOverlap(company, r.companyName);
    const t = role ? tokenOverlap(role, r.roleType) : 0.6;
    if (c >= 0.72 && t >= 0.6) return { resume: r, reason: `Built ${shortDate(r.createdAt)} for this role`, tag: 'latest' };
  }
  return null;
}

/** Contact details forms get filled with (mirrors buildApplicant). */
function fillDetails(profile: ProfileResponse | null) {
  if (!profile) return null;
  const contact = profile.contacts?.find((c) => c.isPrimary) ?? profile.contacts?.[0];
  return {
    name: profile.name || '',
    email: contact?.email || profile.email || '',
    phone: contact?.phone || '',
    linkedin: contact?.linkedin || '',
    address: contact?.address || '',
  };
}

function Logo() {
  return (
    <span className="logo" aria-hidden>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
        <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
      </svg>
    </span>
  );
}

function Spinner() {
  return <span className="spinner" role="status" aria-label="Working" />;
}

function Step({
  n,
  title,
  hint,
  state,
  children,
}: {
  n: number;
  title: string;
  hint: string;
  state: 'todo' | 'next' | 'running' | 'done' | 'locked';
  children?: ReactNode;
}) {
  return (
    <li className={`step step-${state}`}>
      <span className="step-dot" aria-hidden>
        {state === 'done' ? '✓' : state === 'running' ? <Spinner /> : n}
      </span>
      <div className="step-body">
        <div className="step-title">{title}</div>
        <div className="step-hint">{hint}</div>
        {children ? <div className="step-actions">{children}</div> : null}
      </div>
    </li>
  );
}

export function Popup() {
  const [booted, setBooted] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [view, setView] = useState<View>('apply');
  const [error, setError] = useState('');

  // sign-in
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_BASE_URL);
  const [showServer, setShowServer] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  // apply
  const [tab, setTab] = useState<TabState>({ page: null, match: null, running: null });
  const [tabLoading, setTabLoading] = useState(true);
  const [capture, setCapture] = useState<ApplyCapture | null>(null);
  const [resumes, setResumes] = useState<ResumeListItem[]>([]);
  const [resumeId, setResumeId] = useState('');
  const [picking, setPicking] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [markedApplied, setMarkedApplied] = useState(false);
  const [profile, setProfile] = useState<ProfileResponse | null>(null);

  // settings
  const [defaults, setDefaults] = useState<ApplyDefaults>(DEFAULT_APPLY_DEFAULTS);
  const [shortcuts, setShortcuts] = useState<chrome.commands.Command[]>([]);
  const [saved, setSaved] = useState('');

  const refreshCapture = useCallback(async () => {
    const tabId = await popupTabId;
    const res = await send<{ capture?: ApplyCapture | null }>({ type: 'GET_CAPTURE', tabId }, 4000).catch(() => null);
    setCapture(res?.capture ?? null);
    return res?.capture ?? null;
  }, []);

  const loadApply = useCallback(async () => {
    setTabLoading(true);
    setError('');
    try {
      const lanBases = await discoverLanApiBases();
      const tabId = await popupTabId;
      const [state, listed] = await Promise.all([
        send<TabState>({ type: 'GET_TAB_STATE', tabId }, 15000).catch(() => ({ page: null, match: null, running: null })),
        send<{ resumes?: ResumeListItem[] }>({ type: 'LIST_RESUMES', lanBases }),
      ]);
      setTab(state);
      setResumes(listed.resumes ?? []);
      void send<{ profile?: ProfileResponse }>({ type: 'GET_PROFILE' }, 10000)
        .then((r) => setProfile(r.profile ?? null))
        .catch(() => undefined);
      await refreshCapture();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setTabLoading(false);
    }
  }, [refreshCapture]);

  useEffect(() => {
    void (async () => {
      let tok: string | null = null;
      let url = '';
      try {
        let usr: Awaited<ReturnType<typeof getUser>>;
        let defs: Awaited<ReturnType<typeof getDefaults>>;
        [url, tok, usr, defs] = await Promise.all([getApiBaseUrl(), getToken(), getUser(), getDefaults()]);
        setApiBaseUrl(url);
        setSignedIn(!!tok);
        setUser(usr);
        setDefaults(defs);
      } catch (e) {
        setError(friendly(e));
      } finally {
        // Never leave the popup on its spinner.
        setBooted(true);
      }
      if (tok) {
        void loadApply();
        return;
      }
      try {
        // Find the server quietly so sign-in is just email + password.
        const lanBases = await discoverLanApiBases();
        const probe = await send<{ apiBaseUrl?: string }>({ type: 'PROBE_API', apiBaseUrl: url, lanBases }, 12000).catch(() => null);
        if (probe?.apiBaseUrl) setApiBaseUrl(probe.apiBaseUrl);
        else setShowServer(true);
      } catch {
        setShowServer(true);
      }
    })();
    void chrome.commands.getAll().then(setShortcuts).catch(() => undefined);
    const onMessage = (m: { type?: string; tabId?: number; capture?: ApplyCapture }) => {
      if (m.type !== 'CAPTURE_PROGRESS' || !m.capture) return;
      const capture = m.capture;
      void popupTabId.then((tabId) => {
        // Progress from a job running in another tab is not this popup's.
        if (m.tabId !== undefined && tabId !== undefined && m.tabId !== tabId) return;
        setCapture(capture);
        // From here the saved capture status says what is running.
        setTab((t) => (t.running ? { ...t, running: null } : t));
      });
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [loadApply]);

  // ---- derived -------------------------------------------------------------------
  const { page, match } = tab;
  const relevant = captureIsFor(capture, page, match) ? capture : null;
  const fresh = relevant && Date.now() - relevant.updatedAt < STALE_MS;
  const busy = !!(fresh && BUSY.includes(relevant.status)) || !!tab.running;
  const company = match?.job?.company || relevant?.companyName || page?.companyGuess || '';
  const role = match?.job?.title || relevant?.roleType || page?.roleGuess || '';
  const preferred = useMemo(() => preferredResumeFor(resumes, match, company, role), [resumes, match, company, role]);
  const details = fillDetails(profile);
  const missing = details
    ? (['email', 'phone', 'linkedin'] as const).filter((k) => !details[k])
    : [];
  const onWebPage = !!page?.url && /^https?:/.test(page.url);

  // Default resume: this job's tailored one, else an earlier one for it.
  useEffect(() => {
    if (relevant?.resumeId && relevant.status !== 'generating' && relevant.status !== 'extracting') {
      setResumeId(relevant.resumeId);
    } else if (preferred) setResumeId((cur) => cur || preferred.resume._id);
  }, [relevant?.resumeId, relevant?.status, preferred]);

  // While something runs, poll too (the broadcast is lost if the popup reopened).
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => void refreshCapture(), 1500);
    return () => clearInterval(id);
  }, [busy, refreshCapture]);

  const selected = resumes.find((r) => r._id === resumeId) ?? null;
  // Tailored by step 1 for this job (a picked resume has no job name here).
  const tailored =
    !!relevant?.resumeId &&
    !!relevant.companyName &&
    ['ready', 'answering', 'answered', 'filling', 'filled'].includes(relevant.status);
  const haveResume = !!selected || tailored;
  // This exact job already has its resume (tailored here, or sent with an
  // application to this job / company + role): the extension never makes a
  // second one — that is done in the web app.
  const jobHasResume = tailored || preferred?.tag === 'applied';
  const answered = relevant?.status === 'answered' || (relevant?.answers.length ?? 0) > 0;
  const filled = relevant?.status === 'filled';
  const runningStep: StepName | null =
    tab.running ??
    (fresh && relevant
      ? relevant.status === 'extracting' || relevant.status === 'generating'
        ? 'tailor'
        : relevant.status === 'answering'
          ? 'answer'
          : relevant.status === 'filling'
            ? 'fill'
            : null
      : null);
  const hotkey = (name: string, fallback: string) => shortcuts.find((c) => c.name === name)?.shortcut || fallback;
  const applied = markedApplied || !!match?.job?.application;

  // ---- actions -------------------------------------------------------------------
  async function signIn(e: FormEvent) {
    e.preventDefault();
    setSigningIn(true);
    setError('');
    try {
      const lanBases = await discoverLanApiBases();
      await requestOrigin(apiBaseUrl);
      const res = await send<{ ok?: boolean; apiBaseUrl?: string; user?: SessionUser }>({
        type: 'LOGIN',
        email,
        password,
        apiBaseUrl,
        lanBases,
      });
      if (res.apiBaseUrl) setApiBaseUrl(res.apiBaseUrl);
      setPassword('');
      setUser(res.user ?? null);
      setSignedIn(true);
      void loadApply();
    } catch (err) {
      setError(friendly(err));
    } finally {
      setSigningIn(false);
    }
  }

  async function run(step: StepName) {
    setError('');
    setMarkedApplied(false);
    try {
      setTab((t) => ({ ...t, running: step }));
      await send({
        type: 'RUN_STEP',
        step,
        tabId: await popupTabId,
        resumeId: step === 'tailor' ? undefined : resumeId || undefined,
      });
    } catch (err) {
      setTab((t) => ({ ...t, running: null }));
      setError(friendly(err));
    }
  }

  async function markApplied() {
    if (!match?.job) return;
    try {
      await send({ type: 'MARK_APPLIED', jobId: match.job.id });
      setMarkedApplied(true);
    } catch (err) {
      setError(friendly(err));
    }
  }

  async function saveSettings() {
    setError('');
    setSaved('');
    try {
      const lanBases = await discoverLanApiBases();
      await requestOrigin(apiBaseUrl);
      const res = await send<{ apiBaseUrl?: string }>({ type: 'SAVE_SETTINGS', apiBaseUrl, defaults, lanBases });
      if (res.apiBaseUrl) setApiBaseUrl(res.apiBaseUrl);
      setSaved('Saved');
      setTimeout(() => setSaved(''), 2000);
    } catch (err) {
      setError(friendly(err));
    }
  }

  async function signOut() {
    await clearSession();
    await send({ type: 'RESET_CAPTURE' }).catch(() => undefined);
    setSignedIn(false);
    setUser(null);
    setCapture(null);
    setResumes([]);
    setResumeId('');
    setView('apply');
  }

  // ---- views ---------------------------------------------------------------------
  if (!booted) {
    return (
      <div className="wrap center">
        <Spinner />
      </div>
    );
  }

  if (!signedIn) {
    return (
      <form className="wrap" onSubmit={signIn}>
        <header className="top">
          <Logo />
          <div>
            <div className="brand">Rolefit Apply</div>
            <div className="muted">Tailor, answer and fill job applications.</div>
          </div>
        </header>
        <div className="card">
          <h2>Sign in</h2>
          <p className="muted small">Use the same account as the Rolefit web app.</p>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label>
            Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <button type="button" className="link" onClick={() => setShowServer((v) => !v)}>
            {showServer ? 'Hide server' : 'Advanced: server address'}
          </button>
          {showServer ? (
            <label>
              Server address
              <input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder={DEFAULT_API_BASE_URL} />
              <span className="muted small">The Rolefit API, usually http://127.0.0.1:3001 (not the :5173 web page).</span>
            </label>
          ) : null}
          {error ? <div className="alert error">{error}</div> : null}
          <button type="submit" className="primary" disabled={signingIn}>
            {signingIn ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </form>
    );
  }

  const header = (
    <header className="top">
      <Logo />
      <div className="grow">
        <div className="brand">Rolefit Apply</div>
        <div className="muted small ellipsis">{user?.name || user?.email}</div>
      </div>
      <button
        type="button"
        className={`icon ${view === 'settings' ? 'active' : ''}`}
        onClick={() => setView(view === 'settings' ? 'apply' : 'settings')}
        title={view === 'settings' ? 'Back' : 'Settings'}
        aria-label={view === 'settings' ? 'Back' : 'Settings'}
      >
        {view === 'settings' ? '←' : '⚙'}
      </button>
    </header>
  );

  if (view === 'settings') {
    return (
      <div className="wrap">
        {header}
        <div className="card">
          <h2>Your details</h2>
          <p className="muted small">Typed into every form. Edit them in Rolefit → Settings → Candidate (primary contact).</p>
          {details ? (
            <dl className="details">
              <dt>Name</dt>
              <dd>{details.name || <em>missing</em>}</dd>
              <dt>Email</dt>
              <dd>{details.email || <em>missing</em>}</dd>
              <dt>Phone</dt>
              <dd>{details.phone || <em>missing</em>}</dd>
              <dt>LinkedIn</dt>
              <dd className="ellipsis">{details.linkedin || <em>missing</em>}</dd>
              <dt>Address</dt>
              <dd className="ellipsis">{details.address || <em>missing</em>}</dd>
            </dl>
          ) : (
            <div className="muted small">Loading…</div>
          )}
        </div>
        <div className="card">
          <h2>Filling</h2>
          <label>
            Fill style
            <select
              value={defaults.fillStyle ?? 'instant'}
              onChange={(e) => setDefaults({ ...defaults, fillStyle: e.target.value as FillStyle })}
            >
              <option value="instant">Instant — fill each field at once</option>
              <option value="type">Type letter by letter</option>
            </select>
          </label>
        </div>
        <div className="card">
          <h2>Answers for common questions</h2>
          <p className="muted small">Used when a form asks these. Leave blank to skip.</p>
          <label>
            Work authorization
            <textarea
              value={defaults.workAuthorization}
              onChange={(e) => setDefaults({ ...defaults, workAuthorization: e.target.value })}
              placeholder="Yes, I am authorized to work without sponsorship."
            />
          </label>
          <div className="row">
            <label>
              Willing to relocate
              <select value={defaults.relocate} onChange={(e) => setDefaults({ ...defaults, relocate: e.target.value as ApplyDefaults['relocate'] })}>
                <option value="">Skip</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
            <label>
              Can start on
              <input type="date" value={defaults.startDate} onChange={(e) => setDefaults({ ...defaults, startDate: e.target.value })} />
            </label>
          </div>
          <label>
            How did you hear about us?
            <input value={defaults.heardAbout} onChange={(e) => setDefaults({ ...defaults, heardAbout: e.target.value })} />
          </label>
          <div className="row">
            <label>
              Worked here before
              <select value={defaults.workedHereBefore} onChange={(e) => setDefaults({ ...defaults, workedHereBefore: e.target.value as 'yes' | 'no' })}>
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={defaults.smsOptIn} onChange={(e) => setDefaults({ ...defaults, smsOptIn: e.target.checked })} />
              SMS updates opt-in
            </label>
          </div>
        </div>
        <div className="card">
          <h2>Server</h2>
          <label>
            Rolefit API address
            <input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder={DEFAULT_API_BASE_URL} />
          </label>
        </div>
        {error ? <div className="alert error">{error}</div> : null}
        <div className="row">
          <button type="button" className="primary" onClick={() => void saveSettings()}>
            {saved || 'Save'}
          </button>
          <button type="button" onClick={() => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
            Keyboard shortcuts
          </button>
        </div>
        <div className="row">
          <button type="button" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') })}>
            How it works
          </button>
          <button type="button" className="danger" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const filteredResumes = resumes
    .filter((r) => !pickQuery || `${r.companyName} ${r.roleType}`.toLowerCase().includes(pickQuery.toLowerCase()))
    .slice(0, 40);

  return (
    <div className="wrap">
      {header}

      {/* This job */}
      <section className="card job">
        {tabLoading ? (
          <div className="muted small row-center">
            <Spinner /> Looking at this page…
          </div>
        ) : !onWebPage ? (
          <div className="muted">Open a job posting or application form, then click the Rolefit icon.</div>
        ) : (
          <>
            <div className="job-head">
              <div className="grow">
                <div className="job-company ellipsis">{company || 'Unknown company'}</div>
                <div className="job-role ellipsis">{role || page?.title}</div>
              </div>
              {match?.job ? (
                <span className="chip ok" title="This posting is on your Rolefit job board">On your board</span>
              ) : (
                <span className="chip">{ATS_LABEL[page?.ats ?? 'generic'] ?? page?.ats}</span>
              )}
            </div>
            <div className="muted small">
              {page?.isApplyPage ? 'Application form detected on this page.' : 'Job posting — the form may be one click away (Apply).'}
              {match?.job?.closed ? ' This posting looks closed.' : ''}
            </div>
            {match?.appliedBefore.length ? (
              <div className="alert error">
                <strong>You applied to this role before</strong>
                <ul>
                  {match.appliedBefore.slice(0, 3).map((a, i) => (
                    <li key={i}>
                      {shortDate(a.at)} · {a.kind === 'resume' ? 'resume built' : 'marked applied'}
                      {a.failed ? ` · ✕ rejected ${shortDate(a.failedAt)}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* Steps */}
      {onWebPage && !tabLoading ? (
        <ol className="steps">
          <Step
            n={1}
            title="Tailor your resume"
            hint={
              runningStep === 'tailor'
                ? relevant?.stage || 'Working…'
                : tailored
                  ? `Ready: ${relevant?.companyName} — ${relevant?.roleType}`
                  : selected && preferred?.resume._id === selected._id
                    ? `${preferred.reason} — ready to use.`
                    : selected
                      ? `Using a resume you picked (built ${shortDate(selected.createdAt)}).`
                      : 'A resume written for this exact job, in about a minute.'
            }
            state={runningStep === 'tailor' ? 'running' : haveResume ? 'done' : 'next'}
          >
            {runningStep !== 'tailor' && !jobHasResume ? (
              <button type="button" className={haveResume ? '' : 'primary'} disabled={busy} onClick={() => void run('tailor')}>
                Tailor resume
              </button>
            ) : null}
            {runningStep !== 'tailor' && jobHasResume ? (
              <button
                type="button"
                className="link"
                title="A second resume for the same job is made in the web app"
                onClick={() =>
                  void chrome.tabs.create({
                    url: webAppUrl(apiBaseUrl, '/resumes/new') + (match?.job?.id ? `?jobId=${match.job.id}` : ''),
                  })
                }
              >
                Need another version? Make it in the web app ↗
              </button>
            ) : null}
            {selected ? (
              <button type="button" className="link" onClick={() => setPicking((v) => !v)} title="Use a different resume">
                Using: {selected.companyName} — {selected.roleType} ▾
              </button>
            ) : resumes.length && runningStep !== 'tailor' ? (
              <button type="button" className="link" onClick={() => setPicking((v) => !v)}>
                or pick one you built ▾
              </button>
            ) : null}
          </Step>

          {picking ? (
            <li className="picker">
              <input autoFocus placeholder="Search your resumes…" value={pickQuery} onChange={(e) => setPickQuery(e.target.value)} />
              <ul>
                {filteredResumes.map((r) => (
                  <li key={r._id}>
                    <button
                      type="button"
                      className={r._id === resumeId ? 'sel' : ''}
                      onClick={() => {
                        setResumeId(r._id);
                        setPicking(false);
                        setPickQuery('');
                      }}
                    >
                      <span className="ellipsis">
                        <strong>{r.companyName}</strong> — {r.roleType}
                      </span>
                      <span className="muted small nowrap">
                        {preferred?.resume._id === r._id ? <span className="tag">{preferred.tag}</span> : null}
                        {shortDate(r.createdAt)}
                      </span>
                    </button>
                  </li>
                ))}
                {!filteredResumes.length ? <li className="muted small pad">No resumes match.</li> : null}
              </ul>
            </li>
          ) : null}

          <Step
            n={2}
            title="Draft answers (optional)"
            hint={
              runningStep === 'answer'
                ? relevant?.stage || 'Working…'
                : answered
                  ? relevant?.answers.length
                    ? `${relevant.answers.length} answer(s) ready — they are typed in when you fill.`
                    : relevant?.stage || 'No extra questions on this form — go straight to Fill.'
                  : 'Reads the questions on the form and drafts answers from your resume.'
            }
            state={runningStep === 'answer' ? 'running' : answered ? 'done' : haveResume ? 'todo' : 'locked'}
          >
            {runningStep !== 'answer' ? (
              <button type="button" disabled={busy || !haveResume} onClick={() => void run('answer')}>
                {answered ? 'Draft again' : 'Draft answers'}
              </button>
            ) : null}
          </Step>

          <Step
            n={3}
            title="Fill the form"
            hint={
              runningStep === 'fill'
                ? relevant?.stage || 'Filling…'
                : filled
                  ? relevant?.stage || 'Filled. Review it, then press Submit yourself.'
                  : 'Types your details, uploads the resume. You review and submit.'
            }
            state={runningStep === 'fill' ? 'running' : filled ? 'done' : haveResume ? 'next' : 'locked'}
          >
            {runningStep !== 'fill' ? (
              <button
                type="button"
                className={haveResume && !filled ? 'primary' : ''}
                disabled={busy || !haveResume}
                onClick={() => void run('fill')}
              >
                {filled ? 'Fill again' : 'Fill form'}
              </button>
            ) : null}
            {details && runningStep !== 'fill' ? (
              <div className="fills-as small muted" title="From Rolefit → Settings → Candidate → primary contact">
                Fills as {details.name || 'you'}
                {details.email ? ` · ${details.email}` : ''}
                {details.phone ? ` · ${details.phone}` : ''}
                {details.linkedin ? ' · LinkedIn ✓' : ''}
              </div>
            ) : null}
            {missing.length ? (
              <div className="alert warn small">
                No {missing.map((k) => ({ email: 'email', phone: 'phone number', linkedin: 'LinkedIn URL' })[k]).join(', ')} in
                your Rolefit profile — those fields stay empty. Add them in Rolefit → Settings →
                Candidate → Contacts.
              </div>
            ) : null}
            {filled && match?.job ? (
              applied ? (
                <span className="chip ok">✓ Marked applied</span>
              ) : (
                <button type="button" className="link" onClick={() => void markApplied()}>
                  Submitted? Mark as applied
                </button>
              )
            ) : null}
          </Step>
        </ol>
      ) : null}

      {relevant?.status === 'failed' && relevant.failureMessage ? (
        <div className="alert error">{friendly(relevant.failureMessage)}</div>
      ) : null}
      {error ? <div className="alert error">{error}</div> : null}

      <footer className="foot muted small">
        <span>Never clicks Submit.</span>
        <span title="Shortcuts (change in Settings → Keyboard shortcuts)">
          <kbd>{hotkey('capture-job', 'Alt+Shift+1')}</kbd> <kbd>{hotkey('capture-questions', 'Alt+Shift+2')}</kbd>{' '}
          <kbd>{hotkey('fill-application', 'Alt+Shift+3')}</kbd>
        </span>
      </footer>
    </div>
  );
}
