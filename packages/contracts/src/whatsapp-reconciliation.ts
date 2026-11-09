import { z } from 'zod';
import { whatsappOperationSchema } from './whatsapp-operation.js';

export const whatsappReconciliationReceiptSchema = z.object({
  outcome: z.enum(['APPLIED', 'NOT_APPLIED']),
  evidenceReference: z
    .string()
    .min(8)
    .max(100)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]+$/),
  actorUserId: z.uuid(),
  dispatchLeaseId: z.uuid(),
  resolvedAt: z.iso.datetime(),
});
export const reconcileWhatsappOperationSchema = z.strictObject({
  outcome: whatsappReconciliationReceiptSchema.shape.outcome,
  evidenceReference:
    whatsappReconciliationReceiptSchema.shape.evidenceReference,
  requestsSettled: z.literal(true),
  expectedConnectionRevision: z.uuid(),
  expectedLeaseId: z.uuid(),
  password: z.string().min(1).max(128),
});
export const whatsappOperationReviewSchema = z.object({
  operation: whatsappOperationSchema,
  connectionRevision: z.uuid(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
  reconciliation: whatsappReconciliationReceiptSchema.nullable(),
});
