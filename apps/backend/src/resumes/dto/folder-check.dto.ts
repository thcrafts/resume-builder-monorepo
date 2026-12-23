import { z } from 'zod';

export const folderCheckSchema = z
  .object({
    path: z.string().max(1000).optional(),
    create: z.boolean().optional(),
  })
  .default({});
