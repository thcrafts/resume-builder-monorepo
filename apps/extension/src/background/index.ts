import type { ExtensionMessage } from '../shared/messages';
import type { ApplyCapture, PageContext } from '../shared/types';
import { coverLetterUploadName } from '@resume-builder/shared';
import {
  answerQuestions,
  confirmResumeApplication,
  getProfile,
  getResume,
  listResumes,
  login,
  markJobApplied,
  matchJob,
  probeNestApi,
  tryDownloadCoverLetterPdf,
} from './api';
import { forgetTab, resolveTab, runCommand, runStep, runningStep } from './commands';
// Static: see runtime.ts (no dynamic import() in the service worker).
import { detectAdapter } from '../adapters';
import {
  fillActiveTab,
  injectContentScript,
  persistNestBase,
  sendToFrames,
} from './runtime';
import {
  clearCapture,
  clearSession,
  getApiBaseUrl,
  getCapture,
  getDefaults,
  getToken,
  getUser,
  pruneCaptures,
  saveCapture,
  saveSession,
  saveSettings,
} from './storage';

async function ensureOriginPermission(apiBaseUrl: string): Promise<void> {
  let origin: string;
  try {
    origin = `${new URL(apiBaseUrl).origin}/*`;
  } catch {
    throw new Error('Invalid API URL');
  }
  const have = await chrome.permissions.contains({ origins: [origin] });
  if (have) return;
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) {
    throw new Error(`Permission denied for ${origin}`);
  }
}


chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  void handle(message, sender)
    .then(sendResponse)
    .catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error);
      sendResponse({ error: text });
    });
  return true;
});

// Each tab keeps its own progress: drop it when the tab closes, and tidy up
// records of tabs closed while the browser was off.
chrome.tabs.onRemoved.addListener((tabId) => {
  forgetTab(tabId);
  void clearCapture(tabId);
});
void chrome.tabs
  .query({})
  .then((tabs) => pruneCaptures(tabs.map((t) => t.id).filter((id): id is number => id !== undefined)))
  .catch(() => undefined);

// First install: open the short welcome guide (pin the icon, the 3 steps).
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    void chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  }
});

/**
 * A record that says "busy" while no step runs in this tab (Chrome restarted
 * the background worker mid-step): settle it from the server instead of
 * leaving the tab stuck.
 */
async function reconcileCapture(tabId: number): Promise<ApplyCapture | null> {
  const capture = await getCapture(tabId);
  if (!capture || runningStep(tabId)) return capture;
  const busy = ['extracting', 'generating', 'answering', 'filling'];
  if (!busy.includes(capture.status)) return capture;
  let patch: Partial<ApplyCapture>;
  if (capture.status === 'generating' && capture.resumeId) {
    const resume = await getResume(capture.resumeId).catch(() => null);
    if (!resume || resume.status === 'in_progress') return capture; // still being built
    if (resume.status === 'completed') {
      try {
        if (capture.jobId) await confirmResumeApplication(capture.resumeId, capture.jobId);
        patch = { status: 'ready', stage: 'Resume ready' };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        patch = { status: 'failed', failureMessage: message, stage: message };
      }
    } else {
      const message = resume.failureMessage || 'Generating the resume failed. Try again.';
      patch = { status: 'failed', failureMessage: message, stage: message };
    }
  } else {
    patch = { status: 'failed', failureMessage: 'This step was interrupted. Run it again.', stage: 'Interrupted' };
  }
  const current = await getCapture(tabId);
  if (!current || current.updatedAt !== capture.updatedAt || runningStep(tabId)) return current;
  const next: ApplyCapture = { ...current, ...patch, updatedAt: Date.now() };
  await saveCapture(tabId, next);
  return next;
}

async function pageContext(tabId?: number): Promise<PageContext> {
  const tab = await resolveTab(tabId);
  if (!tab.id || !tab.url || !/^https?:/.test(tab.url)) {
    return { url: tab.url || '', title: tab.title || '', ats: 'generic', companyGuess: '', roleGuess: '', isApplyPage: false };
  }
  await injectContentScript(tab.id);
  const contexts = await sendToFrames<PageContext>(tab.id, { type: 'TAB_GET_PAGE_CONTEXT' });
  const withForm = contexts.find((c) => c?.isApplyPage);
  if (withForm) return { ...withForm, url: tab.url };
  if (contexts[0]) return { ...contexts[0], url: tab.url };
  return {
    url: tab.url,
    title: tab.title || '',
    ats: detectAdapter(tab.url).id,
    companyGuess: tab.title?.split(/[-|]/)[0]?.trim() || '',
    roleGuess: tab.title || '',
    isApplyPage: /apply|application/i.test(tab.url),
  };
}

chrome.commands.onCommand.addListener((command, tab) => {
  void runCommand(command, tab?.id).catch((error: unknown) => {
    console.warn('Hotkey failed', error);
  });
});

async function handle(
  message: ExtensionMessage,
  _sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  switch (message.type) {
    case 'PING': {
      return { ok: true };
    }
    case 'GET_SESSION': {
      return {
        apiBaseUrl: await getApiBaseUrl(),
        token: await getToken(),
        user: await getUser(),
        defaults: await getDefaults(),
      };
    }
    case 'GET_CAPTURE': {
      const tab = await resolveTab(message.tabId).catch(() => null);
      if (tab?.id === undefined) return { capture: null };
      return { capture: await reconcileCapture(tab.id) };
    }
    case 'PROBE_API': {
      const apiBaseUrl = await persistNestBase(
        message.apiBaseUrl,
        message.lanBases,
      );
      return { apiBaseUrl };
    }
    case 'LOGIN': {
      const apiBaseUrl = await persistNestBase(
        message.apiBaseUrl,
        message.lanBases,
      );
      await ensureOriginPermission(apiBaseUrl);
      const result = await login(message.email, message.password, apiBaseUrl);
      const user = {
        _id: String(result.user._id ?? ''),
        email: result.user.email,
        name: result.user.name || result.user.email,
      };
      await saveSession({
        apiBaseUrl,
        token: result.access_token,
        user,
      });
      return { ok: true, user, apiBaseUrl };
    }
    case 'LOGOUT': {
      await clearSession();
      return { ok: true };
    }
    case 'SAVE_SETTINGS': {
      const apiBaseUrl = await probeNestApi(message.apiBaseUrl, message.lanBases);
      await ensureOriginPermission(apiBaseUrl);
      await saveSettings({
        apiBaseUrl,
        defaults: message.defaults,
      });
      return { ok: true, apiBaseUrl };
    }
    case 'LIST_RESUMES': {
      await persistNestBase(undefined, message.lanBases);
      const resumes = await listResumes();
      return {
        resumes: resumes.filter((r) => r.status !== 'in_progress' && r.status !== 'failed'),
      };
    }
    case 'GET_PAGE_CONTEXT': {
      return pageContext();
    }
    case 'GET_TAB_STATE': {
      const page = await pageContext(message.tabId).catch(() => null);
      const running = runningStep(message.tabId ?? (await resolveTab().catch(() => null))?.id);
      if (!page?.url || !/^https?:/.test(page.url) || !(await getToken())) {
        return { page, match: null, running };
      }
      await persistNestBase().catch(() => undefined);
      const match = await matchJob({
        url: page.url,
        company: page.companyGuess,
        title: page.roleGuess,
      }).catch(() => null);
      return { page, match, running };
    }
    case 'GET_PROFILE': {
      await persistNestBase().catch(() => undefined);
      return { profile: await getProfile() };
    }
    case 'RUN_STEP': {
      // Long-running: answer now, report progress via CAPTURE_PROGRESS so the
      // popup can close and reopen without losing anything.
      const tab = await resolveTab(message.tabId);
      if (runningStep(tab.id)) return { error: 'Still working on the previous step in this tab.' };
      void runStep(message.step, tab.id, message.resumeId).catch(() => undefined);
      return { started: true };
    }
    case 'MARK_APPLIED': {
      await markJobApplied(message.jobId);
      return { ok: true };
    }
    case 'RESET_CAPTURE': {
      await clearCapture();
      // Badges are per tab: clear every tab's.
      const tabs = await chrome.tabs.query({}).catch(() => []);
      await Promise.all(
        tabs.map((t) => (t.id !== undefined ? chrome.action.setBadgeText({ tabId: t.id, text: '' }).catch(() => undefined) : undefined)),
      );
      return { ok: true };
    }
    case 'ANSWER_QUESTIONS': {
      const payload = message.questions
        .map((q, i) => `${i + 1}. ${q}`)
        .join('\n');
      const result = await answerQuestions(message.resumeId, payload);
      const pairs = result.questions.map((question, index) => ({
        question,
        answer: result.answers[index] || '',
      }));
      return { pairs };
    }
    case 'GET_COVER_LETTER': {
      await persistNestBase().catch(() => undefined);
      const [cover, profile] = await Promise.all([
        tryDownloadCoverLetterPdf(message.resumeId),
        getProfile().catch(() => null),
      ]);
      return cover ? { base64: cover.base64, fileName: coverLetterUploadName(profile?.name) } : { base64: null };
    }
    case 'FILL_PROGRESS':
    case 'CAPTURE_PROGRESS': {
      return { ok: true };
    }
    case 'FILL_ACTIVE_TAB': {
      await persistNestBase();
      return fillActiveTab(message.resumeId, message.tabId);
    }
    case 'FILL_APPLICATION':
    case 'TAB_GET_PAGE_CONTEXT':
    case 'TAB_CAPTURE_JOB':
    case 'TAB_CAPTURE_QUESTIONS':
    case 'TAB_SHOW_OVERLAY':
    case 'TAB_FILL_APPLICATION': {
      return { ok: true };
    }
    default:
      console.warn('Unhandled extension message', message);
      return { ok: true };
  }
}
