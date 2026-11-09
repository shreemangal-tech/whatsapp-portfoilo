import { randomUUID } from 'node:crypto';
import { conditionalTransaction } from '@clinic/firestore';
import { operationalReplayResultSchema } from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type { FirebaseActor } from '../identity/access.service.js';
import { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import {
  currentReminder,
  reminderDeliverySchema,
} from '../clinic/reminder-delivery.js';
import { reminderPolicyKey } from '../clinic/reminder-policy.service.js';
import {
  notificationJobSchema,
  notificationPointerSchema,
  stageNotificationIntent,
} from '../patient-portal/notification-records.js';
import { outboundJobSchema } from '../whatsapp/outbound-records.js';
import type { FirebaseMessageRecovery } from './message-recovery.service.js';
import {
  operationDataInvalid,
  operationMissing,
  operationNotReplayable,
} from './operational-records.js';

export class FirebaseReminderRecovery {
  constructor(readonly messages: FirebaseMessageRecovery) {}
  async replay(
    actor: FirebaseActor,
    cid: string,
    rawId: string,
    raw: unknown = {},
  ) {
    if (
      !z.uuid().safeParse(rawId).success ||
      !z.strictObject({}).safeParse(raw ?? {}).success
    )
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_INPUT',
        'Operational recovery input is invalid.',
      );
    const id = rawId.toLowerCase(),
      { db, access, now, notifications } = this.messages.outbound;
    await access.clinic(db, actor, cid, ['WHATSAPP_MANAGE']);
    await new AuthRateLimiter(db, () => now().getTime()).consume(
      'reminder-retry',
      actor.uid,
    );
    const found = await db
      .collection(`clinics/${cid}/reminders`)
      .where('id', '==', id)
      .limit(2)
      .get();
    const doc = found.docs[0];
    if (!doc) throw operationMissing();
    if (found.size !== 1 || !notifications?.grants)
      throw operationDataInvalid();
    const parsedRow = reminderDeliverySchema.safeParse(doc.data());
    if (!parsedRow.success) throw operationDataInvalid();
    const row = parsedRow.data,
      key = doc.id;
    if (
      row.clinicId !== cid ||
      row.id !== id ||
      reminderPolicyKey(
        row.appointmentId,
        row.reminderType,
        row.scheduledFor,
      ) !== key
    )
      throw operationDataInvalid();
    try {
      if (row.messageId) {
        // Bring the current signed provider fact into reminder visibility first.
        await notifications.settle(row.messageId);
        const source = outboundJobSchema.parse(
          (await db.doc('whatsappOutboundJobs/' + row.messageId).get()).data(),
        );
        if (source.id !== row.messageId || source.clinicId !== cid)
          throw operationDataInvalid();
        return source.providerMessageId
          ? await this.messages.recoverAccepted(actor, cid, source.id, {
              id,
              key,
            })
          : await this.messages.recoverUnsent(actor, cid, source.id, {
              id,
              key,
            });
      }
      return await conditionalTransaction(db, async (tx) => {
        await access.clinic(tx, actor, cid, ['WHATSAPP_MANAGE']);
        const current = reminderDeliverySchema.parse(
          (await tx.get(doc.ref)).data(),
        );
        if (
          current.id !== id ||
          current.clinicId !== cid ||
          reminderPolicyKey(
            current.appointmentId,
            current.reminderType,
            current.scheduledFor,
          ) !== key
        )
          throw operationDataInvalid();
        if (
          current.status !== 'FAILED' ||
          current.messageId !== null ||
          current.providerMessageId !== null ||
          current.attempts >= Number.MAX_SAFE_INTEGER
        )
          throw operationNotReplayable();
        const grants = notifications.grants;
        if (!grants) throw operationDataInvalid();
        const data = await grants.appointmentWithin(
          tx,
          cid,
          current.appointmentId,
        );
        await currentReminder(db, tx, data.appointment, key, now(), true);
        await grants.entitlements.assertFeatures(tx, cid, [
          'whatsapp',
          'reminders',
        ]);
        const recovering = {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        };
        let stage: () => void;
        if (current.notificationId) {
          const ref = notifications.ref(current.notificationId);
          const job = notificationJobSchema.parse((await tx.get(ref)).data());
          if (
            job.id !== current.id ||
            job.clinicId !== cid ||
            job.appointmentId !== current.appointmentId ||
            job.source.type !== 'REMINDER' ||
            job.source.reminderKey !== key
          )
            throw operationDataInvalid();
          if (
            job.messageId !== null ||
            job.workPending ||
            job.status !== 'FAILED'
          )
            throw operationNotReplayable();
          await notifications.current(tx, job, true);
          stage = () => {
            tx.update(ref, {
              status: 'PENDING',
              workPending: true,
              attempts: 0,
              lastError: null,
              nextAttemptAt: now().toISOString(),
              updatedAt: now().toISOString(),
              recoveryActor: recovering,
            });
          };
        } else {
          const pointerDoc = await tx.get(
            notifications.pointer(cid, current.appointmentId),
          );
          if (pointerDoc.exists) {
            const pointer = notificationPointerSchema.parse(pointerDoc.data());
            const previous = notificationJobSchema.parse(
              (await tx.get(notifications.ref(pointer.currentJobId))).data(),
            );
            if (
              pointer.clinicId !== cid ||
              pointer.appointmentId !== current.appointmentId ||
              pointer.patientId !== data.appointment.patientId ||
              previous.id !== pointer.currentJobId ||
              previous.clinicId !== cid ||
              previous.appointmentId !== current.appointmentId
            )
              throw operationDataInvalid();
            const effective = previous.recoveryMessageId ?? previous.messageId;
            const transport = effective
              ? outboundJobSchema.parse(
                  (
                    await tx.get(db.doc('whatsappOutboundJobs/' + effective))
                  ).data(),
                )
              : undefined;
            if (
              transport &&
              (transport.id !== effective ||
                transport.clinicId !== cid ||
                transport.origin.type !== 'APPOINTMENT_NOTIFICATION' ||
                transport.origin.notificationId !== previous.id)
            )
              throw operationDataInvalid();
            if (
              previous.workPending ||
              (transport &&
                ['PENDING', 'DISPATCHING', 'CONFIRMED', 'UNCERTAIN'].includes(
                  transport.status,
                ))
            )
              throw operationNotReplayable();
          }
          stage = () => {
            stageNotificationIntent(
              tx,
              db,
              data.appointment,
              id,
              { type: 'REMINDER', reminderKey: key },
              now().toISOString(),
              recovering,
            );
          };
        }
        stage();
        tx.update(doc.ref, {
          status: 'SCHEDULED',
          notificationId: id,
          attempts: current.attempts + 1,
          lastError: null,
          recoveryActor: recovering,
          updatedAt: now().toISOString(),
        });
        tx.update(db.doc('clinics/' + cid), {
          _reminderPolicyFence: randomUUID(),
        });
        tx.create(db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
          clinicId: cid,
          actorType: 'USER',
          actorUserId: actor.user.id,
          action: 'OPERATION_REPLAY_QUEUED',
          entityType: 'REMINDER',
          entityId: id,
          before: { status: 'FAILED' },
          after: { status: 'QUEUED' },
          createdAt: now().toISOString(),
        });
        return operationalReplayResultSchema.parse({ id, status: 'QUEUED' });
      });
    } catch (error) {
      if (error instanceof z.ZodError) throw operationDataInvalid();
      if (error instanceof BackendError && error.status === 409)
        throw operationNotReplayable();
      throw error;
    }
  }
}
