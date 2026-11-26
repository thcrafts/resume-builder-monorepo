import { AsyncLocalStorage } from 'node:async_hooks';

import type { GenerationMode } from '@resume-builder/shared';

/** What an OpenRouter call was made for (recorded with its cost). */
export type AiUsagePurpose =
  | 'resume'
  | 'cover-letter'
  | 'questions'
  | 'job-extract'
  | 'other';

export interface AiUsageContext {
  userId?: string;
  resumeId?: string;
  purpose?: AiUsagePurpose;
  step?: string;
  mode?: GenerationMode;
}

const storage = new AsyncLocalStorage<AiUsageContext>();

/**
 * Run `fn` with usage attribution. Nested calls inherit and extend the outer
 * context, so a resume run can tag each step without threading arguments
 * through every AI helper.
 */
export function withAiUsage<T>(context: AiUsageContext, fn: () => T): T {
  return storage.run({ ...storage.getStore(), ...context }, fn);
}

export function currentAiUsage(): AiUsageContext | undefined {
  return storage.getStore();
}
