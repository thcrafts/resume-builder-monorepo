import { DEFAULT_AI_VERSION } from '@resume-builder/shared';
import type { ExtensionMessage } from '../shared/messages';
import type {
  ApplyCapture,
  JobMatch,
  PageCapture,
  QuestionCapture,
  StepName,
} from '../shared/types';
import {
  answerQuestions,
  extractJobPosting,
  getJob,
  getProfile,
  getResume,
  linkResumeToJob,
  matchJob,
  saveResumeCopy,
  startResumeGeneration,
  waitForResume,
} from './api';
import { persistNestBase, fillActiveTab, injectContentScript, sendToFrames } from './runtime';
import { getCapture, getToken, saveCapture } from './storage';
import { showTabOverlay } from './tab-overlay';

const COMMAND_CAPTURE_JOB = 'capture-job';
const COMMAND_CAPTURE_QUESTIONS = 'capture-questions';
const COMMAND_FILL_APPLICATION = 'fill-application';

const APP = 'Rolefit Apply';
/** A board description shorter than this is not worth skipping extraction for. */
const MIN_BOARD_DESCRIPTION = 200;

/*
 * Every step belongs to the tab it was started in: several jobs can run at
 * once in different tabs. Overlays, the badge and the saved progress always
 * go to that tab, never to whichever tab happens to be focused.
 */
const running = new Map<number, StepName>();

export function runningStep(tabId: number | undefined): StepName | null {
  return tabId === undefined ? null : running.get(tabId) ?? null;
}

export function forgetTab(tabId: number): void {
  running.delete(tabId);
}

async function activeTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab');
  return tab;
}

/** The tab a step runs in: the popup's tab, the hotkey's tab, else the focused one. */
export async function resolveTab(tabId?: number): Promise<chrome.tabs.Tab> {
  if (tabId !== undefined) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.id !== undefined) return tab;
  }
  return activeTab();
}

function broadcast(tabId: number, message: string, capture?: ApplyCapture): void {
  chrome.runtime.sendMessage(
    { type: 'CAPTURE_PROGRESS', tabId, message, capture } satisfies ExtensionMessage,
    () => void chrome.runtime.lastError,
  );
}

async function setBadge(tabId: number, text: string, color = '#2563eb'): Promise<void> {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {
    /* the tab may be gone */
  }
}

async function overlay(tabId: number, title: string, detail: string): Promise<void> {
  await showTabOverlay(tabId, title, detail).catch(() => undefined);
}

async function requireLogin(tabId: number): Promise<void> {
  if (await getToken()) return;
  await overlay(tabId, APP, 'Click the Rolefit icon in the toolbar and sign in first.');
  throw new Error('Sign in first: click the Rolefit icon in the toolbar.');
}

async function scrapeJob(tabId: number): Promise<PageCapture> {
  await injectContentScript(tabId);
  const captures = await sendToFrames<PageCapture>(tabId, { type: 'TAB_CAPTURE_JOB' });
  const withText = [...captures].sort((a, b) => (b?.pageText?.length || 0) - (a?.pageText?.length || 0));
  if (withText[0]?.pageText) return withText[0];

  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({
      pageText: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 20000),
      pageTitle: document.title || '',
      pageUrl: location.href,
      companyGuess: document.title.split(/[-|]/)[0]?.trim() || '',
      roleGuess: document.querySelector('h1')?.textContent?.trim() || document.title || '',
      hasForm: Boolean(document.querySelector('form, input[type="email"]')),
    }),
  });
  const result = injected?.result as PageCapture | undefined;
  if (!result?.pageText) throw new Error('Could not read this page. Open the job posting and try again.');
  return result;
}

async function scrapeQuestions(tabId: number): Promise<QuestionCapture> {
  await injectContentScript(tabId);
  const captures = await sendToFrames<QuestionCapture>(tabId, { type: 'TAB_CAPTURE_QUESTIONS' });
  const withQuestions = [...captures].sort((a, b) => (b?.questions?.length || 0) - (a?.questions?.length || 0));
  if (withQuestions[0]?.questions?.length) return withQuestions[0];
  const withText = [...captures].sort((a, b) => (b?.pageText?.length || 0) - (a?.pageText?.length || 0));
  return withText[0] ?? { questions: [], pageText: '', hasForm: false };
}

async function upsertCapture(tabId: number, patch: Partial<ApplyCapture>): Promise<ApplyCapture> {
  const current = (await getCapture(tabId)) || {
    sourceUrl: '',
    companyName: '',
    roleType: '',
    jobDescription: '',
    resumeId: null,
    jobId: null,
    status: 'idle' as const,
    questions: [],
    answers: [],
    updatedAt: Date.now(),
  };
  const next: ApplyCapture = { ...current, ...patch, updatedAt: Date.now() };
  await saveCapture(tabId, next);
  return next;
}

/** Report a stage to the popup (and keep it for when the popup reopens). */
async function stage(tabId: number, patch: Partial<ApplyCapture> & { stage: string }): Promise<ApplyCapture> {
  const capture = await upsertCapture(tabId, patch);
  broadcast(tabId, patch.stage, capture);
  return capture;
}

/** Same posting: same host and path, ignoring an /apply or /application suffix. */
function sameJobPage(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    const path = (u: URL) => u.pathname.replace(/\/(apply|application)\/?$/i, '').replace(/\/$/, '');
    return x.host === y.host && path(x) === path(y);
  } catch {
    return false;
  }
}

/**
 * Steps 2 / 3 started on a page this tab's step 1 never saw (a resume you
 * picked, or the tab moved on to another site): start this tab's record over
 * for the page. On the same site (e.g. the posting's application form) the
 * tab keeps its resume.
 */
async function adoptTab(tab: chrome.tabs.Tab, resumeId: string | undefined): Promise<ApplyCapture | null> {
  const tabId = tab.id!;
  const capture = await getCapture(tabId);
  if (tab.url && (!capture?.sourceUrl || !sameJobPage(capture.sourceUrl, tab.url))) {
    let sameSite = false;
    try {
      sameSite = !!capture?.sourceUrl && new URL(capture.sourceUrl).host === new URL(tab.url).host;
    } catch {
      sameSite = false;
    }
    return upsertCapture(tabId, {
      sourceUrl: tab.url,
      jobId: sameSite ? capture?.jobId ?? null : null,
      companyName: sameSite ? capture?.companyName ?? '' : '',
      roleType: sameSite ? capture?.roleType ?? '' : '',
      jobDescription: '',
      questions: [],
      answers: [],
      resumeId: resumeId ?? (sameSite ? capture?.resumeId ?? null : null),
      status: sameSite && capture ? capture.status : 'ready',
      stage: undefined,
      failureMessage: undefined,
    });
  }
  return capture;
}

/**
 * A resume already built for this job (the board job's, or one sent with an
 * earlier application to the same company + role) that is ready or still
 * being written. Checked before any AI call.
 */
async function existingResumeFor(match: JobMatch | null): Promise<{ id: string; status: string } | null> {
  const ids = [
    match?.job?.application?.resumeId,
    ...(match?.appliedBefore ?? []).map((a) => a.resumeId),
  ].filter((id): id is string => !!id);
  for (const id of [...new Set(ids)]) {
    const resume = await getResume(id).catch(() => null);
    if (resume?.status === 'completed' || resume?.status === 'in_progress') {
      return { id, status: resume.status };
    }
  }
  return null;
}

/** Use the resume this job already has (a second one is made in the web app). */
async function adoptExistingResume(
  tabId: number,
  resumeId: string,
  stillWriting: boolean,
  job: { companyName: string; roleType: string },
): Promise<void> {
  if (stillWriting) {
    await stage(tabId, { status: 'generating', resumeId, stage: 'Your resume for this job is still being written…' });
    await waitForResume(resumeId);
  }
  await stage(tabId, { status: 'ready', resumeId, stage: 'Using the resume you already have for this job' });
  await setBadge(tabId, '✓', '#059669');
  await overlay(
    tabId,
    'Resume ready',
    `${job.companyName} — ${job.roleType}\nYou already have a resume for this job, so Rolefit uses it. To make another, use the web app.`,
  );
}

/**
 * The board job for this tab. The tab's own URL first (what the popup shows),
 * then the frame the posting was read from (e.g. an embedded Greenhouse form).
 */
export async function safeMatch(page: PageCapture, tabUrl?: string): Promise<JobMatch | null> {
  const urls = [...new Set([tabUrl, page.pageUrl].filter((u): u is string => !!u))];
  let first: JobMatch | null = null;
  for (const url of urls) {
    try {
      const match = await matchJob({ url, company: page.companyGuess, title: page.roleGuess });
      if (match.job) return match;
      first ??= match;
    } catch {
      // older server or offline: fall back to reading the page
    }
  }
  return first;
}

/**
 * Step 1 — tailor a resume for the job on this tab. A Rolefit job-board
 * posting reuses its stored description (no AI extraction) and is linked so
 * it moves to Applied when the resume is ready.
 */
async function tailorResume(tab: chrome.tabs.Tab): Promise<void> {
  const tabId = tab.id!;
  await requireLogin(tabId);
  await persistNestBase();
  await setBadge(tabId, '1');
  await overlay(tabId, 'Tailoring your resume', 'Reading the job posting…');
  await stage(tabId, { status: 'extracting', stage: 'Reading the job posting…', resumeId: null, questions: [], answers: [], failureMessage: undefined });

  const page = await scrapeJob(tabId);
  const match = await safeMatch(page, tab.url);
  const known = await existingResumeFor(match);
  if (known) {
    // A resume made for the same company + role (e.g. in the web app): this
    // board job was applied to with it, so it shows Applied too.
    if (match?.job && match.job.application?.resumeId !== known.id) {
      await linkResumeToJob(known.id, match.job.id).catch(() => undefined);
    }
    await stage(tabId, {
      sourceUrl: page.pageUrl,
      jobId: match?.job?.id ?? null,
      companyName: match?.job?.company || page.companyGuess,
      roleType: match?.job?.title || page.roleGuess,
      stage: 'Found your resume for this job',
    });
    await adoptExistingResume(tabId, known.id, known.status === 'in_progress', {
      companyName: match?.job?.company || page.companyGuess,
      roleType: match?.job?.title || page.roleGuess,
    });
    return;
  }
  let job = { companyName: page.companyGuess, roleType: page.roleGuess, jobDescription: page.pageText };
  let jobId: string | null = null;

  if (match?.job) {
    jobId = match.job.id;
    job = { companyName: match.job.company, roleType: match.job.title, jobDescription: '' };
    try {
      const detail = await getJob(match.job.id);
      if (detail.description.trim().length >= MIN_BOARD_DESCRIPTION) job.jobDescription = detail.description;
    } catch {
      /* fall back to the page below */
    }
  }
  await stage(tabId, { sourceUrl: page.pageUrl, jobId, companyName: job.companyName, roleType: job.roleType, stage: 'Understanding the job…' });

  if (!job.jobDescription) {
    const extracted = await extractJobPosting({
      pageText: page.pageText,
      pageTitle: page.pageTitle,
      pageUrl: page.pageUrl,
      companyGuess: job.companyName || page.companyGuess,
      roleGuess: job.roleType || page.roleGuess,
    });
    job = {
      companyName: match?.job?.company || extracted.companyName,
      roleType: match?.job?.title || extracted.roleType,
      jobDescription: extracted.jobDescription,
    };
  }

  await stage(tabId, {
    status: 'generating',
    stage: `Tailoring your resume for ${job.companyName}…`,
    companyName: job.companyName,
    roleType: job.roleType,
    jobDescription: job.jobDescription,
  });
  await overlay(tabId, 'Tailoring your resume', `${job.companyName} — ${job.roleType}\nThis takes about a minute. You can keep browsing.`);

  const profile = await getProfile();
  const started = await startResumeGeneration({
    ...job,
    aiModel: profile.defaultAiModel || 'anthropic',
    aiVersion: profile.defaultAiVersion || DEFAULT_AI_VERSION,
    ...(jobId ? { jobId } : {}),
  });
  const resumeId = started.resumeId;
  if (started.existing) {
    await adoptExistingResume(tabId, resumeId, started.existing === 'in_progress', job);
    return;
  }
  await stage(tabId, {
    resumeId,
    stage: started.retried
      ? 'Your earlier resume for this job failed — writing it again…'
      : 'Writing your summary, experience and skills…',
  });
  await waitForResume(resumeId);
  // A copy named with the role and company: "Eric Wang_Software Engineer_Acme.pdf".
  const savedTo = await saveResumeCopy(resumeId);
  await stage(tabId, { status: 'ready', stage: savedTo ? `Resume ready — saved to ${savedTo}` : 'Resume ready' });
  await setBadge(tabId, '✓', '#059669');
  await overlay(
    tabId,
    'Resume ready',
    `${job.companyName} — ${job.roleType}${savedTo ? `\nSaved to ${savedTo}` : ''}\nOpen the application form, then draft answers or fill it.`,
  );
}

/** Step 2 — draft answers for the questions on this application form. */
async function draftAnswers(tab: chrome.tabs.Tab, resumeId?: string): Promise<void> {
  const tabId = tab.id!;
  await requireLogin(tabId);
  await persistNestBase();
  let capture = await adoptTab(tab, resumeId);
  const id = resumeId || capture?.resumeId;
  if (!id) throw new Error('Tailor or pick a resume first (step 1).');
  if (resumeId && resumeId !== capture?.resumeId) capture = await upsertCapture(tabId, { resumeId });

  if (capture?.status === 'generating' || capture?.status === 'extracting') {
    await stage(tabId, { stage: 'Waiting for your resume to finish…' });
    await waitForResume(id);
    await upsertCapture(tabId, { status: 'ready' });
  }

  await setBadge(tabId, '2');
  await overlay(tabId, 'Drafting answers', 'Reading the questions on this form…');
  await stage(tabId, { status: 'answering', stage: 'Reading the questions on this form…' });
  const scraped = await scrapeQuestions(tabId);
  if (!scraped.questions.length && scraped.hasForm) {
    // A form with only contact fields (name, email, resume…): nothing to ask
    // the AI — don't send the whole page as "questions".
    await stage(tabId, { status: 'answered', questions: [], answers: [], stage: 'No extra questions on this form — go straight to Fill.' });
    await setBadge(tabId, '✓', '#059669');
    await overlay(tabId, 'No questions to answer', 'This form only asks for your details. Fill it next — Rolefit never submits.');
    return;
  }
  // No form detected (questions pasted in an email / plain page): send the text.
  const fallback = scraped.pageText ? [scraped.pageText.slice(0, 8000)] : [];
  if (!scraped.questions.length && !fallback.length) {
    throw new Error('No questions found here. Open the application form and try again.');
  }
  await stage(tabId, {
    questions: scraped.questions,
    stage: scraped.questions.length ? `Drafting ${scraped.questions.length} answer(s)…` : 'Drafting answers…',
  });
  const payload = scraped.questions.length ? scraped.questions.map((q, i) => `${i + 1}. ${q}`).join('\n') : fallback[0];
  const result = await answerQuestions(id, payload);
  const answers = result.questions.map((question, i) => ({ question, answer: result.answers[i] || '' }));
  await stage(tabId, { status: 'answered', questions: result.questions, answers, stage: `${answers.length} answer(s) ready` });
  await setBadge(tabId, '✓', '#059669');
  await overlay(tabId, 'Answers ready', `${answers.length} answer(s) drafted. Fill the form next — Rolefit never submits.`);
}

/** Step 3 — fill this form from the resume and answers. Never submits. */
async function fillForm(tab: chrome.tabs.Tab, resumeId?: string): Promise<void> {
  const tabId = tab.id!;
  await requireLogin(tabId);
  await persistNestBase();
  const capture = await adoptTab(tab, resumeId);
  const id = resumeId || capture?.resumeId;
  if (!id) throw new Error('Tailor or pick a resume first (step 1).');
  if (resumeId && resumeId !== capture?.resumeId) await upsertCapture(tabId, { resumeId });
  if (capture?.status === 'generating' || capture?.status === 'extracting') {
    await stage(tabId, { stage: 'Waiting for your resume to finish…' });
    await waitForResume(id);
  }

  await setBadge(tabId, '3');
  await overlay(tabId, 'Filling the form', 'Rolefit never clicks Submit.');
  await stage(tabId, { status: 'filling', stage: 'Filling the form…' });
  // Always this step's tab, even if another tab is focused by now.
  const result = await fillActiveTab(id, tabId);
  const p = result.progress;
  const uploads = p?.uploads?.length ? ` Uploaded: ${p.uploads.join('; ')}.` : '';
  const needs = p?.needsFiles?.length ? ` Needs your file: ${p.needsFiles.join(', ')}.` : '';
  await stage(tabId, {
    status: 'filled',
    stage: p
      ? `Filled ${p.filled} field(s)${p.skipped ? `, ${p.skipped} left for you` : ''}.${uploads}${needs} Review, then submit.`
      : 'Filled. Review, then submit.',
  });
  await setBadge(tabId, '✓', '#059669');
}

const STEP_OF_COMMAND: Record<string, StepName> = {
  [COMMAND_CAPTURE_JOB]: 'tailor',
  [COMMAND_CAPTURE_QUESTIONS]: 'answer',
  [COMMAND_FILL_APPLICATION]: 'fill',
};

/** Run one step (popup button or hotkey). One step at a time per tab. */
export async function runStep(step: StepName, tabId?: number, resumeId?: string): Promise<void> {
  const tab = await resolveTab(tabId);
  const id = tab.id!;
  if (running.has(id)) {
    await overlay(id, APP, 'Still working on the previous step in this tab — one moment.');
    throw new Error('Still working on the previous step in this tab.');
  }
  running.set(id, step);
  try {
    // A new attempt: forget the previous step's error.
    await upsertCapture(id, { failureMessage: undefined });
    if (step === 'tailor') await tailorResume(tab);
    else if (step === 'answer') await draftAnswers(tab, resumeId);
    else await fillForm(tab, resumeId);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await setBadge(id, '!', '#dc2626');
    const capture = await upsertCapture(id, { status: 'failed', failureMessage: text, stage: text }).catch(() => undefined);
    await overlay(id, APP, text);
    broadcast(id, text, capture);
    throw error;
  } finally {
    running.delete(id);
  }
}

export async function runCommand(command: string, tabId?: number): Promise<void> {
  const step = STEP_OF_COMMAND[command];
  if (step) await runStep(step, tabId);
}
