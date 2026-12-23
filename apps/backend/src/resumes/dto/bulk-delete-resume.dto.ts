import { z } from 'zod';

export const bulkDeleteResumeSchema = z.object({
  ids: z
    .array(z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid resume ID'))
    .min(1, 'At least one resume ID is required')
    .max(500, 'At most 500 resumes at a time'),
});

export type BulkDeleteResumeDto = z.infer<typeof bulkDeleteResumeSchema>;
