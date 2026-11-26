import { z } from 'zod';

/** No default copy is approved or enabled by creating a business. */
export const approvedRecoveryCopySchema = z.strictObject({
  configured: z.boolean(),
  version: z.number().int().nonnegative(),
  enabled: z.boolean(),
  text: z.string().min(1).max(500).nullable(),
  approvedAt: z.iso.datetime().nullable(),
});
export const approveRecoveryCopySchema = z.strictObject({
  expectedVersion: z.number().int().nonnegative(),
  enabled: z.boolean(),
  text: z.string().trim().min(1).max(500),
  approvesExactWording: z.literal(true),
});
export type ApprovedRecoveryCopy = z.infer<typeof approvedRecoveryCopySchema>;
