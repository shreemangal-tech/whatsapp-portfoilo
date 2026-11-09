import { z } from 'zod';
export const doctorLinkSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  isActive: z.boolean(),
  userId: z.uuid().nullable(),
  deletedAt: z.iso.datetime().nullable(),
});
