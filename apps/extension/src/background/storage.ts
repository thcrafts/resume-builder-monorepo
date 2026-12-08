import {
  DEFAULT_API_BASE_URL,
  DEFAULT_APPLY_DEFAULTS,
  isViteDevProxyUrl,
  type ApplyCapture,
  type ApplyDefaults,
  type SessionUser,
} from '../shared/types';

const KEYS = {
  apiBaseUrl: 'apiBaseUrl',
  token: 'access_token',
  user: 'user',
  defaults: 'applyDefaults',
  capture: 'applyCapture',
} as const;

export function sanitizeApiBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/$/, '');
  if (!trimmed || isViteDevProxyUrl(trimmed)) {
    return DEFAULT_API_BASE_URL;
  }
  return trimmed;
}

export async function getApiBaseUrl(): Promise<string> {
  const stored = await chrome.storage.local.get(KEYS.apiBaseUrl);
  const raw = (stored[KEYS.apiBaseUrl] as string) || '';
  const url = sanitizeApiBaseUrl(raw);
  if (raw && url !== raw.replace(/\/$/, '')) {
    await chrome.storage.local.set({ [KEYS.apiBaseUrl]: url });
  }
  return url;
}

export async function getToken(): Promise<string | null> {
  const stored = await chrome.storage.local.get(KEYS.token);
  return (stored[KEYS.token] as string) || null;
}

export async function getUser(): Promise<SessionUser | null> {
  const stored = await chrome.storage.local.get(KEYS.user);
  return (stored[KEYS.user] as SessionUser) || null;
}

export async function getDefaults(): Promise<ApplyDefaults> {
  const stored = await chrome.storage.local.get(KEYS.defaults);
  return {
    ...DEFAULT_APPLY_DEFAULTS,
    ...((stored[KEYS.defaults] as ApplyDefaults) || {}),
  };
}

export async function saveSession(input: {
  apiBaseUrl: string;
  token: string;
  user: SessionUser;
}): Promise<void> {
  await chrome.storage.local.set({
    [KEYS.apiBaseUrl]: sanitizeApiBaseUrl(input.apiBaseUrl),
    [KEYS.token]: input.token,
    [KEYS.user]: input.user,
  });
}

export async function saveSettings(input: {
  apiBaseUrl: string;
  defaults: ApplyDefaults;
}): Promise<void> {
  await chrome.storage.local.set({
    [KEYS.apiBaseUrl]: sanitizeApiBaseUrl(input.apiBaseUrl),
    [KEYS.defaults]: input.defaults,
  });
}

export async function clearSession(): Promise<void> {
  await chrome.storage.local.remove([KEYS.token, KEYS.user]);
}

/*
 * Progress of the apply steps, one record per browser tab, so several jobs can
 * run at once in different tabs. One storage key per tab: tabs saving at the
 * same moment never overwrite each other.
 */
const CAPTURE_PREFIX = `${KEYS.capture}:`;
const CAPTURE_MAX_AGE_MS = 24 * 3600 * 1000;

const captureKey = (tabId: number) => `${CAPTURE_PREFIX}${tabId}`;

export async function getCapture(tabId: number): Promise<ApplyCapture | null> {
  const key = captureKey(tabId);
  const stored = await chrome.storage.local.get(key);
  return (stored[key] as ApplyCapture) || null;
}

export async function saveCapture(tabId: number, capture: ApplyCapture): Promise<void> {
  await chrome.storage.local.set({
    [captureKey(tabId)]: { ...capture, updatedAt: Date.now() },
  });
}

/** Forget one tab's progress, or every tab's when no tab is given. */
export async function clearCapture(tabId?: number): Promise<void> {
  if (tabId !== undefined) {
    await chrome.storage.local.remove(captureKey(tabId));
    return;
  }
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k === KEYS.capture || k.startsWith(CAPTURE_PREFIX));
  if (keys.length) await chrome.storage.local.remove(keys);
}

/** Drop records of closed tabs, stale ones, and the old single shared record. */
export async function pruneCaptures(openTabIds: number[]): Promise<void> {
  const open = new Set(openTabIds.map(String));
  const all = await chrome.storage.local.get(null);
  const stale = Object.entries(all)
    .filter(([key, value]) => {
      if (key === KEYS.capture) return true;
      if (!key.startsWith(CAPTURE_PREFIX)) return false;
      const updatedAt = (value as ApplyCapture | undefined)?.updatedAt ?? 0;
      return !open.has(key.slice(CAPTURE_PREFIX.length)) || Date.now() - updatedAt > CAPTURE_MAX_AGE_MS;
    })
    .map(([key]) => key);
  if (stale.length) await chrome.storage.local.remove(stale);
}
