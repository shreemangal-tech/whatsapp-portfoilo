import { randomUUID } from 'node:crypto';
import { conditionalTransaction } from '@clinic/firestore';
import { operationalReplayResultSchema } from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type { FirebaseActor } from '../identity/access.service.js';
import type { FirebaseOutboundService } from '../whatsapp/outbound.service.js';
import { outboundJobSchema } from '../whatsapp/outbound-records.js';
import { nativeMessageSchema } from '../whatsapp/message-records.js';
import { assertOutboundMessageIdentity } from '../whatsapp/outbound-message-identity.js';
import { acceptedFailure } from '../whatsapp/outbound-replay.js';
import { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import { notificationJobSchema } from '../patient-portal/notification-records.js';
import {
  prepareReminderRecovery,
  type ReminderRecoveryContext,
} from './reminder-recovery-context.js';
import {
  operationDataInvalid,
  operationMissing,
  operationNotReplayable,
} from './operational-records.js';

/** Recover ordinary messages while preserving transport history and current authority. */
export class FirebaseMessageRecovery {
  constructor(readonly outbound: FirebaseOutboundService) {}
  async replay(
    actor: FirebaseActor,
    cid: string,
    rawId: string,
    raw: unknown = {},
  ) {
    if (
      !z.strictObject({}).safeParse(raw ?? {}).success ||
      !z.uuid().safeParse(rawId).success
    )
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_INPUT',
        'Operational recovery input is invalid.',
      );
    await this.outbound.access.clinic(this.outbound.db, actor, cid, [
      'WHATSAPP_MANAGE',
    ]);
    await new AuthRateLimiter(this.outbound.db, () =>
      this.outbound.now().getTime(),
    ).consume('outbound-message-retry', actor.uid);
    const row = await this.outbound.db
      .doc('whatsappOutboundJobs/' + rawId.toLowerCase())
      .get();
    const job = row.exists ? outboundJobSchema.parse(row.data()) : null;
    if (job?.clinicId !== cid) throw operationMissing();
    try {
      return job.providerMessageId
        ? await this.recoverAccepted(actor, cid, rawId)
        : await this.recoverUnsent(actor, cid, rawId);
    } catch (error) {
      if (error instanceof BackendError && error.status === 409)
        throw operationNotReplayable();
      throw error;
    }
  }
  async recoverAccepted(
    actor: FirebaseActor,
    cid: string,
    rawId: string,
    reminder?: ReminderRecoveryContext,
  ) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success)
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_INPUT',
        'Operational recovery input is invalid.',
      );
    const key = id.data.toLowerCase(),
      { db, access, now, connections } = this.outbound;
    return conditionalTransaction(db, async (tx) => {
      await access.clinic(tx, actor, cid, ['WHATSAPP_MANAGE']);
      const sourceRef = db.doc('whatsappOutboundJobs/' + key),
        sourceDoc = await tx.get(sourceRef);
      if (!sourceDoc.exists) throw operationMissing();
      const source = outboundJobSchema.parse(sourceDoc.data());
      if (source.id !== key || source.clinicId !== cid)
        throw operationMissing();
      if (source.recoveryMessageId) throw operationNotReplayable();
      if (reminder && source.origin.type !== 'APPOINTMENT_NOTIFICATION')
        throw operationDataInvalid();
      const original = await acceptedFailure(db, tx, source);
      const connection = await connections.load(tx, cid);
      if (
        connection?.id !== source.connectionId ||
        connection.phoneNumberId !== source.phoneNumberId
      )
        throw operationNotReplayable();
      const childId = randomUUID(),
        at = now().toISOString();
      const after = outboundJobSchema.parse({
        ...source,
        id: childId,
        replay: {
          sourceMessageId: source.id,
          authorityMessageId: source.replay?.authorityMessageId ?? source.id,
        },
        recoveryActor: {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        },
        connectionRevision: connection.revision,
        status: 'PENDING',
        attempts: 0,
        failureCode: null,
        reviewRequired: false,
        workPending: true,
        leaseId: null,
        leaseUntil: null,
        providerMessageId: null,
        confirmedAt: null,
        nextAttemptAt: at,
        createdAt: at,
        updatedAt: at,
      });
      let notification: (() => void) | null = null;
      if (after.origin.type === 'APPOINTMENT_NOTIFICATION') {
        const ref = db.doc(
            'appointmentNotificationJobs/' + after.origin.notificationId,
          ),
          record = notificationJobSchema.parse((await tx.get(ref)).data());
        if (
          record.id !== after.origin.notificationId ||
          record.clinicId !== cid ||
          record.messageId !== after.replay?.authorityMessageId
        )
          throw operationDataInvalid();
        const reminderUpdate = await prepareReminderRecovery(
          db,
          tx,
          record,
          reminder,
          source.id,
          childId,
          actor,
          at,
        );
        notification = () => {
          reminderUpdate();
          tx.update(ref, {
            recoveryMessageId: childId,
            status: 'QUEUED',
            workPending: true,
            lastError: null,
            nextAttemptAt: at,
            updatedAt: at,
          });
        };
      }
      await this.outbound.authorizeJob(tx, after, true);
      const message = nativeMessageSchema.parse({
        ...original,
        id: childId,
        outboundJobId: childId,
        providerMessageId: null,
        providerPayloadJson: null,
        status: 'QUEUED',
        outboundSendState: 'NOT_STARTED',
        outboundSendAttempts: 0,
        outboundSendStartedAt: null,
        failureCode: null,
        failureMessage: null,
        createdAt: at,
        updatedAt: at,
      });
      const conversationRef = db.doc(
        `clinics/${cid}/conversations/${after.conversationId}`,
      );
      await tx.get(conversationRef);
      tx.create(db.doc('whatsappOutboundJobs/' + childId), after);
      tx.create(db.doc(`clinics/${cid}/messages/${childId}`), message);
      tx.update(sourceRef, { recoveryMessageId: childId });
      notification?.();
      tx.update(conversationRef, {
        lastMessageAt: at,
        lastMessageCreatedAt: at,
        lastMessageId: childId,
        revision: randomUUID(),
        updatedAt: at,
      });
      this.outbound.event(tx, after, 'CONVERSATION_UPDATED');
      tx.create(db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
        clinicId: cid,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action: 'OPERATION_REPLAY_QUEUED',
        entityType: reminder ? 'REMINDER' : 'MESSAGE',
        entityId: reminder?.id ?? key,
        before: {
          status: 'FAILED',
          providerMessageId: source.providerMessageId,
        },
        after: {
          status: 'QUEUED',
          replayMessageId: childId,
          originalSenderUserId: original.sentByUserId,
        },
        createdAt: at,
      });
      return operationalReplayResultSchema.parse({
        id: reminder?.id ?? key,
        status: 'QUEUED',
      });
    });
  }
  async recoverUnsent(
    actor: FirebaseActor,
    cid: string,
    rawId: string,
    reminder?: ReminderRecoveryContext,
  ) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success)
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_INPUT',
        'Operational recovery input is invalid.',
      );
    const key = id.data.toLowerCase(),
      { db, access, now } = this.outbound;
    return conditionalTransaction(db, async (tx) => {
      await access.clinic(tx, actor, cid, ['WHATSAPP_MANAGE']);
      const messageRef = db.doc(`clinics/${cid}/messages/${key}`),
        jobRef = db.doc('whatsappOutboundJobs/' + key);
      const [messageDoc, jobDoc] = await tx.getAll(messageRef, jobRef);
      if (!messageDoc?.exists || !jobDoc?.exists) throw operationMissing();
      const message = nativeMessageSchema.parse(messageDoc.data()),
        job = outboundJobSchema.parse(jobDoc.data());
      if (message.clinicId !== cid || job.clinicId !== cid)
        throw operationMissing();
      assertOutboundMessageIdentity(job, message);
      if (reminder && job.origin.type !== 'APPOINTMENT_NOTIFICATION')
        throw operationDataInvalid();
      if (
        job.status !== 'FAILED' ||
        job.recoveryMessageId !== undefined ||
        job.workPending ||
        job.providerMessageId !== null ||
        job.confirmedAt !== null ||
        job.leaseId !== null ||
        job.leaseUntil !== null ||
        job.attempts >= Number.MAX_SAFE_INTEGER ||
        message.outboundSendAttempts >= Number.MAX_SAFE_INTEGER ||
        message.status !== 'FAILED' ||
        message.providerMessageId !== null ||
        !['NOT_STARTED', 'REJECTED'].includes(message.outboundSendState)
      )
        throw operationNotReplayable();
      let notification: (() => void) | null = null;
      const at = now().toISOString();
      if (job.origin.type === 'APPOINTMENT_NOTIFICATION') {
        const ref = db.doc(
            'appointmentNotificationJobs/' + job.origin.notificationId,
          ),
          record = notificationJobSchema.parse((await tx.get(ref)).data());
        if (
          record.id !== job.origin.notificationId ||
          record.clinicId !== cid ||
          record.messageId !== (job.replay?.authorityMessageId ?? job.id) ||
          (record.recoveryMessageId ?? record.messageId) !== job.id
        )
          throw operationDataInvalid();
        if (record.source.type !== 'REMINDER' && record.status === 'SENT')
          throw operationNotReplayable();
        const reminderUpdate = await prepareReminderRecovery(
          db,
          tx,
          record,
          reminder,
          job.id,
          job.id,
          actor,
          at,
        );
        notification = () => {
          reminderUpdate();
          tx.update(ref, {
            status: 'QUEUED',
            workPending: true,
            lastError: null,
            nextAttemptAt: at,
            updatedAt: at,
          });
        };
      }
      const connection = await this.outbound.connections.load(tx, cid);
      if (
        connection?.id !== job.connectionId ||
        connection.phoneNumberId !== job.phoneNumberId
      )
        throw operationNotReplayable();
      const after = outboundJobSchema.parse({
        ...job,
        authorityConnectionRevision:
          job.authorityConnectionRevision ?? job.connectionRevision,
        connectionRevision: connection.revision,
        status: 'PENDING',
        workPending: true,
        failureCode: null,
        reviewRequired: false,
        nextAttemptAt: at,
        updatedAt: at,
        recoveryActor: {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        },
      });
      await this.outbound.authorizeJob(
        tx,
        after,
        false,
        reminder !== undefined,
      );
      tx.set(jobRef, after);
      tx.update(messageRef, {
        status: 'QUEUED',
        failureCode: null,
        failureMessage: null,
        outboundSendState: 'NOT_STARTED',
        outboundSendStartedAt: null,
        updatedAt: at,
      });
      notification?.();
      this.outbound.event(tx, after, 'MESSAGE_STATUS_UPDATED');
      tx.create(db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
        clinicId: cid,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action: 'OPERATION_REPLAY_QUEUED',
        entityType: reminder ? 'REMINDER' : 'MESSAGE',
        entityId: reminder?.id ?? key,
        before: { status: 'FAILED', attempts: job.attempts },
        after: { status: 'QUEUED', originalSenderUserId: message.sentByUserId },
        createdAt: at,
      });
      return operationalReplayResultSchema.parse({
        id: reminder?.id ?? key,
        status: 'QUEUED',
      });
    });
  }
}
