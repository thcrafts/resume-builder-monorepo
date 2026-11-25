import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export function safeTimeZone(tz: string | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

export const statsQuerySchema = z
  .object({
    from: day,
    to: day,
    tz: z.string().max(64).optional().transform(safeTimeZone),
  })
  .refine((v) => v.from <= v.to, {
    message: '`from` must be on or before `to`',
    path: ['from'],
  })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366, {
    message: 'Range is limited to one year',
    path: ['to'],
  });

export type StatsQueryDto = z.infer<typeof statsQuerySchema>;
