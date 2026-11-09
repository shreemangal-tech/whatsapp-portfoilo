import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { reminderSchedule } from '@clinic/contracts';
import type { NativeAppointment } from '../appointments/appointment-records.js';
import { nativeClinicProfileSchema } from './clinic-settings.service.js';
import { reminderPolicyKey } from './reminder-policy.service.js';
import { portalError } from '../patient-portal/portal-records.js';
import { recoveryActorSchema } from '../whatsapp/outbound-records.js';

export const reminderDeliverySchema = z.object({
  recoveryActor: recoveryActorSchema.optional(),
  id: z.uuid(),
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  reminderType: z.enum(['24_HOUR', '2_HOUR']),
  scheduledFor: z.iso.datetime(),
  status: z.enum(['SCHEDULED', 'CANCELLED', 'FAILED', 'SENT']),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
  messageId: z.uuid().nullable(),
  providerMessageId: z.string().nullable(),
  notificationId: z.uuid().nullable().optional(),
  updatedAt: z.iso.datetime(),
});
export const reminderRef = (db: Firestore, cid: string, key: string) =>
  db.doc(
    `clinics/${z.uuid().parse(cid)}/reminders/${z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(key)}`,
  );

/** Validates the original schedule against current policy, without moving due dates. */
export async function currentReminder(
  db: Firestore,
  tx: ConditionalTransaction,
  appointment: NativeAppointment,
  key: string,
  now: Date,
  settlement = false,
) {
  const row = reminderDeliverySchema.parse(
    (await tx.get(reminderRef(db, appointment.clinicId, key))).data(),
  );
  const clinic = nativeClinicProfileSchema.parse(
    (await tx.get(db.doc('clinics/' + appointment.clinicId))).data(),
  );
  let anchor = Date.parse(appointment.startAt);
  if (appointment.bookingMode === 'TOKEN_QUEUE') {
    const session = z
      .object({
        id: z.uuid(),
        clinicId: z.uuid(),
        startsAt: z.iso.datetime(),
        status: z.string(),
      })
      .parse(
        (
          await tx.get(
            db.doc(
              `clinics/${appointment.clinicId}/tokenQueueSessions/${z.uuid().parse(appointment.tokenQueueSessionId)}`,
            ),
          )
        ).data(),
      );
    if (
      session.id !== appointment.tokenQueueSessionId ||
      session.clinicId !== appointment.clinicId ||
      session.status === 'CLOSED'
    )
      throw portalError('REMINDER_APPOINTMENT_UNAVAILABLE', 409);
    anchor = Date.parse(session.startsAt);
  }
  // Evaluate scheduling eligibility before the scheduled instant, then compare the
  // exact original timestamp. Reconciliation must not erase an already-due send.
  const desired = reminderSchedule({
    ...clinic,
    status: appointment.status,
    allowed: clinic.status === 'ACTIVE',
    anchorMillis: anchor,
    nowMillis: Date.parse(row.scheduledFor) - 1,
  });
  if (
    row.clinicId !== appointment.clinicId ||
    row.appointmentId !== appointment.id ||
    clinic.id !== appointment.clinicId ||
    (row.status !== 'SCHEDULED' && !(settlement && row.status === 'FAILED')) ||
    row.scheduledFor > now.toISOString() ||
    anchor <= now.getTime() ||
    key !==
      reminderPolicyKey(
        row.appointmentId,
        row.reminderType,
        row.scheduledFor,
      ) ||
    !desired.some(
      (item) =>
        item.reminderType === row.reminderType &&
        item.scheduledFor === row.scheduledFor,
    )
  )
    throw portalError('REMINDER_APPOINTMENT_UNAVAILABLE', 409);
  return row;
}
