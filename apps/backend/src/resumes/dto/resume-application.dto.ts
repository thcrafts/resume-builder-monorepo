import { z } from 'zod';

/** Applied / Rejected / Not applied for one resume (on or off the board). */
export const resumeApplicationSchema = z
  .object({
    applied: z.boolean().optional(),
    failed: z.boolean().optional(),
  })
  .refine((v) => v.applied !== undefined || v.failed !== undefined, {
    message: 'Send applied or failed',
  });

/** The extension used an existing resume for a board job it recognised. */
export const linkJobSchema = z.object({
  jobId: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .describe('Collected job id'),
});
