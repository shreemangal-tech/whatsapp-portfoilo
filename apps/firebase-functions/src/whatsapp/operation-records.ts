import { z } from 'zod';
import {
  whatsappOperationSchema,
  whatsappReconciliationReceiptSchema,
} from '@clinic/contracts';
export const whatsAppOperationRecordSchema = whatsappOperationSchema
  .omit({ retryable: true })
  .extend({
    clinicId: z.uuid(),
    connectionId: z.uuid(),
    connectionRevision: z.uuid(),
    signupId: z.uuid().nullable().default(null),
    configuredAppId: z
      .string()
      .regex(/^\d{1,32}$/)
      .nullable()
      .default(null),
    reconciliation: whatsappReconciliationReceiptSchema
      .nullable()
      .default(null),
    wabaId: z.string().regex(/^\d{1,32}$/),
    externalRequired: z.boolean(),
    actor: z.object({
      uid: z.string().min(1).max(128),
      userId: z.uuid(),
      sessionId: z.uuid(),
      issuedAt: z.number().int().nonnegative(),
    }),
    leaseId: z.uuid().nullable(),
    leaseUntil: z.iso.datetime().nullable(),
  });
export type WhatsAppOperationRecord = z.infer<
  typeof whatsAppOperationRecordSchema
>;
export function whatsAppOperationResult(job: WhatsAppOperationRecord) {
  return whatsappOperationSchema.parse({
    ...job,
    retryable: ['PENDING', 'DISPATCHING', 'CONFIRMED'].includes(job.status),
  });
}
