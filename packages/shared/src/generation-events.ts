/**
 * Socket.IO events the backend sends about resume generation (only to the
 * resume's owner). Steps, in order: JD requirements → experience → headline
 * ("title") → summary + skills → ATS check.
 */
export type GenerationStep =
  | 'jd-requirements'
  | 'experience'
  | 'title'
  | 'summary'
  | 'skills'
  | 'ats';

export interface GenerationProgressEvent {
  id: string;
  step: GenerationStep;
  /** Experience: which company of how many. */
  index?: number;
  total?: number;
}

export interface GenerationDoneEvent {
  id: string;
}

export interface GenerationFailedEvent {
  id: string;
  message?: string;
}

/** Server → client events, for a typed Socket.IO client. */
export interface ResumeSocketEvents {
  'generate:progress': (event: GenerationProgressEvent) => void;
  'generate:done': (event: GenerationDoneEvent) => void;
  'generate:failed': (event: GenerationFailedEvent) => void;
}
