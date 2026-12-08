import type {
  ApplicantPayload,
  ApplyCapture,
  ApplyDefaults,
  FillProgress,
  PageCapture,
  QuestionCapture,
  JobMatch,
  PageContext,
  ResumeListItem,
  SessionUser,
  StepName,
} from './types';

export type ExtensionMessage =
  | { type: 'PING' }
  | { type: 'GET_SESSION' }
  | { type: 'PROBE_API'; apiBaseUrl?: string; lanBases?: string[] }
  | { type: 'LOGIN'; email: string; password: string; apiBaseUrl: string; lanBases?: string[] }
  | { type: 'LOGOUT' }
  | { type: 'SAVE_SETTINGS'; apiBaseUrl: string; defaults: ApplyDefaults; lanBases?: string[] }
  | { type: 'LIST_RESUMES'; lanBases?: string[] }
  | { type: 'GET_PAGE_CONTEXT' }
  /** This tab's apply progress (each tab runs its own job). */
  | { type: 'GET_CAPTURE'; tabId?: number }
  /** Page context + job-board match for the popup's tab. */
  | { type: 'GET_TAB_STATE'; tabId?: number }
  /** The signed-in user's profile (what forms get filled with). */
  | { type: 'GET_PROFILE' }
  /** Run one step from the popup; progress arrives as CAPTURE_PROGRESS. */
  | { type: 'RUN_STEP'; step: StepName; resumeId?: string; tabId?: number }
  | { type: 'MARK_APPLIED'; jobId: string }
  | { type: 'RESET_CAPTURE' }
  | { type: 'FILL_ACTIVE_TAB'; resumeId: string; tabId?: number }
  | { type: 'TAB_GET_PAGE_CONTEXT' }
  | { type: 'TAB_CAPTURE_JOB' }
  | { type: 'TAB_CAPTURE_QUESTIONS' }
  | { type: 'TAB_SHOW_OVERLAY'; title: string; detail: string }
  | { type: 'TAB_FILL_APPLICATION'; applicant: ApplicantPayload }
  | { type: 'FILL_APPLICATION'; applicant: ApplicantPayload }
  | { type: 'ANSWER_QUESTIONS'; resumeId: string; questions: string[] }
  /** From the page while filling: the cover letter PDF, only when the form has a field for it. */
  | { type: 'GET_COVER_LETTER'; resumeId: string }
  | { type: 'FILL_PROGRESS'; progress: FillProgress }
  | { type: 'CAPTURE_PROGRESS'; tabId?: number; message: string; capture?: ApplyCapture };

export type SessionResponse = {
  apiBaseUrl: string;
  token: string | null;
  user: SessionUser | null;
  defaults: ApplyDefaults;
};

export type TabStateResponse = {
  page: PageContext | null;
  match: JobMatch | null;
};

export type CaptureResponse = {
  capture: ApplyCapture | null;
};

export type PageCaptureResponse = PageCapture;
export type QuestionCaptureResponse = QuestionCapture;

export type ProbeApiResponse = {
  apiBaseUrl: string;
};

export type LoginResponse = {
  ok: true;
  user: SessionUser;
  apiBaseUrl: string;
};

export type ListResumesResponse = {
  resumes: ResumeListItem[];
};

export type AnswerQuestionsResponse = {
  pairs: Array<{ question: string; answer: string }>;
};

export type FillStartResponse = {
  ok: true;
  ats?: string;
};
