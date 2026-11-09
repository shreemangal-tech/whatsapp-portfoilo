import { createHash, randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { entitlementDenial, reminderSchedule } from '@clinic/contracts';
import { z } from 'zod';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { nativeClinicProfileSchema } from './clinic-settings.service.js';

// Appointment lifecycle writers must maintain these fields and touch the clinic gate.
const appointmentPolicySchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  status: z.enum(['HELD', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']),
  startAt: z.iso.datetime(),
  bookingMode: z.enum(['TIME_SLOT', 'TOKEN_QUEUE']),
  tokenQueueSessionId: z.uuid().nullable(),
});
const jobSchema = z.object({
  clinicId: z.uuid(),
  revision: z.uuid(),
  status: z.enum(['PENDING', 'DONE', 'FAILED']),
  cursor: z.uuid().nullable(),
  processedCount: z.number().int().nonnegative(),
});
const reminderSchema = z.object({
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  reminderType: z.enum(['24_HOUR', '2_HOUR']),
  scheduledFor: z.iso.datetime(),
  status: z.enum(['SCHEDULED', 'CANCELLED', 'FAILED', 'SENT']),
});
export const reminderPolicyKey = (
  appointmentId: string,
  type: string,
  scheduledFor: string,
) =>
  createHash('sha256')
    .update(JSON.stringify([appointmentId, type, scheduledFor]))
    .digest('hex');

export class FirebaseReminderPolicyService {
  constructor(
    private readonly db: Firestore,
    private readonly entitlements: FirebaseEntitlementService,
    private readonly now = () => Date.now(),
  ) {}

  /** No provider effects. Read live policy and deterministically reconcile durable records. */
  async sync(
    tx: ConditionalTransaction,
    clinicId: string,
    appointmentId: string,
  ): Promise<boolean> {
    const plan = await this.prepare(tx, clinicId, appointmentId);
    plan.apply();
    return plan.complete;
  }

  /** Read dependencies before lifecycle writes; apply in that SAME commit.
   * Pending state is server-owned domain state, never transport input.
   */
  async prepare(
    tx: ConditionalTransaction,
    clinicId: string,
    appointmentId: string,
    pending?: z.infer<typeof appointmentPolicySchema>,
  ) {
    z.uuid().parse(clinicId);
    z.uuid().parse(appointmentId);
    const clinicRef = this.db.doc(`clinics/${clinicId}`);
    const [clinicDoc, appointmentDoc] = await tx.getAll(
      clinicRef,
      this.db.doc(`${clinicRef.path}/appointments/${appointmentId}`),
    );
    const clinic = nativeClinicProfileSchema.parse(clinicDoc?.data());
    const appointment = appointmentPolicySchema.parse(
      pending ?? appointmentDoc?.data(),
    );
    if (
      clinic.id !== clinicId ||
      appointment.id !== appointmentId ||
      appointment.clinicId !== clinicId
    )
      throw new Error('REMINDER_TENANT_MISMATCH');
    const allowed =
      clinic.status === 'ACTIVE' &&
      clinicDoc?.data()?.deletedAt === null &&
      entitlementDenial(
        await this.entitlements.get(tx, clinicId),
        ['whatsapp', 'reminders'],
        this.now(),
      ) === null;
    let anchor = Date.parse(appointment.startAt);
    if (
      appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.status === 'CONFIRMED'
    ) {
      if (appointment.tokenQueueSessionId === null)
        throw new Error('TOKEN_SESSION_REQUIRED');
      const session = z
        .object({
          id: z.uuid(),
          clinicId: z.uuid(),
          startsAt: z.iso.datetime(),
        })
        .parse(
          (
            await tx.get(
              this.db.doc(
                `${clinicRef.path}/tokenQueueSessions/${appointment.tokenQueueSessionId}`,
              ),
            )
          ).data(),
        );
      if (
        session.id !== appointment.tokenQueueSessionId ||
        session.clinicId !== clinicId
      )
        throw new Error('REMINDER_TENANT_MISMATCH');
      anchor = Date.parse(session.startsAt);
    }
    const collection = this.db.collection(`${clinicRef.path}/reminders`);
    const scheduled = (
      await tx.query(
        collection
          .where('appointmentId', '==', appointmentId)
          .where('status', '==', 'SCHEDULED')
          .limit(50),
        clinicRef,
      )
    ).docs;
    // An old/inconsistent backlog is cancelled in bounded chunks before creating new work.
    const desired =
      scheduled.length === 50
        ? []
        : reminderSchedule({
            ...clinic,
            status: appointment.status,
            allowed,
            anchorMillis: anchor,
            nowMillis: this.now(),
          }).map((row) => ({
            ...row,
            key: reminderPolicyKey(
              appointmentId,
              row.reminderType,
              row.scheduledFor,
            ),
          }));
    const desiredDocs = desired.length
      ? await tx.getAll(...desired.map((row) => collection.doc(row.key)))
      : [];
    const at = new Date(this.now()).toISOString();
    // Validate every reference before writing anything, including corrupted desired keys.
    for (const doc of [...scheduled, ...desiredDocs])
      if (doc.exists) {
        const row = reminderSchema.parse(doc.data());
        if (row.clinicId !== clinicId || row.appointmentId !== appointmentId)
          throw new Error('REMINDER_TENANT_MISMATCH');
      }
    const apply = () => {
      for (const doc of scheduled)
        if (!desired.some((row) => row.key === doc.id))
          tx.update(doc.ref, {
            status: 'CANCELLED',
            updatedAt: at,
            lastError: 'REMINDER_POLICY_CHANGED',
          });
      for (const [index, row] of desired.entries()) {
        const doc = desiredDocs[index];
        if (!doc) throw new Error('REMINDER_REFERENCE_MISSING');
        if (
          doc.exists &&
          (doc.data()?.status === 'SENT' || doc.data()?.status === 'SCHEDULED')
        )
          continue;
        const data = {
          id: randomUUID(),
          clinicId,
          appointmentId,
          reminderType: row.reminderType,
          scheduledFor: row.scheduledFor,
          status: 'SCHEDULED',
          attempts: 0,
          lastError: null,
          messageId: null,
          notificationId: null,
          providerMessageId: null,
          updatedAt: at,
        };
        if (doc.exists) tx.update(doc.ref, data);
        else tx.create(doc.ref, { ...data, createdAt: at });
      }
      tx.update(clinicRef, { _reminderPolicyFence: randomUUID() });
    };
    return { apply, complete: scheduled.length < 50 };
  }
}

export class ReminderPolicyReconciliationService {
  constructor(
    private readonly db: Firestore,
    private readonly policy: FirebaseReminderPolicyService,
  ) {}

  async run(clinicId: string) {
    z.uuid().parse(clinicId);
    // Bounded invocation; each cursor advance is atomic with one appointment's policy.
    for (let index = 0; index < 10; index++) {
      const more = await conditionalTransaction(this.db, async (tx) => {
        const ref = this.db.doc(`reminderPolicyJobs/${clinicId}`);
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) return false;
        const job = jobSchema.parse(snapshot.data());
        if (job.clinicId !== clinicId)
          throw new Error('REMINDER_JOB_TENANT_MISMATCH');
        if (job.status !== 'PENDING') return false;
        const clinicRef = this.db.doc(`clinics/${clinicId}`);
        await tx.get(clinicRef);
        let query = this.db
          .collection(`${clinicRef.path}/appointments`)
          .orderBy(FieldPath.documentId())
          .limit(1);
        if (job.cursor !== null) query = query.startAfter(job.cursor);
        const next = (await tx.query(query, clinicRef)).docs[0];
        if (!next) {
          tx.update(clinicRef, { _reminderPolicyFence: randomUUID() });
          tx.update(ref, {
            status: 'DONE',
            updatedAt: new Date().toISOString(),
          });
          return false;
        }
        const advance = await this.policy.sync(tx, clinicId, next.id);
        tx.update(ref, {
          cursor: advance ? next.id : job.cursor,
          processedCount: job.processedCount + (advance ? 1 : 0),
          updatedAt: new Date().toISOString(),
        });
        return advance;
      });
      if (!more) return;
    }
  }
  async drain() {
    const failures: unknown[] = [];
    for (const doc of (
      await this.db
        .collection('reminderPolicyJobs')
        .where('status', '==', 'PENDING')
        .limit(25)
        .get()
    ).docs) {
      try {
        await this.run(doc.id);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length)
      throw new AggregateError(failures, 'REMINDER_POLICY_RECOVERY_FAILED');
  }
}
