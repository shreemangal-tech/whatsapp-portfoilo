import { z } from 'zod';
import { whatsappReconciliationReceiptSchema } from './whatsapp-reconciliation.js';

export const whatsappTemplateSetupSchema = z.object({
  id: z.uuid(),
  optionId: z.uuid(),
  status: z.enum([
    'CHECKING',
    'DISPATCHING',
    'CONFIRMED',
    'SUCCEEDED',
    'FAILED',
    'SUPERSEDED',
    'UNCERTAIN',
  ]),
  attempts: z.number().int().min(0).max(5),
  templateId: z.uuid().nullable(),
  result: z.enum(['EXISTING', 'CREATED', 'RECONCILED']).nullable(),
  refreshRequired: z.boolean(),
  requiresReview: z.boolean(),
  failureCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const reconcileTemplateSetupSchema = z.strictObject({
  outcome: whatsappReconciliationReceiptSchema.shape.outcome,
  evidenceReference:
    whatsappReconciliationReceiptSchema.shape.evidenceReference,
  requestsSettled: z.literal(true),
  expectedConnectionRevision: z.uuid().nullable(),
  expectedLeaseId: z.uuid(),
  password: z.string().min(1).max(128),
});
export const whatsappTemplateSetupReviewSchema = z.object({
  operation: whatsappTemplateSetupSchema,
  currentConnectionRevision: z.uuid().nullable(),
  sourceConnectionRevision: z.uuid(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
  reconciliation: whatsappReconciliationReceiptSchema.nullable(),
  reconciliationConnectionRevision: z.uuid().nullable(),
});
