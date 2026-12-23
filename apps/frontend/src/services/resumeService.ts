// src/services/resumeService.ts
import ApiClient from "./apiClient";
import { fetchBlobDownload, fetchBlobPost } from "./blobDownload";
import { notifySessionExpired } from "../utils/sessionExpiredHandler";
import { getAuthHeaders } from "../utils/authSession";
import type { GenerationMode } from "./userService";
import type { HeadlineMode } from "@resume-builder/shared";

export interface GenerateResumeDto {
  companyName: string;
  roleType: string;
  jobDescription: string;
  aiModel?: string;
  aiVersion?: string;
  headlineMode?: HeadlineMode;
  /** Collected job this resume is for (marks it applied). */
  jobId?: string;
}

export interface ResumeResponse {
  _id: string;
  userId: string;
  companyName: string;
  roleType: string;
  jobDescription: string;
  resumeJson?: Record<string, unknown>;
  status?: 'in_progress' | 'completed' | 'failed';
  failureMessage?: string;
  aiModel?: string;
  aiVersion?: string;
  generationSource?: 'ai' | 'manual';
  headlineMode?: HeadlineMode;
  coverLetter?: string;
  answers?: Array<{ question: string; answer: string }>;
  createdAt?: string;
  updatedAt?: string;
  /** Collected job this resume was built from (job board), with this user's applied/failed state. */
  job?: ResumeJobLink | null;
  /** Applied / Rejected kept on the resume because its job isn't on the board (null when `job` is set). */
  offBoard?: OffBoardState | null;
  /** List rows omit the heavy fields (cover letter, JD, resume JSON); these flags say whether they exist. */
  hasCoverLetter?: boolean;
  hasJobDescription?: boolean;
  /** ATS match against the job; null until scored. */
  ats?: ResumeAts | null;
  /** How the headline was chosen; null for resumes made before it was stored. */
  headline?: ResumeHeadlineDecision | null;
}

/** Stored headline decision (generationMeta.headline). */
export interface ResumeHeadlineDecision {
  headline: string;
  mode: HeadlineMode;
  reason: string;
  titleClassification?: string;
  semanticStatus?: string;
}

/** ATS match of a resume against its job (see packages/shared/src/ats-score.ts). */
export interface ResumeAts {
  score: number;
  before: number;
  titleMatch: number;
  required: { hit: string[]; missing: string[] };
  preferred: { hit: string[]; missing: string[] };
  added: string[];
  unsupported: string[];
}

export interface OffBoardState {
  appliedAt: string | null;
  failedAt: string | null;
}

interface ResumeJobLink {
  id: string;
  url: string;
  title: string;
  company: string;
  closed: boolean;
  appliedAt: string | null;
  failedAt: string | null;
}

const api = ApiClient.getInstance();

/** The server answers as soon as the resume record exists; generation continues in the background. */
export interface GenerateResumeResponse {
  resumeId: string;
}


/**
 * Start resume generation. The server streams one "started" (or "error") event
 * Note: Using fetch instead of axios because:
 * - Axios in browsers uses XMLHttpRequest, which doesn't support responseType: 'stream'
 * - Fetch API with ReadableStream is the standard for real-time streaming in browsers
 * 
 * @param data Resume generation data
 * @returns The new resume's id
 */
export const generateResumeStream = async (
  data: GenerateResumeDto,
): Promise<GenerateResumeResponse> => {
  const response = await fetch(`${import.meta.env.VITE_API_BASE_URL || ''}/api/resumes/generate`, {
    method: 'POST',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
    }),
    credentials: 'include',
    body: JSON.stringify(data),
  });

  if (!response.ok) {
    if (response.status === 401) {
      notifySessionExpired();
    }
    const errorText = await response.text();
    let message = `HTTP error! status: ${response.status}`;
    try {
      const errorJson = JSON.parse(errorText);
      if (errorJson.message) {
        message = Array.isArray(errorJson.message)
          ? errorJson.message.join(', ')
          : errorJson.message;
      }
    } catch {
      if (errorText) {
        message = errorText;
      }
    }
    throw new Error(message);
  }

  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  if (!reader) {
    throw new Error('Response body is not readable');
  }

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        let eventData: { type?: string; message?: string; resumeId?: string };
        try {
          eventData = JSON.parse(line.slice(6));
        } catch {
          console.warn('Failed to parse SSE data:', line);
          continue;
        }

        if (eventData.type === 'started') {
          return { resumeId: eventData.resumeId || '' };
        }

        if (eventData.type === 'error') {
          throw new Error(eventData.message || 'Failed to generate resume');
        }
      }
    }
  }

  throw new Error('No result received from server');
};

export interface AnswerQuestionsDto {
  resumeId: string;
  questions: string; // Single text block containing all questions
}

export interface AnswerQuestionsResponse {
  questions: string[]; // Parsed questions from the text
  answers: string[];
}

export const answerQuestions = async (data: AnswerQuestionsDto) => {
  const res = await api.post<AnswerQuestionsResponse>(
    "/api/resumes/answer-questions",
    data
  );
  return res.data;
};

export interface FilterResumeParams {
  companyName?: string;
  roleType?: string;
  startDate?: string; // YYYY-MM-DD from date inputs
  endDate?: string; // YYYY-MM-DD from date inputs
}

function toLocalStartOfDayIso(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0).toISOString();
}

function toLocalEndOfDayIso(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day, 23, 59, 59, 999).toISOString();
}

/**
 * Ids of resumes whose company or role match `q` (Typesense, typo-tolerant).
 * `null` means search is offline: filter the loaded list locally instead.
 */
export const searchResumeIds = async (q: string, signal?: AbortSignal) => {
  const res = await api.get<{ ids: string[] | null }>("/api/resumes/search", {
    params: { q },
    signal,
  });
  return res.data.ids;
};

export const getResumes = async (filters?: FilterResumeParams, signal?: AbortSignal) => {
  const params = new URLSearchParams();
  if (filters?.companyName) {
    params.append("companyName", filters.companyName);
  }
  if (filters?.roleType) {
    params.append("roleType", filters.roleType);
  }
  if (filters?.startDate) {
    params.append("startDate", toLocalStartOfDayIso(filters.startDate));
  }
  if (filters?.endDate) {
    params.append("endDate", toLocalEndOfDayIso(filters.endDate));
  }

  const queryString = params.toString();
  const url = queryString
    ? `/api/resumes?${queryString}`
    : "/api/resumes";

  const res = await api.get<ResumeResponse[]>(url, { signal });
  return res.data;
};

export async function getResumeJobDescription(id: string, signal: AbortSignal) {
  const { data } = await api.get<{ jobDescription: string }>(`/api/resumes/${id}/job-description`, { signal });
  return data.jobDescription;
}

export async function getResumeGenerationStatuses(ids: string[], signal: AbortSignal) {
  const { data } = await api.get<Pick<ResumeResponse, "_id" | "status">[]>("/api/resumes/generation-statuses", {
    params: { ids: ids.join(",") },
    signal,
  });
  return data;
}

export const getResume = async (id: string) => {
  const res = await api.get<ResumeResponse>(`/api/resumes/${id}`);
  return res.data;
};

export interface UpdateResumeDto {
  companyName: string;
  roleType: string;
}

export const updateResume = async (id: string, data: UpdateResumeDto) => {
  const res = await api.put<ResumeResponse>(`/api/resumes/${id}`, data);
  return res.data;
};

export const deleteResume = async (id: string) => {
  const res = await api.delete<{ message: string }>(`/api/resumes/${id}`);
  return res.data;
};

export interface BulkDeleteResumeDto {
  ids: string[];
}

export interface BulkDeleteResponse {
  deleted: number;
  failed: string[];
}

export const bulkDeleteResumes = async (data: BulkDeleteResumeDto) => {
  const res = await api.delete<BulkDeleteResponse>("/api/resumes/bulk/delete", {
    data,
  });
  return res.data;
};

export const downloadResume = async (id: string) => {
  return fetchBlobDownload(`/api/resumes/${id}/download`);
};

export type CoverLetterFormat = "pdf" | "txt";

export const downloadCoverLetter = async (
  id: string,
  format: CoverLetterFormat = "pdf",
) => {
  return fetchBlobDownload(
    `/api/resumes/${id}/download-cover-letter?format=${format}`,
  );
};

/** Where this app saves resumes; `local` = this browser runs on the app's computer. */
export interface ResumeFolderStatus {
  local: boolean;
  folder: string | null;
  exists: boolean;
}

export const getResumeFolder = async () => {
  const res = await api.get<ResumeFolderStatus>("/api/resumes/folder");
  return res.data;
};

export const checkResumeFolder = async (path?: string, create = false) => {
  const res = await api.post<{ folder: string; exists: boolean; created: boolean }>(
    "/api/resumes/folder/check",
    { path, create },
  );
  return res.data;
};

export type FolderFileKind = "resume" | "cover-letter";

export const saveResumeToFolder = async (id: string, kind: FolderFileKind = "resume") => {
  const res = await api.post<{ path: string; fileName: string; folder: string }>(
    `/api/resumes/${id}/save-to-folder?kind=${kind}`,
  );
  return res.data;
};

/** Applied / Rejected / Not applied for one resume (its board job's, or its own when not on the board). */
export async function setResumeApplication(id: string, change: { applied?: boolean; failed?: boolean }) {
  const { data } = await api.put<OffBoardState>(`/api/resumes/${id}/application`, change);
  return data;
}

export const retryResume = async (id: string) => {
  const res = await api.post<{ message: string }>(`/api/resumes/${id}/retry`);
  return res.data;
};

/** Model settings apply to one run. Headline tailoring is saved on the résumé. */
export interface RegenerateOptions {
  mode?: GenerationMode;
  headlineMode?: HeadlineMode;
  /** OpenRouter model id that runs every step instead of the mode's models. */
  model?: string;
}

export const regenerateResume = async (id: string, options: RegenerateOptions = {}) => {
  const res = await api.post<{ message: string }>(
    `/api/resumes/${id}/regenerate`,
    options,
  );
  return res.data;
};

export interface FromJsonDto {
  resumeId?: string;
  resumeUpdatedAt?: string;
  companyName: string;
  roleType: string;
  jobDescription: string;
  jsonContent: string;
  aiModel: string;
  aiVersion: string;
  jobId?: string;
}

export const generatePdfFromJson = async (data: FromJsonDto) => {
  return fetchBlobPost("/api/resumes/from-json", data);
};

export const downloadTemplatePreview = async (template: string) => {
  return fetchBlobDownload(`/api/resumes/templates/${template}/preview`);
};

