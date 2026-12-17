import { z } from 'zod';
import { HEADLINE_MODES } from '@resume-builder/shared';

export const generateResumeSchema = z.object({
  companyName: z.string().min(1, 'Company name is required'),
  roleType: z.string().min(1, 'Role type is required'),
  jobDescription: z.string().min(1, 'Job description is required'),
  aiModel: z.string().optional(),
  aiVersion: z.string().optional(),
  headlineMode: z.enum(HEADLINE_MODES).optional(),
  /** Collected job this resume is for; marks the job applied. */
  jobId: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
  /**
   * Sent by the browser extension: use this job's existing resume instead of
   * creating another (a second one for the same job is web-app only).
   */
  reuseExisting: z.boolean().optional(),
});

export type GenerateResumeDto = z.infer<typeof generateResumeSchema>;
