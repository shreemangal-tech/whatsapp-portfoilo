import { z } from 'zod';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import type { NativeMessage } from './message-records.js';
import type { NativeWebhookRecord } from './webhook-records.js';

export const readReceiptSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  clinicId: z.uuid(),
  connectionId: z.uuid(),
  messageId: z.uuid(),
  appId: z.string().regex(/^\d{1,32}$/),
  phoneNumberId: z.string(),
  providerMessageId: z.string().min(1).max(512),
  status: z.enum(['PENDING', 'DISPATCHING', 'SUCCEEDED', 'FAILED']),
  attempts: z.number().int().min(0).max(5),
  failureCode: z.string().nullable(),
  workPending: z.boolean(),
  nextAttemptAt: z.iso.datetime(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export function stageReadReceipt(
  tx: ConditionalTransaction,
  db: Firestore,
  source: NativeWebhookRecord,
  message: NativeMessage,
  at: string,
) {
  tx.create(
    db.doc('whatsappReadReceiptJobs/' + source.id),
    readReceiptSchema.parse({
      id: source.id,
      clinicId: source.clinicId,
      connectionId: source.connectionId,
      messageId: message.id,
      appId: source.appId,
      phoneNumberId: source.phoneNumberId,
      providerMessageId: source.eventKey,
      status: 'PENDING',
      attempts: 0,
      failureCode: null,
      workPending: true,
      nextAttemptAt: at,
      leaseId: null,
      leaseUntil: null,
      createdAt: at,
      updatedAt: at,
    }),
  );
}
