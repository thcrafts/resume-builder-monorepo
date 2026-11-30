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
  matchJob,
  startResumeGeneration,
  waitForResume,
} from './api';
import { persistNestBase, fillActiveTab, injectContentScript, sendToFrames } from './runtime';
import { getCapture, getToken, saveCapture } from './storage';
import { showTabOverlay } from './tab-overlay';

export const COMMAND_CAPTURE_JOB = 'capture-job';
export const COMMAND_CAPTURE_QUESTIONS = 'capture-questions';
export const COMMAND_FILL_APPLICATION = 'fill-application';

const APP = 'Rolefit Apply';
/** A board description shorter than this is not worth skipping extraction for. */
const MIN_BOARD_DESCRIPTION = 200;

let running: StepName | null = null;

export function runningStep(): StepName | null {
  return running;
}

async function activeTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab');
  return tab;
}

function broadcast(message: string, capture?: ApplyCapture): void {
  chrome.runtime.sendMessage(
    { type: 'CAPTURE_PROGRESS', message, capture } satisfies ExtensionMessage,
    () => void chrome.runtime.lastError,
  );
}

async function setBadge(text: string, color = '#2563eb'): Promise<void> {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
  } catch {
    /* ignore */
  }
}

async function overlay(tabId: number | undefined, title: string, detail: string): Promise<void> {
  const tab = await activeTab().catch(() => null);
  const id = tab?.id ?? tabId;
  if (id) await showTabOverlay(id, title, detail);
}

async function requireLogin(tabId: number): Promise<void> {
  if (await getToken()) return;
  await showTabOverlay(tabId, APP, 'Click the Rolefit icon in the toolbar and sign in first.');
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

async function upsertCapture(patch: Partial<ApplyCapture>): Promise<ApplyCapture> {
  const current = (await getCapture()) || {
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
  await saveCapture(next);
  return next;
}

/** Report a stage to the popup (and keep it for when the popup reopens). */
async function stage(patch: Partial<ApplyCapture> & { stage: string }): Promise<ApplyCapture> {
  const capture = await upsertCapture(patch);
  broadcast(patch.stage, capture);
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
 * Steps 2 / 3 started on a page step 1 never saw (a resume you picked): move
 * the saved status to this page so the popup shows its progress and errors.
 */
async function adoptTab(tab: chrome.tabs.Tab, resumeId: string | undefined): Promise<ApplyCapture | null> {
  const capture = await getCapture();
  if (tab.url && (!capture?.sourceUrl || !sameJobPage(capture.sourceUrl, tab.url))) {
    return upsertCapture({
      sourceUrl: tab.url,
      jobId: null,
      companyName: '',
      roleType: '',
      jobDescription: '',
      questions: [],
      answers: [],
      resumeId: resumeId ?? capture?.resumeId ?? null,
      status: 'ready',
      stage: undefined,
      failureMessage: undefined,
    });
  }
  return capture;
}

async function safeMatch(page: PageCapture): Promise<JobMatch | null> {
  try {
    return await matchJob({ url: page.pageUrl, company: page.companyGuess, title: page.roleGuess });
  } catch {
    return null; // older server or offline: fall back to reading the page
  }
}

/**
 * Step 1 — tailor a resume for the job on this tab. A Rolefit job-board
 * posting reuses its stored description (no AI extraction) and is linked so
 * it moves to Applied when the resume is ready.
 */
async function tailorResume(): Promise<void> {
  const tab = await activeTab();
  await requireLogin(tab.id!);
  await persistNestBase();
  await setBadge('1');
  await overlay(tab.id, 'Tailoring your resume', 'Reading the job posting…');
  await stage({ status: 'extracting', stage: 'Reading the job posting…', resumeId: null, questions: [], answers: [], failureMessage: undefined });

  const page = await scrapeJob(tab.id!);
  const match = await safeMatch(page);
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
  await stage({ sourceUrl: page.pageUrl, jobId, companyName: job.companyName, roleType: job.roleType, stage: 'Understanding the job…' });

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

  await stage({
    status: 'generating',
    stage: `Tailoring your resume for ${job.companyName}…`,
    companyName: job.companyName,
    roleType: job.roleType,
    jobDescription: job.jobDescription,
  });
  await overlay(tab.id, 'Tailoring your resume', `${job.companyName} — ${job.roleType}\nThis takes about a minute. You can keep browsing.`);

  const profile = await getProfile();
  const resumeId = await startResumeGeneration({
    ...job,
    aiModel: profile.defaultAiModel || 'anthropic',
    aiVersion: profile.defaultAiVersion || 'anthropic/claude-sonnet-4.6',
    ...(jobId ? { jobId } : {}),
  });
  await stage({ resumeId, stage: 'Writing your summary, experience and skills…' });
  await waitForResume(resumeId);
  await stage({ status: 'ready', stage: 'Resume ready' });
  await setBadge('✓', '#059669');
  await overlay(tab.id, 'Resume ready', `${job.companyName} — ${job.roleType}\nOpen the application form, then draft answers or fill it.`);
}

/** Step 2 — draft answers for the questions on this application form. */
async function draftAnswers(resumeId?: string): Promise<void> {
  const tab = await activeTab();
  await requireLogin(tab.id!);
  await persistNestBase();
  let capture = await adoptTab(tab, resumeId);
  const id = resumeId || capture?.resumeId;
  if (!id) throw new Error('Tailor or pick a resume first (step 1).');
  if (resumeId && resumeId !== capture?.resumeId) capture = await upsertCapture({ resumeId });

  if (capture?.status === 'generating' || capture?.status === 'extracting') {
    await stage({ stage: 'Waiting for your resume to finish…' });
    await waitForResume(id);
    await upsertCapture({ status: 'ready' });
  }

  await setBadge('2');
  await overlay(tab.id, 'Drafting answers', 'Reading the questions on this form…');
  await stage({ status: 'answering', stage: 'Reading the questions on this form…' });
  const scraped = await scrapeQuestions(tab.id!);
  if (!scraped.questions.length && scraped.hasForm) {
    // A form with only contact fields (name, email, resume…): nothing to ask
    // the AI — don't send the whole page as "questions".
    await stage({ status: 'answered', questions: [], answers: [], stage: 'No extra questions on this form — go straight to Fill.' });
    await setBadge('✓', '#059669');
    await overlay(tab.id, 'No questions to answer', 'This form only asks for your details. Fill it next — Rolefit never submits.');
    return;
  }
  // No form detected (questions pasted in an email / plain page): send the text.
  const fallback = scraped.pageText ? [scraped.pageText.slice(0, 8000)] : [];
  if (!scraped.questions.length && !fallback.length) {
    throw new Error('No questions found here. Open the application form and try again.');
  }
  await stage({
    questions: scraped.questions,
    stage: scraped.questions.length ? `Drafting ${scraped.questions.length} answer(s)…` : 'Drafting answers…',
  });
  const payload = scraped.questions.length ? scraped.questions.map((q, i) => `${i + 1}. ${q}`).join('\n') : fallback[0];
  const result = await answerQuestions(id, payload);
  const answers = result.questions.map((question, i) => ({ question, answer: result.answers[i] || '' }));
  await stage({ status: 'answered', questions: result.questions, answers, stage: `${answers.length} answer(s) ready` });
  await setBadge('✓', '#059669');
  await overlay(tab.id, 'Answers ready', `${answers.length} answer(s) drafted. Fill the form next — Rolefit never submits.`);
}

/** Step 3 — fill this form from the resume and answers. Never submits. */
async function fillForm(resumeId?: string): Promise<void> {
  const tab = await activeTab();
  await requireLogin(tab.id!);
  await persistNestBase();
  const capture = await adoptTab(tab, resumeId);
  const id = resumeId || capture?.resumeId;
  if (!id) throw new Error('Tailor or pick a resume first (step 1).');
  if (resumeId && resumeId !== capture?.resumeId) await upsertCapture({ resumeId });
  if (capture?.status === 'generating' || capture?.status === 'extracting') {
    await stage({ stage: 'Waiting for your resume to finish…' });
    await waitForResume(id);
  }

  await setBadge('3');
  await overlay(tab.id, 'Filling the form', 'Typing like a person. Rolefit never clicks Submit.');
  await stage({ status: 'filling', stage: 'Filling the form…' });
  const result = await fillActiveTab(id);
  const p = result.progress;
  await stage({
    status: 'filled',
    stage: p ? `Filled ${p.filled} field(s)${p.skipped ? `, ${p.skipped} left for you` : ''}. Review, then submit.` : 'Filled. Review, then submit.',
  });
  await setBadge('✓', '#059669');
}

const STEP_OF_COMMAND: Record<string, StepName> = {
  [COMMAND_CAPTURE_JOB]: 'tailor',
  [COMMAND_CAPTURE_QUESTIONS]: 'answer',
  [COMMAND_FILL_APPLICATION]: 'fill',
};

/** Run one step (popup button or hotkey). One step at a time. */
export async function runStep(step: StepName, resumeId?: string): Promise<void> {
  if (running) {
    await overlay(undefined, APP, 'Still working on the previous step — one moment.');
    throw new Error('Still working on the previous step.');
  }
  running = step;
  try {
    // A new attempt: forget the previous step's error.
    await upsertCapture({ failureMessage: undefined });
    if (step === 'tailor') await tailorResume();
    else if (step === 'answer') await draftAnswers(resumeId);
    else await fillForm(resumeId);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await setBadge('!', '#dc2626');
    const capture = await upsertCapture({ status: 'failed', failureMessage: text, stage: text }).catch(() => undefined);
    await overlay(undefined, APP, text);
    broadcast(text, capture);
    throw error;
  } finally {
    running = null;
  }
}

export async function runCommand(command: string): Promise<void> {
  const step = STEP_OF_COMMAND[command];
  if (step) await runStep(step);
}
