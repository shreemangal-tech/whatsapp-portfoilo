import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import type { OutboundJob } from './outbound-records.js';

export function stageOutboundEvent(
  tx: ConditionalTransaction,
  db: Firestore,
  job: OutboundJob,
  type: 'CONVERSATION_UPDATED' | 'MESSAGE_STATUS_UPDATED',
  at: string,
) {
  tx.update(db.doc('clinics/' + job.clinicId), {
    _conversationFence: randomUUID(),
  });
  const id = randomUUID();
  tx.create(db.doc(`clinics/${job.clinicId}/conversationEvents/${id}`), {
    id,
    clinicId: job.clinicId,
    conversationId: job.conversationId,
    messageId: job.id,
    type,
    occurredAt: at,
  });
}
