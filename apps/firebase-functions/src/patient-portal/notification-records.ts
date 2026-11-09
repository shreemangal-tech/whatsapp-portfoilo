import { createHash, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import type { NativeAppointment } from '../appointments/appointment-records.js';
import { recoveryActorSchema } from '../whatsapp/outbound-records.js';

export const notificationSnapshot = (row: NativeAppointment) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.clinicId,
        row.patientId,
        row.doctorId,
        row.serviceId,
        row.bookingMode,
        row.status,
        row.startAt,
        row.endAt,
        row.timezone,
        row.feeMinor,
        row.currency,
        row.bookingReference,
        row.tokenQueueEntryId,
        row.tokenQueueSessionId,
        row.updatedAt,
      ]),
    )
    .digest('hex');
const scope = {
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  patientId: z.uuid(),
};
export const notificationPointerSchema = z.object({
  ...scope,
  currentJobId: z.uuid(),
});
export const notificationJobSchema = z.object({
  recoveryActor: recoveryActorSchema.optional(),
  recoveryMessageId: z.uuid().optional(),
  ...scope,
  id: z.uuid(),
  source: z.discriminatedUnion('type', [
    z.object({ type: z.literal('EVENT'), eventId: z.uuid() }),
    z.object({ type: z.literal('USER'), userId: z.uuid() }),
    z.object({
      type: z.literal('REMINDER'),
      reminderKey: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ]),
  snapshot: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(['PENDING', 'QUEUED', 'SENT', 'FAILED']),
  attempts: z.number().int().min(0).max(10),
  lastError: z.string().nullable(),
  workPending: z.boolean(),
  nextAttemptAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  messageId: z.uuid().nullable(),
  grantId: z.uuid().nullable(),
  peerE164: z.string().nullable(),
  encryptedToken: z.string().nullable(),
  keyVersion: z.number().int().positive().nullable(),
});
export type NotificationJob = z.infer<typeof notificationJobSchema>;
export function stageNotificationIntent(
  tx: ConditionalTransaction,
  db: Firestore,
  row: NativeAppointment,
  id: string,
  source: NotificationJob['source'],
  at = row.updatedAt,
  recoveryActor?: z.infer<typeof recoveryActorSchema>,
) {
  const job = notificationJobSchema.parse({
    ...(recoveryActor ? { recoveryActor } : {}),
    clinicId: row.clinicId,
    appointmentId: row.id,
    patientId: row.patientId,
    id,
    source,
    snapshot: notificationSnapshot(row),
    status: 'PENDING',
    attempts: 0,
    lastError: null,
    workPending: true,
    nextAttemptAt: at,
    createdAt: at,
    updatedAt: at,
    messageId: null,
    grantId: null,
    peerE164: null,
    encryptedToken: null,
    keyVersion: null,
  });
  tx.create(db.doc('appointmentNotificationJobs/' + id), job);
  tx.set(
    db.doc(`clinics/${row.clinicId}/appointmentNotificationState/${row.id}`),
    {
      clinicId: row.clinicId,
      appointmentId: row.id,
      patientId: row.patientId,
      currentJobId: id,
    },
  );
  tx.update(db.doc('clinics/' + row.clinicId), {
    _notificationFence: randomUUID(),
  });
}
