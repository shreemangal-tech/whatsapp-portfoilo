import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { portalError } from '../patient-portal/portal-records.js';
import type { FirebaseAppointmentNotifications } from '../patient-portal/appointment-notifications.service.js';
import {
  notificationJobSchema,
  notificationPointerSchema,
  notificationSnapshot,
  stageNotificationIntent,
} from '../patient-portal/notification-records.js';
import {
  currentReminder,
  reminderDeliverySchema,
  reminderRef,
} from './reminder-delivery.js';

/** Scheduler adapter only. All sending and signed settlement use the existing outbox. */
export class FirebaseReminderDispatch {
  constructor(
    readonly db: Firestore,
    readonly notifications: FirebaseAppointmentNotifications,
    readonly now = () => new Date(),
  ) {}

  async run(cid: string, key: string) {
    const ref = reminderRef(this.db, cid, key);
    const id = await conditionalTransaction(this.db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return;
      const row = reminderDeliverySchema.parse(doc.data());
      if (row.clinicId !== cid) throw new Error('REMINDER_TENANT_MISMATCH');
      if (
        row.status !== 'SCHEDULED' ||
        row.scheduledFor > this.now().toISOString()
      )
        return;
      if (row.notificationId) {
        if (row.notificationId !== row.id)
          throw portalError('REMINDER_NOTIFICATION_CONFLICT', 503);
        return row.notificationId;
      }
      const at = this.now().toISOString();
      try {
        const grants = this.notifications.grants;
        if (!grants) throw portalError('PORTAL_NOT_CONFIGURED', 503);
        const data = await grants.appointmentWithin(tx, cid, row.appointmentId);
        await currentReminder(this.db, tx, data.appointment, key, this.now());
        await grants.entitlements.assertFeatures(tx, cid, [
          'whatsapp',
          'reminders',
        ]);
        const pointerDoc = await tx.get(
          this.notifications.pointer(cid, row.appointmentId),
        );
        if (pointerDoc.exists) {
          const pointer = notificationPointerSchema.parse(pointerDoc.data());
          if (
            pointer.clinicId !== cid ||
            pointer.appointmentId !== row.appointmentId ||
            pointer.patientId !== data.appointment.patientId
          )
            throw portalError('APPOINTMENT_NOTIFICATION_INCONSISTENT', 503);
          const previous = notificationJobSchema.parse(
            (await tx.get(this.notifications.ref(pointer.currentJobId))).data(),
          );
          if (
            previous.id !== pointer.currentJobId ||
            previous.clinicId !== cid ||
            previous.appointmentId !== row.appointmentId
          )
            throw portalError('APPOINTMENT_NOTIFICATION_INCONSISTENT', 503);
          const effectiveMessageId =
            previous.recoveryMessageId ?? previous.messageId;
          const outbound = effectiveMessageId
            ? await tx.get(
                this.db.doc('whatsappOutboundJobs/' + effectiveMessageId),
              )
            : null;
          if (
            previous.snapshot === notificationSnapshot(data.appointment) &&
            (previous.workPending || outbound?.data()?.status === 'UNCERTAIN')
          ) {
            const code =
              outbound?.data()?.status === 'UNCERTAIN'
                ? 'REMINDER_PRIOR_DELIVERY_UNCERTAIN'
                : 'REMINDER_PRIOR_NOTIFICATION_PENDING';
            if (row.lastError !== code)
              tx.update(ref, { lastError: code, updatedAt: at });
            return;
          }
        }
        // The existing reminder UUID identifies its only automatic notification.
        const existing = await tx.get(this.notifications.ref(row.id));
        if (existing.exists)
          throw portalError('REMINDER_NOTIFICATION_CONFLICT', 503);
        stageNotificationIntent(
          tx,
          this.db,
          data.appointment,
          row.id,
          { type: 'REMINDER', reminderKey: key },
          at,
          row.recoveryActor,
        );
        tx.update(ref, {
          notificationId: row.id,
          attempts: row.attempts + 1,
          lastError: null,
          updatedAt: at,
        });
        return row.id;
      } catch (error) {
        if (!(error instanceof BackendError) && !(error instanceof z.ZodError))
          throw error;
        tx.update(this.db.doc('clinics/' + cid), {
          _reminderPolicyFence: randomUUID(),
        });
        tx.update(ref, {
          status:
            error instanceof BackendError &&
            error.status === 503 &&
            row.attempts < 9
              ? 'SCHEDULED'
              : 'FAILED',
          lastError:
            error instanceof BackendError
              ? error.code
              : 'REMINDER_DATA_INVALID',
          attempts: row.attempts + 1,
          updatedAt: at,
        });
        return;
      }
    });
    if (id) await this.notifications.run(id);
  }

  async drain() {
    // Continue across blocked/uncertain rows so one clinic cannot starve others.
    const cursorRef = this.db.doc('reminderDispatchState/sweep');
    const cursorDoc = await cursorRef.get();
    const cursor = cursorDoc.exists
      ? z
          .object({
            scheduledFor: z.iso.datetime(),
            path: z
              .string()
              .regex(/^clinics\/[a-f0-9-]{36}\/reminders\/[a-f0-9]{64}$/),
          })
          .parse(cursorDoc.data())
      : null;
    let query = this.db
      .collectionGroup('reminders')
      .where('status', '==', 'SCHEDULED')
      .where('scheduledFor', '<=', this.now().toISOString())
      .orderBy('scheduledFor')
      .orderBy(FieldPath.documentId())
      .limit(100);
    if (cursor)
      query = query.startAfter(cursor.scheduledFor, this.db.doc(cursor.path));
    const due = await query.get();
    const failures: unknown[] = [];
    for (const doc of due.docs) {
      const cid = doc.ref.parent.parent?.id;
      if (!cid || doc.ref.parent.parent.parent.id !== 'clinics')
        throw new Error('REMINDER_PATH_INVALID');
      try {
        await this.run(cid, doc.id);
      } catch (error) {
        failures.push(error);
      }
    }
    const last = due.docs.at(-1);
    if (last)
      await cursorRef.set({
        scheduledFor: reminderDeliverySchema.parse(last.data()).scheduledFor,
        path: last.ref.path,
      });
    else await cursorRef.delete();
    if (failures.length)
      throw new AggregateError(failures, 'REMINDER_DISPATCH_FAILED');
  }
}
