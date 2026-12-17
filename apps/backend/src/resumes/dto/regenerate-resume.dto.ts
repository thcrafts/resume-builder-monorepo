import { z } from 'zod';
import { HEADLINE_MODES } from '@resume-builder/shared';

export const regenerateResumeSchema = z
  .object({
    /** normal = tuned per-step models; optimized = cheapest vetted model. */
    mode: z.enum(['normal', 'optimized']).optional(),
    headlineMode: z.enum(HEADLINE_MODES).optional(),
    /**
     * Optional OpenRouter model id (e.g. "openai/gpt-4o") that runs every
     * step instead of the mode's models.
     */
    model: z
      .string()
      .trim()
      .regex(/^[\w.-]+\/[\w.:-]+$/, 'Invalid model id')
      .optional(),
  })
  .default({});

export type RegenerateResumeDto = z.infer<typeof regenerateResumeSchema>;
