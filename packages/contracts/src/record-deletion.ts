import { z } from 'zod';

export const deletionResourceSchema = z.enum([
  'patients',
  'doctors',
  'services',
  'staff',
  'clinics',
  'plans',
]);
export const deletionRecordSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  archived: z.boolean(),
});
export const deletionPreviewSchema = deletionRecordSchema.extend({
  resource: deletionResourceSchema,
  relatedRecords: z.record(z.string(), z.number().int().nonnegative()),
  blockers: z.array(z.string()),
  permanentAllowed: z.boolean(),
});
export const permanentDeletionSchema = z.object({
  password: z.string().min(1).max(256),
  confirmation: z.literal('DELETE PERMANENTLY'),
});
export const deletionResultSchema = z.object({
  id: z.uuid(),
  resource: deletionResourceSchema,
  operation: z.enum(['archive', 'restore', 'permanent']),
});
export const deletionJobProgressSchema = z.object({
  jobId: z.uuid(),
  resource: deletionResourceSchema,
  id: z.uuid(),
  status: z.enum(['PENDING', 'RUNNING', 'FAILED', 'DONE']),
  deletedRecords: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  stage: z.string().nullable(),
  failureCode: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});
export type DeletionResource = z.infer<typeof deletionResourceSchema>;
export type DeletionRecord = z.infer<typeof deletionRecordSchema>;
export type DeletionPreview = z.infer<typeof deletionPreviewSchema>;
export type PermanentDeletion = z.infer<typeof permanentDeletionSchema>;
export type DeletionResult = z.infer<typeof deletionResultSchema>;
