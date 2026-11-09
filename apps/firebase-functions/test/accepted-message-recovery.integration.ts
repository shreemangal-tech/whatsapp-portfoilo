import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  setup,
  operator,
  reportDelivery,
} from './helpers/message-recovery-fixture.js';
import { setup as portalSetup } from './helpers/portal-verification-fixture.js';
import { setup as patientSetup } from './helpers/patient-appointment-fixture.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  fixture,
  vault,
  edit,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { outboundJobSchema } from '../src/whatsapp/outbound-records.js';
import { nativeMessageSchema } from '../src/whatsapp/message-records.js';
import { deliveryRouteKey } from '../src/whatsapp/delivery-identity.js';
import { FirebaseMessageRecovery } from '../src/operations/message-recovery.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseAppointmentNotifications } from '../src/patient-portal/appointment-notifications.service.js';
import {
  notificationJobSchema,
  notificationPointerSchema,
} from '../src/patient-portal/notification-records.js';
import { FirebaseOperationsService } from '../src/operations/operations.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';
import { operationalReplayResultSchema } from '@clinic/contracts';

const job = async (id: string) =>
  outboundJobSchema.parse(
    (await db.doc('whatsappOutboundJobs/' + id).get()).data(),
  );
const message = async (cid: string, id: string) =>
  nativeMessageSchema.parse(
    (await db.doc(`clinics/${cid}/messages/${id}`).get()).data(),
  );
async function child(id: string) {
  const value = (await job(id)).recoveryMessageId;
  if (!value) throw new Error('TEST_RECOVERY_CHILD_REQUIRED');
  return value;
}
async function failed() {
  const s = await setup(false, true);
  await reportDelivery(s, s.queued.id, 'failed');
  expect((await message(s.c.clinicId, s.queued.id)).status).toBe('FAILED');
  return s;
}

describe('accepted-message recovery with isolated transport history', () => {
  it('keeps bot receipt authority when replaying through a repaired connection', async () => {
    const s = await patientSetup();
    const original = await conditionalTransaction(db, async (tx) => {
      const reply = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
        type: 'TEXT',
        text: 'Synthetic accepted bot retry',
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
      .mockResolvedValue({
        providerMessageId: 'wamid.bot-original.' + randomUUID(),
      });
    const worker = new FirebaseOutboundWorker(outbound, { sendText: send });
    await worker.run(original);
    await reportDelivery(s, original, 'failed');
    await edit(s.c, {});
    await new FirebaseMessageRecovery(outbound).replay(
      s.c.actor,
      s.c.clinicId,
      original,
    );
    const id = await child(original);
    send.mockResolvedValue({
      providerMessageId: 'wamid.bot-replay.' + randomUUID(),
    });
    await worker.run(id);
    expect((await job(id)).status).toBe('SUCCEEDED');
    expect((await message(s.c.clinicId, id)).senderType).toBe('BOT');
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
        ?.responseMessageId,
    ).toBe(original);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('reuses an unexpired portal verification challenge and code', async () => {
    const s = await portalSetup();
    const requested = await s.requestCode();
    const challenge = await s.challenge(requested.challengeId);
    await s.worker.run(challenge.messageId);
    const code = s.send.mock.lastCall?.[0].code;
    await reportDelivery(s, challenge.messageId, 'failed');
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
    );
    await new FirebaseMessageRecovery(outbound).replay(
      s.c.actor,
      s.c.clinicId,
      challenge.messageId,
    );
    const id = await child(challenge.messageId);
    s.send.mockResolvedValue({
      providerMessageId: 'wamid.otp-replay.' + randomUUID(),
    });
    await s.worker.run(id);
    expect((await job(id)).status).toBe('SUCCEEDED');
    expect(s.send.mock.lastCall?.[0].code).toBe(code);
    expect((await s.challenge(challenge.id)).messageId).toBe(
      challenge.messageId,
    );
  });

  it('preserves accepted history, sends a fresh correlation and isolates a late original read', async () => {
    const s = await failed(),
      original = await message(s.c.clinicId, s.queued.id);
    expect(
      await s.recovery.replay(s.c.actor, s.c.clinicId, original.id),
    ).toEqual({ id: original.id, status: 'QUEUED' });
    const id = await child(original.id);
    expect(id).not.toBe(original.id);
    expect(await message(s.c.clinicId, original.id)).toEqual(original);
    s.sendText.mockResolvedValue({
      providerMessageId: 'wamid.new-attempt.' + randomUUID(),
    });
    await s.worker.run(id);
    await s.worker.run(id);
    expect(s.sendText).toHaveBeenCalledTimes(2);
    expect(s.sendText.mock.lastCall?.[0].clientCorrelationId).toBe(id);
    expect((await message(s.c.clinicId, id)).status).toBe('SENT');
    await reportDelivery(s, original.id, 'read');
    expect((await message(s.c.clinicId, original.id)).status).toBe('READ');
    expect((await message(s.c.clinicId, id)).status).toBe('SENT');
    expect((await job(original.id)).providerMessageId).toBe(
      original.providerMessageId,
    );
    const route = await db
      .doc(
        'whatsappDeliveryRoutes/' +
          deliveryRouteKey(
            original.providerAppId,
            original.phoneNumberId,
            original.providerMessageId ?? '',
          ),
      )
      .get();
    expect(route.data()?.messageId).toBe(original.id);
  });

  it('blocks the fresh send when the predecessor is delivered before dispatch', async () => {
    const s = await failed();
    await s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id);
    const id = await child(s.queued.id);
    await reportDelivery(s, s.queued.id, 'delivered');
    await s.worker.run(id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect((await job(id)).status).toBe('FAILED');
    expect((await job(id)).failureCode).toBe('OUTBOUND_REPLAY_NOT_AVAILABLE');
  });

  it('allows one concurrent child and removes superseded failures from the directory', async () => {
    const s = await failed();
    const other = new FirebaseMessageRecovery(
      new FirebaseOutboundService(
        secondDb,
        secondAccess,
        new FirebaseWhatsAppConnectionService(
          secondDb,
          secondAccess,
          vault,
          null,
          s.now,
          s.service.appId,
        ),
        s.service.appId,
        true,
        s.now,
      ),
    );
    const outcomes = await Promise.allSettled([
      s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id),
      other.replay(s.c.actor, s.c.clinicId, s.queued.id),
    ]);
    expect(outcomes.filter((row) => row.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(
      outcomes
        .filter((row) => row.status === 'rejected')
        .map((row) => row.reason as unknown),
    ).toMatchObject([{ status: 409 }]);
    const current = await child(s.queued.id);
    const directory = await new FirebaseOperationsService(
      db,
      access,
      s.processor,
    ).failures(s.c.actor, s.c.clinicId, {});
    expect(directory.messages.map((row) => row.id)).not.toContain(s.queued.id);
    expect((await job(current)).status).toBe('PENDING');
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).size,
    ).toBe(1);
  });

  it('requires actual processed failure evidence and current operator authority', async () => {
    const s = await setup(false, true),
      foreign = await fixture();
    await s.message.update({ status: 'FAILED' });
    await expect(
      s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      s.recovery.replay(foreign.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.recovery.replay(foreign.actor, foreign.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 404 });
    expect((await job(s.queued.id)).recoveryMessageId).toBeUndefined();
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it('checks the recovering operator again before dispatch and preserves sender identity', async () => {
    const s = await failed(),
      who = await operator(s);
    await s.recovery.replay(who.actor, s.c.clinicId, s.queued.id);
    const id = await child(s.queued.id);
    expect((await message(s.c.clinicId, id)).sentByUserId).toBe(s.c.uid);
    await db
      .doc(`clinics/${s.c.clinicId}/members/${who.uid}`)
      .update({ overrides: [] });
    await s.worker.run(id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect((await job(id)).status).toBe('FAILED');
  });

  it('rejects modified child content instead of sending a forged replay', async () => {
    const s = await failed();
    await s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id);
    const id = await child(s.queued.id);
    await s.col('messages').doc(id).update({ textBody: 'Altered content' });
    await s.worker.run(id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect((await job(id)).failureCode).toBe('OUTBOUND_REPLAY_INVALID');
  });

  it('recaptures the repaired revision of the same connection and retains the old route revision', async () => {
    const s = await failed(),
      original = await job(s.queued.id);
    await edit(s.c, {});
    await s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id);
    const id = await child(s.queued.id);
    expect((await job(id)).connectionRevision).not.toBe(
      original.connectionRevision,
    );
    s.sendText.mockResolvedValue({
      providerMessageId: 'wamid.repaired.' + randomUUID(),
    });
    await s.worker.run(id);
    expect((await job(id)).status).toBe('SUCCEEDED');
    expect((await job(s.queued.id)).connectionRevision).toBe(
      original.connectionRevision,
    );
  });

  it('recovers a failed child through a new leaf while keeping the same original authority', async () => {
    const s = await failed();
    await s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id);
    const first = await child(s.queued.id);
    s.sendText.mockResolvedValue({
      providerMessageId: 'wamid.first-child.' + randomUUID(),
    });
    await s.worker.run(first);
    await reportDelivery(s, first, 'failed');
    await s.recovery.replay(s.c.actor, s.c.clinicId, first);
    const next = await child(first);
    expect((await job(next)).replay).toEqual({
      sourceMessageId: first,
      authorityMessageId: s.queued.id,
    });
    s.sendText.mockResolvedValue({
      providerMessageId: 'wamid.second-child.' + randomUUID(),
    });
    await s.worker.run(next);
    expect((await job(next)).status).toBe('SUCCEEDED');
    await expect(
      s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('supports legacy proof metadata and retained minimal facts without raw payloads', async () => {
    const legacy = await failed();
    const oldFacts = await db
      .collection('whatsappDeliveryEvents')
      .where('messageId', '==', legacy.queued.id)
      .where('status', '==', 'FAILED')
      .get();
    const old = oldFacts.docs[0];
    if (!old) throw new Error('TEST_FAILURE_PROOF_REQUIRED');
    await old.ref.update({ providerStatus: FieldValue.delete() });
    await legacy.recovery.replay(
      legacy.c.actor,
      legacy.c.clinicId,
      legacy.queued.id,
    );
    const retained = await failed();
    const facts = await db
      .collection('whatsappDeliveryEvents')
      .where('messageId', '==', retained.queued.id)
      .where('status', '==', 'FAILED')
      .get();
    const fact = facts.docs[0];
    if (!fact) throw new Error('TEST_FAILURE_PROOF_REQUIRED');
    await db
      .doc('whatsappWebhookEvents/' + fact.id)
      .update({ payloadJson: null });
    expect(
      (
        await retained.recovery.replay(
          retained.c.actor,
          retained.c.clinicId,
          retained.queued.id,
        )
      ).status,
    ).toBe('QUEUED');
  });

  it('pages past projected SENT failures and legacy unsigned transport acknowledgements', async () => {
    const s = await failed();
    await reportDelivery(s, s.queued.id, 'sent');
    const facts = await db
      .collection('whatsappDeliveryEvents')
      .where('messageId', '==', s.queued.id)
      .where('status', '==', 'FAILED')
      .get();
    const proof = facts.docs.find(
      (doc) => doc.data().providerStatus === 'FAILED',
    );
    const late = facts.docs.find((doc) => doc.data().providerStatus === 'SENT');
    if (!proof || !late) throw new Error('TEST_SIGNED_PROOF_REQUIRED');
    await late.ref.update({ providerStatus: FieldValue.delete() });
    const batch = db.batch();
    for (let i = 0; i < 26; i++) {
      const id = i.toString(16).padStart(64, '0');
      const data: Record<string, unknown> = {
        ...proof.data(),
        id,
        providerStatus: 'SENT',
      };
      if (i === 0) delete data.providerStatus;
      batch.create(db.doc('whatsappDeliveryEvents/' + id), data);
    }
    await batch.commit();
    expect(
      (await s.recovery.replay(s.c.actor, s.c.clinicId, s.queued.id)).status,
    ).toBe('QUEUED');
  });

  it('serves the retained authenticated HTTP contract with input validation', async () => {
    const s = await failed();
    const app = createFirebaseApplication({
      access,
      messageRecovery: s.recovery,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const path = '/api/v1/operations/messages/' + s.queued.id + '/replay';
    await request(app).post(path).send({}).expect(401);
    const response = await request(app)
      .post(path)
      .set({
        Authorization: 'Bearer ' + s.c.token,
        'X-Clinic-Id': s.c.clinicId,
      })
      .send({})
      .expect(201);
    expect(operationalReplayResultSchema.parse(response.body)).toEqual({
      id: s.queued.id,
      status: 'QUEUED',
    });
    await request(app)
      .post(path)
      .set({
        Authorization: 'Bearer ' + s.c.token,
        'X-Clinic-Id': s.c.clinicId,
      })
      .send({ force: true })
      .expect(400);
  });

  it('settles a confirmation retry without replacing its grant or letting old callbacks settle the child', async () => {
    const s = await portalSetup(),
      notifications = new FirebaseAppointmentNotifications(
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
    const record = notificationJobSchema.parse(
      (await notifications.ref(pointer.currentJobId).get()).data(),
    );
    if (!record.messageId)
      throw new Error('TEST_NOTIFICATION_MESSAGE_REQUIRED');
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
      .mockResolvedValue({
        providerMessageId: 'wamid.original-confirmation.' + randomUUID(),
      });
    const worker = new FirebaseOutboundWorker(outbound, { sendText: send });
    await worker.run(record.messageId);
    await reportDelivery(s, record.messageId, 'failed');
    const grantsBefore = (await s.col('portalGrants').get()).size;
    await new FirebaseMessageRecovery(outbound).replay(
      s.c.actor,
      s.c.clinicId,
      record.messageId,
    );
    const id = await child(record.messageId);
    expect(
      (await notifications.latestStatus(s.c.actor, s.c.clinicId, s.aid))
        ?.status,
    ).toBe('QUEUED');
    send.mockResolvedValue({
      providerMessageId: 'wamid.replayed-confirmation.' + randomUUID(),
    });
    await worker.run(id);
    await notifications.settle(id);
    await reportDelivery(s, record.messageId, 'read');
    await notifications.settle(record.messageId);
    expect(
      (await notifications.latestStatus(s.c.actor, s.c.clinicId, s.aid))
        ?.deliveryStatus,
    ).toBe('SENT');
    expect((await message(s.c.clinicId, id)).status).toBe('SENT');
    expect((await s.col('portalGrants').get()).size).toBe(grantsBefore);
    expect(
      (await notifications.ref(record.id).get()).data()?.lastError,
    ).toBeNull();
  });
});
