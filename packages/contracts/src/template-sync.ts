import { z } from 'zod';

export const whatsappTemplateSyncSchema = z.object({
  id: z.uuid(),
  status: z.enum(['PENDING', 'READING', 'SUCCEEDED', 'FAILED', 'SUPERSEDED']),
  pages: z.number().int().min(0).max(20),
  templateCount: z.number().int().min(0).max(2000),
  attempts: z.number().int().nonnegative(),
  failureCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
