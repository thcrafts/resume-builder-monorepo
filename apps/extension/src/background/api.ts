import {
  NEST_UNREACHABLE_HINT,
  isViteDevProxyUrl,
  type JobMatch,
  type ProfileResponse,
  type ResumeListItem,
  type SessionUser,
} from '../shared/types';
import { getApiBaseUrl, getToken } from './storage';

const NEST_PROBE_ORDER = [
  'http://127.0.0.1:3001',
  'http://localhost:3001',
] as const;

function looksLikeHtml(text: string): boolean {
  return /<!DOCTYPE html/i.test(text) || /<html[\s>]/i.test(text);
}

function abortAfter(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function isNestJsonOk(baseUrl: string): Promise<boolean> {
  const base = baseUrl.replace(/\/$/, '');
  if (isViteDevProxyUrl(base)) return false;
  try {
    const res = await fetch(`${base}/api`, {
      method: 'GET',
      signal: abortAfter(4000),
    });
    if (!res.ok) return false;
    const text = await res.text();
    if (looksLikeHtml(text)) return false;
    const json = JSON.parse(text) as { status?: string };
    return json.status === 'ok';
  } catch {
    return false;
  }
}

export async function probeNestApi(
  preferred?: string,
  lanBases: string[] = [],
): Promise<string> {
  const extra = preferred?.replace(/\/$/, '') || '';
  // The address the user typed (or last used) wins; then the defaults, then LAN.
  const candidates: string[] = [];
  for (const base of [extra, ...NEST_PROBE_ORDER, ...lanBases]) {
    const trimmed = base.replace(/\/$/, '');
    if (!trimmed || isViteDevProxyUrl(trimmed) || candidates.includes(trimmed)) {
      continue;
    }
    candidates.push(trimmed);
  }
  for (const base of candidates) {
    if (await isNestJsonOk(base)) return base;
  }
  throw new Error(NEST_UNREACHABLE_HINT);
}

async function apiUrl(path: string): Promise<string> {
  const base = await getApiBaseUrl();
  return `${base.replace(/\/$/, '')}${path}`;
}

async function authHeaders(extra?: HeadersInit): Promise<HeadersInit> {
  const token = await getToken();
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function readError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const json = JSON.parse(text) as { message?: string | string[] };
    if (Array.isArray(json.message)) return json.message.join(', ');
    if (json.message) return json.message;
  } catch {
    /* not JSON */
  }
  if (looksLikeHtml(text)) {
    return `Got a webpage (HTTP ${res.status}) instead of Nest JSON. ${NEST_UNREACHABLE_HINT}`;
  }
  return text.slice(0, 200) || `HTTP ${res.status}`;
}

export async function login(
  email: string,
  password: string,
  apiBaseUrl: string,
): Promise<{ user: SessionUser; access_token: string }> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<{ user: SessionUser; access_token: string }>;
}

export async function getProfile(): Promise<ProfileResponse> {
  const res = await fetch(await apiUrl('/api/users/profile'), {
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<ProfileResponse>;
}

/** Ready resumes only (the list also holds failed / generating ones). */
export async function listResumes(): Promise<ResumeListItem[]> {
  const res = await fetch(await apiUrl('/api/resumes'), {
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const all = (await res.json()) as ResumeListItem[];
  return all.filter((r) => !r.status || r.status === 'completed');
}

export async function getResume(id: string): Promise<ResumeListItem> {
  const res = await fetch(await apiUrl(`/api/resumes/${id}`), {
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<ResumeListItem>;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function downloadResumePdf(id: string): Promise<string> {
  const res = await fetch(await apiUrl(`/api/resumes/${id}/download`), {
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  return blobToBase64(await res.blob());
}

/**
 * Keep a copy of a resume the extension tailored, named with the role and
 * company ("Eric Wang_Software Engineer_Acme.pdf"): in the app's resume folder
 * when the app runs on this computer, else in the browser's Downloads.
 * Returns where it went; never throws (a copy is a convenience).
 */
export async function saveResumeCopy(id: string): Promise<string | null> {
  try {
    const res = await fetch(await apiUrl(`/api/resumes/${id}/save-to-folder?name=full`), {
      method: 'POST',
      headers: await authHeaders(),
    });
    if (res.ok) {
      const saved = (await res.json()) as { path?: string };
      return saved.path ?? null;
    }
    if (res.status === 409) {
      // The resume folder is missing: say so instead of saving elsewhere.
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      return body.message ? `not saved — ${body.message}` : null;
    }
    // 403: the app runs on another computer — use this browser's Downloads.
    const pdf = await fetch(await apiUrl(`/api/resumes/${id}/download?name=full`), {
      headers: await authHeaders(),
    });
    if (!pdf.ok) return null;
    const fileName = filenameFrom(pdf.headers.get('content-disposition')) || 'Resume.pdf';
    const base64 = await blobToBase64(await pdf.blob());
    await chrome.downloads.download({
      url: `data:application/pdf;base64,${base64}`,
      filename: fileName,
      conflictAction: 'overwrite',
    });
    return `Downloads/${fileName}`;
  } catch {
    return null;
  }
}

function filenameFrom(header: string | null): string | null {
  if (!header) return null;
  const extended = header.match(/filename\*\s*=\s*[^']*'[^']*'([^;]+)/i);
  if (extended?.[1]) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch {
      /* fall back to the plain name */
    }
  }
  return header.match(/filename\s*=\s*"([^"]*)"/i)?.[1] ?? null;
}

export async function tryDownloadCoverLetterPdf(
  id: string,
): Promise<{ base64: string } | null> {
  const res = await fetch(
    await apiUrl(`/api/resumes/${id}/download-cover-letter?format=pdf`),
    { headers: await authHeaders() },
  );
  if (!res.ok) return null;
  const base64 = await blobToBase64(await res.blob());
  return { base64 };
}

export async function answerQuestions(
  resumeId: string,
  questionsText: string,
): Promise<{ questions: string[]; answers: string[] }> {
  const res = await fetch(await apiUrl('/api/resumes/answer-questions'), {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ resumeId, questions: questionsText }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<{ questions: string[]; answers: string[] }>;
}

export async function extractJobPosting(input: {
  pageText: string;
  pageTitle?: string;
  pageUrl?: string;
  companyGuess?: string;
  roleGuess?: string;
}): Promise<{
  companyName: string;
  roleType: string;
  jobDescription: string;
}> {
  const res = await fetch(await apiUrl('/api/resumes/extract-job-posting'), {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<{
    companyName: string;
    roleType: string;
    jobDescription: string;
  }>;
}

/** The job-board posting a tab URL belongs to + earlier applications. */
export async function matchJob(input: {
  url: string;
  company?: string;
  title?: string;
}): Promise<JobMatch> {
  const params = new URLSearchParams({ url: input.url });
  if (input.company) params.set('company', input.company);
  if (input.title) params.set('title', input.title);
  const res = await fetch(await apiUrl(`/api/jobs/match?${params}`), {
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<JobMatch>;
}

/** A collected job with its description (the server fills it in if missing). */
export async function getJob(id: string): Promise<{
  id: string;
  title: string;
  company: string;
  description: string;
  descriptionMissing: boolean;
}> {
  const res = await fetch(await apiUrl(`/api/jobs/${encodeURIComponent(id)}`), {
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json() as Promise<{
    id: string;
    title: string;
    company: string;
    description: string;
    descriptionMissing: boolean;
  }>;
}

export async function markJobApplied(id: string): Promise<void> {
  const res = await fetch(
    await apiUrl(`/api/jobs/${encodeURIComponent(id)}/application`),
    {
      method: 'PUT',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ applied: true }),
    },
  );
  if (!res.ok) throw new Error(await readError(res));
}

/** A new resume, or this job's existing one (`existing`), or a failed one retried. */
export interface StartedResume {
  resumeId: string;
  existing: 'completed' | 'in_progress' | null;
  retried: boolean;
}

type ReusableResume = {
  resumeId: string;
  status: 'completed' | 'in_progress' | 'failed';
};

export async function findResumeForJob(jobId: string): Promise<ReusableResume | null> {
  const res = await fetch(await apiUrl(`/api/resumes/reusable/${encodeURIComponent(jobId)}`), {
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as { resume: ReusableResume | null };
  return data.resume;
}

export async function retryResume(id: string): Promise<void> {
  const res = await fetch(await apiUrl(`/api/resumes/${encodeURIComponent(id)}/retry`), {
    method: 'POST',
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
}

export async function confirmResumeApplication(id: string, jobId: string): Promise<void> {
  try {
    const res = await fetch(
      await apiUrl(`/api/resumes/${encodeURIComponent(id)}/application/${encodeURIComponent(jobId)}`),
      { method: 'PUT', headers: await authHeaders() },
    );
    if (!res.ok) throw new Error(await readError(res));
  } catch (error) {
    const details = error instanceof Error ? ` (${error.message})` : '';
    throw new Error(`Your resume is ready, but Rolefit could not save the application${details}. Run Tailor again to retry.`);
  }
}

export async function startResumeGeneration(input: {
  companyName: string;
  roleType: string;
  jobDescription: string;
  aiModel?: string;
  aiVersion?: string;
  /** Job-board posting: the server marks it applied when the resume is done. */
  jobId?: string;
}): Promise<StartedResume> {
  const res = await fetch(await apiUrl('/api/resumes/generate'), {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    // Only a collected posting has a stable ID for automatic reuse.
    body: JSON.stringify({ ...input, reuseExisting: !!input.jobId }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const text = await res.text();
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    let event: { type?: string; message?: string; resumeId?: string; status?: string; retried?: boolean };
    try {
      event = JSON.parse(line.slice(6)) as typeof event;
    } catch {
      continue;
    }
    if (event.type === 'error') {
      throw new Error(event.message || 'Resume generation failed');
    }
    if (event.type === 'existing' && event.resumeId) {
      return {
        resumeId: event.resumeId,
        existing: event.status === 'in_progress' ? 'in_progress' : 'completed',
        retried: false,
      };
    }
    if (event.type === 'started' && event.resumeId) {
      return { resumeId: event.resumeId, existing: null, retried: event.retried === true };
    }
  }
  throw new Error('Did not receive a resume id from generate');
}

export async function waitForResume(
  resumeId: string,
  timeoutMs = 240000,
): Promise<ResumeListItem> {
  const deadline = Date.now() + timeoutMs;
  let last: ResumeListItem | null = null;
  while (Date.now() < deadline) {
    last = await getResume(resumeId);
    if (last.status === 'completed') return last;
    if (last.status === 'failed') {
      throw new Error(last.failureMessage || 'Resume generation failed');
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  throw new Error(
    'Resume is still generating. Wait, then press the questions hotkey.',
  );
}
