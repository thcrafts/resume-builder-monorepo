import { z } from 'zod';

import type { ResumeData } from '../templates';

export const fromJsonSchema = z.object({
  resumeId: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .optional(),
  resumeUpdatedAt: z.iso.datetime().optional(),
  companyName: z.string().min(1, 'Company name is required'),
  roleType: z.string().min(1, 'Job title is required'),
  jobDescription: z.string().min(1, 'Job description is required'),
  aiModel: z.string().min(1, 'AI model provider is required'),
  aiVersion: z.string().min(1, 'AI model version is required'),
  jobId: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
  jsonContent: z
    .string()
    .min(1, 'JSON content is required')
    .refine((val) => {
      try {
        JSON.parse(val);
        return true;
      } catch {
        return false;
      }
    }, 'Invalid JSON format')
    .transform((val) => JSON.parse(val) as ResumeData),
});

export type FromJsonDto = z.infer<typeof fromJsonSchema>;
