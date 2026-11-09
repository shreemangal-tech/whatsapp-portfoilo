import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import type { z } from 'zod';
import type { automationJobSchema } from './message-records.js';
import { webhookMetadataSchema } from './webhook-records.js';

/** Check provenance before any clinic fence, legacy migration or domain write. */
export async function hasAutomationSource(
  tx: ConditionalTransaction,
  db: Firestore,
  job: z.infer<typeof automationJobSchema>,
) {
  const source = webhookMetadataSchema.safeParse(
    (await tx.get(db.doc('whatsappWebhookEvents/' + job.id))).data(),
  );
  return (
    source.success &&
    source.data.id === job.id &&
    source.data.clinicId === job.clinicId &&
    source.data.connectionId === job.connectionId &&
    source.data.conversationId === job.conversationId &&
    source.data.messageId === job.messageId
  );
}
