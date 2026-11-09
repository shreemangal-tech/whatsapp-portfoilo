import { setup, operator } from './helpers/message-recovery-fixture.js';
import { randomUUID } from 'node:crypto';
import { conditionalTransaction } from '@clinic/firestore';
import { describe, expect, it, vi } from 'vitest';
import { MessagingProviderError } from '@clinic/whatsapp';
import {
  db,
  secondDb,
  access,
  secondAccess,
  fixture,
  vault,
} from './helpers/whatsapp-fixture.js';
import { setup as patientSetup } from './helpers/patient-appointment-fixture.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { FirebaseMessageRecovery } from '../src/operations/message-recovery.service.js';
import { nativeMessageSchema } from '../src/whatsapp/message-records.js';
import { setup as portalSetup } from './helpers/portal-verification-fixture.js';
import { FirebaseAppointmentNotifications } from '../src/patient-portal/appointment-notifications.service.js';
import {
  notificationPointerSchema,
  notificationJobSchema,
} from '../src/patient-portal/notification-records.js';

describe('known-unsent message recovery foundation', () => {
  it('retries an unsent bot response without changing its source or sender', async () => {
    const s = await patientSetup();
    const id = await conditionalTransaction(db, async (tx) => {
      const reply = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
        type: 'TEXT',
        text: 'Synthetic bot recovery',
      });
      reply.apply();
      return reply.id;
    });
    const outbound = new FirebaseOutboundService(
      db,
      access,
      s.bots.connections,
      s.bots.appId,
      true,
      s.now,
      undefined,
      s.bots,
    );
    const send = vi
      .fn<() => Promise<{ providerMessageId: string }>>()
      .mockRejectedValue(
        new MessagingProviderError(
          'PROVIDER_REQUEST_INVALID',
          'synthetic rejection',
          false,
          { sendOutcome: 'KNOWN_REJECTED', httpStatus: 400 },
        ),
      );
    const worker = new FirebaseOutboundWorker(outbound, { sendText: send });
    await worker.run(id);
    await new FirebaseMessageRecovery(outbound).recoverUnsent(
      s.c.actor,
      s.c.clinicId,
      id,
    );
    send.mockResolvedValue({
      providerMessageId: 'wamid.bot-recovered.' + randomUUID(),
    });
    await worker.run(id);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await s.col('messages').doc(id).get()).data()).toMatchObject({
      senderType: 'BOT',
      sentByUserId: null,
      status: 'SENT',
    });
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
        ?.responseMessageId,
    ).toBe(id);
  });

  it('reopens confirmation settlement without creating a second portal grant', async () => {
    const s = await portalSetup();
    const notifications = new FirebaseAppointmentNotifications(
      db,
      access,
      s.grants,
      s.catalogue,
      vault,
      s.now,
    );
    const pointer = notificationPointerSchema.parse(
      (await notifications.pointer(s.c.clinicId, s.aid).get()).data(),
    );
    await notifications.run(pointer.currentJobId);
    const job = notificationJobSchema.parse(
      (await notifications.ref(pointer.currentJobId).get()).data(),
    );
    if (!job.messageId) throw new Error('TEST_NOTIFICATION_MESSAGE_REQUIRED');
    const outbound = new FirebaseOutboundService(
      db,
      access,
      s.bots.connections,
      s.bots.appId,
      true,
      s.now,
      undefined,
      s.bots,
      s.verification,
      notifications,
    );
    const send = vi
      .fn<() => Promise<{ providerMessageId: string }>>()
      .mockRejectedValue(
        new MessagingProviderError(
          'PROVIDER_REQUEST_INVALID',
          'synthetic rejection',
          false,
          { sendOutcome: 'KNOWN_REJECTED', httpStatus: 400 },
        ),
      );
    const worker = new FirebaseOutboundWorker(outbound, { sendText: send });
    await worker.run(job.messageId);
    await notifications.settle(job.messageId);
    expect((await notifications.ref(job.id).get()).data()?.status).toBe(
      'FAILED',
    );
    const grantsBefore = (await s.col('portalGrants').get()).size;
    await new FirebaseMessageRecovery(outbound).recoverUnsent(
      s.c.actor,
      s.c.clinicId,
      job.messageId,
    );
    expect((await notifications.ref(job.id).get()).data()).toMatchObject({
      status: 'QUEUED',
      workPending: true,
    });
    send.mockResolvedValue({
      providerMessageId: 'wamid.confirmation-recovered.' + randomUUID(),
    });
    await worker.run(job.messageId);
    await notifications.settle(job.messageId);
    expect((await notifications.ref(job.id).get()).data()?.status).toBe('SENT');
    expect((await s.col('portalGrants').get()).size).toBe(grantsBefore);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('uses current operator authority while preserving sender/content and exactly one accepted send', async () => {
    const s = await setup(),
      who = await operator(s);
    await s.job.update({ 'actor.issuedAt': 1 });
    const before = nativeMessageSchema.parse((await s.message.get()).data());
    expect(
      await s.recovery.recoverUnsent(who.actor, s.c.clinicId, s.queued.id),
    ).toEqual({ id: s.queued.id, status: 'QUEUED' });
    expect((await s.job.get()).data()).toMatchObject({
      recoveryActor: { uid: who.uid, userId: who.uid },
      actor: { userId: s.c.uid },
    });
    expect((await s.message.get()).data()).toMatchObject({
      textBody: before.textBody,
      sentByUserId: s.c.uid,
      status: 'QUEUED',
    });
    s.sendText.mockResolvedValue({
      providerMessageId: 'wamid.recovered.' + randomUUID(),
    });
    await s.worker.run(s.queued.id);
    await s.worker.run(s.queued.id);
    expect(s.sendText).toHaveBeenCalledTimes(2);
    expect((await s.job.get()).data()?.status).toBe('SUCCEEDED');
    expect((await s.message.get()).data()).toMatchObject({
      status: 'SENT',
      sentByUserId: s.c.uid,
      outboundSendAttempts: 2,
    });
    const audit = await s
      .col('auditLogs')
      .where('action', '==', 'OPERATION_REPLAY_QUEUED')
      .get();
    expect(audit.size).toBe(1);
    expect(audit.docs[0]?.data()).toMatchObject({
      actorUserId: who.uid,
      entityId: s.queued.id,
      after: { originalSenderUserId: s.c.uid },
    });
  });

  it('allows only one independent-client recovery and emits one audit/live update', async () => {
    const s = await setup();
    const second = new FirebaseMessageRecovery(
      new FirebaseOutboundService(
        secondDb,
        secondAccess,
        new FirebaseWhatsAppConnectionService(
          secondDb,
          secondAccess,
          vault,
          null,
          s.now,
          '123456789',
        ),
        '123456789',
        true,
        s.now,
      ),
    );
    const outcomes = await Promise.allSettled([
      s.recovery.recoverUnsent(s.c.actor, s.c.clinicId, s.queued.id),
      second.recoverUnsent(s.c.actor, s.c.clinicId, s.queued.id),
    ]);
    expect(outcomes.filter((row) => row.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(
      outcomes
        .filter((row) => row.status === 'rejected')
        .map((row) => row.reason as unknown),
    ).toMatchObject([{ status: 409 }]);
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).size,
    ).toBe(1);
    expect((await s.job.get()).data()?.status).toBe('PENDING');
  });

  it('blocks dispatch if the recovering operator grant is revoked after queuing', async () => {
    const s = await setup(),
      who = await operator(s);
    await s.recovery.recoverUnsent(who.actor, s.c.clinicId, s.queued.id);
    await db
      .doc(`clinics/${s.c.clinicId}/members/${who.uid}`)
      .update({ overrides: [] });
    s.sendText.mockResolvedValue({ providerMessageId: 'wamid.forbidden' });
    await s.worker.run(s.queued.id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect((await s.job.get()).data()?.status).toBe('FAILED');
  });

  it('retains HUMAN/window/recipient policy and rejects stale context', async () => {
    const s = await setup();
    await s.controls.changeMode(
      s.c.actor,
      s.c.clinicId,
      s.source.conversationId,
      'BOT',
      {},
    );
    await expect(
      s.recovery.recoverUnsent(s.c.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).empty,
    ).toBe(true);
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it('never resets uncertainty or provider acceptance into an unsent retry', async () => {
    const s = await setup(true);
    await expect(
      s.recovery.recoverUnsent(s.c.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 409 });
    expect((await s.job.get()).data()?.status).toBe('UNCERTAIN');
    const accepted = await setup();
    await accepted.job.update({
      providerMessageId: 'wamid.accepted',
      confirmedAt: accepted.now().toISOString(),
    });
    await expect(
      accepted.recovery.recoverUnsent(
        accepted.c.actor,
        accepted.c.clinicId,
        accepted.queued.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (
        await accepted
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).empty,
    ).toBe(true);
  });

  it('rejects foreign resources and corrupt descriptors without queue/audit changes', async () => {
    const s = await setup(),
      foreign = await fixture();
    await expect(
      s.recovery.recoverUnsent(foreign.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.recovery.recoverUnsent(foreign.actor, foreign.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 404 });
    await s.message.update({ peerE164: '+14155550999' });
    await expect(
      s.recovery.recoverUnsent(s.c.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 503, code: 'OUTBOUND_DATA_INVALID' });
    expect((await s.job.get()).data()?.status).toBe('FAILED');
  });

  it('refuses an unsent retry whose transport counters cannot be incremented safely', async () => {
    const s = await setup();
    await s.job.update({ attempts: Number.MAX_SAFE_INTEGER });
    await expect(
      s.recovery.recoverUnsent(s.c.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 409 });
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).empty,
    ).toBe(true);
  });
});
