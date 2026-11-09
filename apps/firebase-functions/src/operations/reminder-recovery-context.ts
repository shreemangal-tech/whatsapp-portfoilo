import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import type { FirebaseActor } from '../identity/access.service.js';
import type { NotificationJob } from '../patient-portal/notification-records.js';
import {
  reminderDeliverySchema,
  reminderRef,
} from '../clinic/reminder-delivery.js';
import { reminderPolicyKey } from '../clinic/reminder-policy.service.js';
import {
  operationNotReplayable,
  operationDataInvalid,
} from './operational-records.js';

export interface ReminderRecoveryContext {
  id: string;
  key: string;
}
export async function prepareReminderRecovery(
  db: Firestore,
  tx: ConditionalTransaction,
  notification: NotificationJob,
  context: ReminderRecoveryContext | undefined,
  sourceId: string,
  currentMessageId: string,
  actor: FirebaseActor,
  at: string,
) {
  if (notification.source.type !== 'REMINDER') {
    if (context) throw operationDataInvalid();
    return () => undefined;
  }
  if (!context) throw operationNotReplayable();
  const ref = reminderRef(db, notification.clinicId, context.key);
  const row = reminderDeliverySchema.parse((await tx.get(ref)).data());
  if (
    row.id !== context.id ||
    row.id !== notification.id ||
    row.clinicId !== notification.clinicId ||
    row.appointmentId !== notification.appointmentId ||
    row.notificationId !== notification.id ||
    notification.source.reminderKey !== context.key ||
    reminderPolicyKey(row.appointmentId, row.reminderType, row.scheduledFor) !==
      context.key ||
    row.messageId !== sourceId ||
    (notification.recoveryMessageId ?? notification.messageId) !== sourceId
  )
    throw operationDataInvalid();
  if (row.status !== 'FAILED' || row.attempts >= Number.MAX_SAFE_INTEGER)
    throw operationNotReplayable();
  return () => {
    tx.update(ref, {
      status: 'SCHEDULED',
      messageId: currentMessageId,
      providerMessageId: null,
      lastError: null,
      attempts: row.attempts + 1,
      updatedAt: at,
      recoveryActor: {
        uid: actor.uid,
        userId: actor.user.id,
        sessionId: actor.sessionId,
        issuedAt: actor.issuedAt,
      },
    });
  };
}
