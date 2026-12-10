import { z } from 'zod';

export const regenerateResumeSchema = z
  .object({
    /** normal = tuned per-step models; optimized = cheapest vetted model. */
    mode: z.enum(['normal', 'optimized']).optional(),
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
