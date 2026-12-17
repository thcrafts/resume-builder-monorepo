export const HEADLINE_MODES = ['strict', 'balanced', 'adaptive'] as const;
export type HeadlineMode = (typeof HEADLINE_MODES)[number];
export const DEFAULT_HEADLINE_MODE: HeadlineMode = 'balanced';

export function isHeadlineMode(value: unknown): value is HeadlineMode {
  return HEADLINE_MODES.some((mode) => mode === value);
}

export function resolveHeadlineMode(value: unknown): HeadlineMode {
  return isHeadlineMode(value) ? value : DEFAULT_HEADLINE_MODE;
}
