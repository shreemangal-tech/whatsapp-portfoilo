import { z } from 'zod';
import { offlinePaymentSchema } from '@clinic/contracts';
import { firebaseUidSchema } from '../identity/identity-record.js';

export const paymentRecordSchema = offlinePaymentSchema
  .omit({ clinic: true, subscription: true, recordedBy: true })
  .extend({
    clinicId: z.uuid(),
    subscriptionId: z.uuid().nullable(),
    recordedByUid: firebaseUidSchema,
    recordedByUserId: z.uuid(),
    idempotencyKey: z.uuid(),
  });
export type PaymentRecord = z.infer<typeof paymentRecordSchema>;
export const paymentClaimSchema = z.object({
  paymentId: z.uuid(),
});
