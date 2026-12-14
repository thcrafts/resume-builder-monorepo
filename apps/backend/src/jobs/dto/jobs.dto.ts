import { z } from 'zod';

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20),
  );

const page = z.coerce.number().int().min(1).max(200).default(1);

export const listJobsSchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    view: z.enum(['preview', 'notApplied', 'applied']).optional(),
    q: z.string().trim().max(200).optional().default(''),
    regions: csv,
    platforms: csv,
    outcome: z.enum(['all', 'pending', 'failed']).default('all'),
    hideClosed: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    notAppliedPage: page,
    appliedPage: page,
    perPage: z.coerce.number().int().min(10).max(250).default(100),
  })
  .refine((v) => v.to > v.from, {
    message: '`to` must be after `from`',
    path: ['to'],
  })
  .refine((v) => v.to.getTime() - v.from.getTime() <= 32 * 86_400_000, {
    message: 'Range is limited to 31 days',
    path: ['to'],
  });

export type ListJobsDto = z.infer<typeof listJobsSchema>;

export const setAppliedSchema = z.object({ applied: z.boolean() });
export type SetAppliedDto = z.infer<typeof setAppliedSchema>;

export const setFailedSchema = z.object({ failed: z.boolean() });
export type SetFailedDto = z.infer<typeof setFailedSchema>;

export const jobIdSchema = z.string().regex(/^[a-f0-9]{32}$/, 'Invalid job id');
