import { useEffect, useState } from 'react';

/** First-run guide: pin the icon, sign in, then the three steps. */
export function Welcome() {
  const [keys, setKeys] = useState<Record<string, string>>({});
  useEffect(() => {
    void chrome.commands
      .getAll()
      .then((all) => setKeys(Object.fromEntries(all.map((c) => [c.name ?? '', c.shortcut || '']))))
      .catch(() => undefined);
  }, []);
  const key = (name: string, fallback: string) => keys[name] || fallback;

  return (
    <main className="page">
      <header className="hero">
        <span className="logo" aria-hidden>
          ✦
        </span>
        <div>
          <h1>Rolefit Apply is installed</h1>
          <p>Tailor a resume to any job, draft the application answers, and fill the form — you always press Submit.</p>
        </div>
      </header>

      <section className="grid">
        <article className="card">
          <span className="num">1</span>
          <h2>Pin it</h2>
          <p>
            Click the puzzle-piece icon in the toolbar, then the pin next to <b>Rolefit Apply</b>. The orange icon is now
            one click away.
          </p>
        </article>
        <article className="card">
          <span className="num">2</span>
          <h2>Sign in once</h2>
          <p>
            Click the icon and sign in with your Rolefit account. Your Rolefit server must be running (
            <code>npm run dev</code>) and your profile and OpenRouter key set in the web app.
          </p>
        </article>
      </section>

      <h2 className="section">Then, on any job</h2>
      <ol className="flow">
        <li>
          <b>Open the posting</b> — from your Rolefit job board or any careers site (Greenhouse, Lever, Ashby, Workable and
          more). Click the Rolefit icon.
        </li>
        <li>
          <b>Tailor your resume</b> — about a minute. Jobs from your board reuse their saved description and move to{' '}
          <i>Applied</i> automatically. If you applied to the same role before, you get a red warning first.
        </li>
        <li>
          <b>Open the application form</b> and click <b>Draft answers</b> (optional) to answer its questions from your
          resume.
        </li>
        <li>
          <b>Fill form</b> — Rolefit types your details like a person and uploads your resume. Fields it is unsure about
          are left for you. <b>It never clicks Submit.</b>
        </li>
        <li>Review, submit, and click <b>Mark as applied</b>.</li>
      </ol>

      <section className="card keys">
        <h2>Shortcuts (no popup needed)</h2>
        <div>
          <kbd>{key('capture-job', 'Alt+Shift+1')}</kbd> Tailor a resume for this job
        </div>
        <div>
          <kbd>{key('capture-questions', 'Alt+Shift+2')}</kbd> Draft answers for this form
        </div>
        <div>
          <kbd>{key('fill-application', 'Alt+Shift+3')}</kbd> Fill this form
        </div>
        <button type="button" onClick={() => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
          Change shortcuts
        </button>
      </section>

      <p className="foot">
        Never filled: passwords, CAPTCHAs, SSNs, salary questions, demographic (EEO) questions and legal consents — those
        stay with you.
      </p>
    </main>
  );
}
