import type { ExtensionMessage } from '../shared/messages';
import type { FillProgress } from '../shared/types';
import {
  downloadResumePdf,
  getProfile,
  getResume,
  probeNestApi,
} from './api';
import { getApiBaseUrl, getDefaults, saveSettings } from './storage';
// Static on purpose: a dynamic import() in the service worker goes through
// Vite's preload helper, which uses `document` ("document is not defined").
import { buildApplicant } from '../shared/applicant';

/** The API address that answered last; reused for a minute. */
const PROBE_CACHE_MS = 60_000;
let probed: { base: string; at: number } | null = null;
let probing: Promise<string> | null = null;

async function probeAndSave(start: string, lanBases: string[]): Promise<string> {
  const apiBaseUrl = await probeNestApi(start, lanBases);
  // Settings are written only when the address changed.
  if (apiBaseUrl !== start)
    await saveSettings({ apiBaseUrl, defaults: await getDefaults() });
  probed = { base: apiBaseUrl, at: Date.now() };
  return apiBaseUrl;
}

/**
 * The API address that answers, saved to settings. Opening the popup asks
 * for it several times at once (resumes, tab state, profile); they share one
 * probe, and later calls reuse the answer for a minute. An explicit address
 * (sign-in, settings) is always probed.
 */
export async function persistNestBase(
  preferred?: string,
  lanBases: string[] = [],
): Promise<string> {
  if (preferred !== undefined || lanBases.length) {
    return probeAndSave(preferred ?? (await getApiBaseUrl()), lanBases);
  }
  const saved = await getApiBaseUrl();
  if (probed && probed.base === saved && Date.now() - probed.at < PROBE_CACHE_MS)
    return saved;
  probing ??= probeAndSave(saved, []).finally(() => {
    probing = null;
  });
  return probing;
}

export async function injectContentScript(tabId: number): Promise<void> {
  const file = chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0];
  if (!file) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: [file],
    });
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (!/Cannot access|The extensions gallery/i.test(text)) {
      console.warn('inject failed', text);
    }
  }
}

export async function sendToFrames<T>(
  tabId: number,
  message: ExtensionMessage,
): Promise<T[]> {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  const ids = frames?.map((f) => f.frameId) ?? [0];
  const results: T[] = [];
  for (const frameId of ids) {
    try {
      const response = (await chrome.tabs.sendMessage(tabId, message, {
        frameId,
      })) as T;
      if (response !== undefined) results.push(response);
    } catch {
      /* frame without listener */
    }
  }
  return results;
}

/** Fill the application form in `tabId` (default: the focused tab). */
export async function fillActiveTab(resumeId: string, tabId?: number): Promise<{
  ok: true;
  ats?: string;
  progress?: FillProgress;
}> {
  const tab =
    tabId !== undefined
      ? await chrome.tabs.get(tabId)
      : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) throw new Error('No active tab');
  await injectContentScript(tab.id);

  const [profile, resume, resumeBase64, defaults] = await Promise.all([
    getProfile(),
    getResume(resumeId),
    downloadResumePdf(resumeId),
    getDefaults(),
  ]);
  // The cover letter PDF is fetched by the page only when the form has a
  // cover-letter upload (GET_COVER_LETTER): writing one may cost an AI call.
  const applicant = buildApplicant({
    profile,
    resume,
    resumeBase64,
    defaults,
  });

  const responses = await sendToFrames<{
    ok?: boolean;
    skipped?: boolean;
    progress?: FillProgress;
    error?: string;
  }>(tab.id, { type: 'TAB_FILL_APPLICATION', applicant });

  // The frame that actually found the form (an embedded form fills inside its
  // iframe while the page around it reports "no form").
  const ran = responses.filter((r) => r && r.ok && !r.skipped);
  const used =
    ran.find((r) => !r.progress?.error && (r.progress?.filled ?? 0) > 0) ??
    ran.find((r) => !r.progress?.error) ??
    ran[0];
  if (used?.error) throw new Error(used.error);
  if (!used) {
    throw new Error('No application form found on this page');
  }
  return { ok: true, ats: used.progress?.ats, progress: used.progress };
}
