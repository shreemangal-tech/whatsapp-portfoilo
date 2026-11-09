import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { conditionalTransaction } from '@clinic/firestore';
import {
  operationalFailuresSchema,
  operationalReplayResultSchema,
} from '@clinic/contracts';
import { setup } from './helpers/patient-appointment-fixture.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  fixture,
  authProvider,
  vault,
} from './helpers/whatsapp-fixture.js';
import { FirebaseOperationsService } from '../src/operations/operations.service.js';
import { webhookOperationId } from '../src/operations/operational-records.js';
import { FirebaseWebhookProcessor } from '../src/whatsapp/webhook-processor.service.js';
import { FirebaseMessageProjectionService } from '../src/whatsapp/message-projection.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { notificationJobSchema } from '../src/patient-portal/notification-records.js';
import { nativeMessageSchema } from '../src/whatsapp/message-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';

async function configured() {
  const s = await setup();
  return {
    ...s,
    operations: new FirebaseOperationsService(db, access, s.processor),
  };
}
type Setup = Awaited<ReturnType<typeof configured>>;
async function failedWebhook(s: Setup) {
  const patient = (await s.col('patients').get()).docs[0];
  if (!patient) throw new Error('TEST_PATIENT_REQUIRED');
  const name: unknown = patient.data().name;
  await patient.ref.update({ name: 42 });
  try {
    await expect(s.ingest()).rejects.toThrow('TEST_PATIENT_SOURCE_REQUIRED');
  } finally {
    await patient.ref.update({ name });
  }
  const failed = await db
    .collection('whatsappWebhookEvents')
    .where('clinicId', '==', s.c.clinicId)
    .where('processingStatus', '==', 'FAILED')
    .get();
  const row = failed.docs[0];
  if (!row) throw new Error('TEST_FAILED_WEBHOOK_REQUIRED');
  return row;
}
async function failBotReply(s: Setup) {
  const id = await conditionalTransaction(db, async (tx) => {
    const plan = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
      type: 'TEXT',
      text: 'Synthetic operational reply',
    });
    plan.apply();
    return plan.id;
  });
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    null,
    s.now,
    '123456789',
  );
  const outbound = new FirebaseOutboundService(
    db,
    access,
    connections,
    '123456789',
    true,
    s.now,
    undefined,
    s.bots,
  );
  await new FirebaseOutboundWorker(outbound, null).run(id);
  expect((await s.col('messages').doc(id).get()).data()?.status).toBe('FAILED');
  return id;
}

describe('native operational directory and retained webhook replay', () => {
  it('lists real failed transport/webhook/reminder facts with current clinic references', async () => {
    const s = await configured();
    const appointment = await s.book();
    const outgoing = (
      await s.col('messages').where('direction', '==', 'OUTBOUND').get()
    ).docs[0];
    if (!outgoing) throw new Error('TEST_REPLY_REQUIRED');
    const connections = new FirebaseWhatsAppConnectionService(
      db,
      access,
      vault,
      null,
      s.now,
      '123456789',
    );
    await new FirebaseOutboundWorker(
      new FirebaseOutboundService(
        db,
        access,
        connections,
        '123456789',
        true,
        s.now,
      ),
      null,
    ).run(outgoing.id);
    const reminder = (await s.col('reminders').get()).docs[0];
    if (!reminder) throw new Error('TEST_REMINDER_REQUIRED');
    await reminder.ref.update({
      status: 'FAILED',
      lastError: 'SYNTHETIC_REMINDER_FAILURE',
    });
    const reminderId: unknown = reminder.data().id;
    const webhook = await failedWebhook(s),
      payloadHash: unknown = webhook.data().payloadHash;
    const result = operationalFailuresSchema.parse(
      await s.operations.failures(s.c.actor, s.c.clinicId, {}),
    );
    expect(result.messages).toMatchObject([
      {
        id: outgoing.id,
        conversationId: s.source.conversationId,
        code: 'WHATSAPP_PROVIDER_UNAVAILABLE',
      },
    ]);
    expect(result.reminders).toMatchObject([
      {
        id: reminderId,
        appointmentReference: appointment.bookingReference,
        code: 'SYNTHETIC_REMINDER_FAILURE',
      },
    ]);
    expect(result.webhooks).toMatchObject([
      {
        id: webhookOperationId(s.c.clinicId, webhook.id),
        retryCount: 1,
        code: 'WEBHOOK_DATA_INVALID',
      },
    ]);
    expect((await webhook.ref.get()).data()?.payloadHash).toBe(payloadHash);
    expect(JSON.stringify(result)).not.toContain('payloadJson');
    expect(await s.operations.failures(s.c.actor, s.c.clinicId, {})).toEqual(
      result,
    );
    expect((await s.col('operationalWebhookRefs').get()).size).toBe(1);
  });

  it('queues retained UUID replay and processes the original signed event exactly once', async () => {
    const s = await configured(),
      row = await failedWebhook(s);
    const failure = (await s.operations.failures(s.c.actor, s.c.clinicId, {}))
      .webhooks[0];
    if (!failure) throw new Error('TEST_FAILURE_REQUIRED');
    const before: unknown = row.data().payloadHash;
    expect(
      await s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id, {}),
    ).toEqual({ id: failure.id, status: 'QUEUED' });
    await s.processor.run(row.id);
    await s.processor.run(row.id);
    expect((await row.ref.get()).data()).toMatchObject({
      processingStatus: 'PROCESSED',
      payloadHash: before,
    });
    expect(
      (await s.col('messages').where('direction', '==', 'INBOUND').get()).size,
    ).toBe(2);
    expect((await s.col('patients').get()).size).toBe(1);
    const audit = await s
      .col('auditLogs')
      .where('action', '==', 'OPERATION_REPLAY_QUEUED')
      .get();
    expect(audit.size).toBe(1);
    expect(audit.docs[0]?.data()).toMatchObject({
      entityId: failure.id,
      actorUserId: s.c.uid,
      after: { status: 'QUEUED', sourceWebhookId: row.id },
    });
    await expect(
      s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id),
    ).rejects.toMatchObject({
      status: 409,
      code: 'OPERATIONAL_FAILURE_NOT_REPLAYABLE',
    });
  });

  it('allows only one concurrent cross-client replay and one queue audit', async () => {
    const s = await configured(),
      row = await failedWebhook(s);
    const failure = (await s.operations.failures(s.c.actor, s.c.clinicId, {}))
      .webhooks[0];
    if (!failure) throw new Error('TEST_FAILURE_REQUIRED');
    const connections = new FirebaseWhatsAppConnectionService(
      secondDb,
      secondAccess,
      vault,
      null,
      s.now,
      '123456789',
    );
    const processor = new FirebaseWebhookProcessor(
      secondDb,
      secondAccess,
      new FirebaseMessageProjectionService(
        secondDb,
        connections,
        new FirebaseEntitlementService(secondDb),
        '123456789',
        s.now,
      ),
      s.now,
    );
    const other = new FirebaseOperationsService(
      secondDb,
      secondAccess,
      processor,
    );
    const results = await Promise.allSettled([
      s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id),
      other.replayWebhook(s.c.actor, s.c.clinicId, failure.id),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results
        .filter((result) => result.status === 'rejected')
        .map((result) => result.reason as unknown),
    ).toMatchObject([{ status: 409 }]);
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).size,
    ).toBe(1);
    await Promise.all([s.processor.run(row.id), processor.run(row.id)]);
    expect(
      (await s.col('messages').where('direction', '==', 'INBOUND').get()).size,
    ).toBe(2);
  });

  it('enforces independent read/replay permissions and clinic isolation', async () => {
    const s = await configured(),
      foreign = await fixture();
    await failedWebhook(s);
    const failure = (await s.operations.failures(s.c.actor, s.c.clinicId, {}))
      .webhooks[0];
    if (!failure) throw new Error('TEST_FAILURE_REQUIRED');
    await expect(
      s.operations.failures(foreign.actor, s.c.clinicId, {}),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.operations.replayWebhook(foreign.actor, foreign.clinicId, failure.id),
    ).rejects.toMatchObject({ status: 404 });
    const member = db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`);
    await member.update({
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'DASHBOARD_READ', allowed: true }],
    });
    expect(
      (await s.operations.failures(s.c.actor, s.c.clinicId, {})).webhooks,
    ).toHaveLength(1);
    await expect(
      s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id),
    ).rejects.toMatchObject({ status: 403 });
    await member.update({
      overrides: [{ permissionKey: 'WHATSAPP_MANAGE', allowed: true }],
    });
    await expect(
      s.operations.failures(s.c.actor, s.c.clinicId, {}),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id))
        .status,
    ).toBe('QUEUED');
  });

  it('rejects corrupted UUID references without selecting another source', async () => {
    const s = await configured(),
      source = await failedWebhook(s);
    const failure = (await s.operations.failures(s.c.actor, s.c.clinicId, {}))
      .webhooks[0];
    if (!failure) throw new Error('TEST_FAILURE_REQUIRED');
    await s.operations
      .reference(s.c.clinicId, failure.id)
      .update({ clinicId: randomUUID() });
    await expect(
      s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id),
    ).rejects.toMatchObject({ status: 503, code: 'OPERATIONAL_DATA_INVALID' });
    await expect(
      s.operations.failures(s.c.actor, s.c.clinicId, {}),
    ).rejects.toMatchObject({ status: 503 });
    expect((await source.ref.get()).data()?.processingStatus).toBe('FAILED');
  });

  it('refuses payload-free/suppressed failures and overflowing retry counters', async () => {
    const s = await configured(),
      row = await failedWebhook(s);
    const failure = (await s.operations.failures(s.c.actor, s.c.clinicId, {}))
      .webhooks[0];
    if (!failure) throw new Error('TEST_FAILURE_REQUIRED');
    for (const patch of [
      { payloadJson: null },
      { suppressionReason: 'CLINIC_INACTIVE' },
      { attempts: Number.MAX_SAFE_INTEGER },
    ]) {
      const before = (await row.ref.get()).data();
      if (!before) throw new Error('TEST_WEBHOOK_REQUIRED');
      await row.ref.update(patch);
      await expect(
        s.operations.replayWebhook(s.c.actor, s.c.clinicId, failure.id),
      ).rejects.toMatchObject({ status: 409 });
      await row.ref.set(before);
    }
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).empty,
    ).toBe(true);
  });

  it('includes uncertain sends once and pages past reminder messages to fill ordinary failures', async () => {
    const s = await configured(),
      id = await failBotReply(s),
      messageRef = s.col('messages').doc(id);
    await messageRef.update({ outboundSendState: 'UNCERTAIN' });
    const original = nativeMessageSchema.parse((await messageRef.get()).data());
    const patient = (await s.col('patients').get()).docs[0];
    if (!patient) throw new Error('TEST_PATIENT_REQUIRED');
    const appointment = await s.appointments.create(s.c.actor, s.c.clinicId, {
      patientId: patient.id,
      doctorId: s.doctor.id,
      serviceId: s.service.id,
      startAt: s.startAt,
    });
    for (let i = 0; i < 3; i++) {
      const messageId = randomUUID(),
        notificationId = randomUUID();
      await db.doc('appointmentNotificationJobs/' + notificationId).create(
        notificationJobSchema.parse({
          id: notificationId,
          clinicId: s.c.clinicId,
          appointmentId: appointment.id,
          patientId: patient.id,
          source: { type: 'REMINDER', reminderKey: 'a'.repeat(64) },
          snapshot: 'b'.repeat(64),
          status: 'FAILED',
          attempts: 1,
          lastError: 'SYNTHETIC_FAILURE',
          workPending: false,
          nextAttemptAt: s.now().toISOString(),
          createdAt: s.now().toISOString(),
          updatedAt: s.now().toISOString(),
          messageId,
          grantId: null,
          peerE164: original.peerE164,
          encryptedToken: null,
          keyVersion: null,
        }),
      );
      await s
        .col('messages')
        .doc(messageId)
        .create({
          ...original,
          id: messageId,
          outboundJobId: messageId,
          structuredPayload: {
            type: 'APPOINTMENT_NOTIFICATION',
            notificationId,
            deliveryMode: 'TEXT',
          },
          textBody: null,
          updatedAt: new Date(s.now().getTime() + i + 1).toISOString(),
        });
    }
    expect(
      (
        await s.operations.failures(s.c.actor, s.c.clinicId, { limit: 1 })
      ).messages.map((row) => row.id),
    ).toEqual([id]);
  });

  it('serves retained GET/POST contracts with validation and tenant checks', async () => {
    const s = await configured();
    await failedWebhook(s);
    const app = createFirebaseApplication({
      access,
      operations: s.operations,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const headers = {
      Authorization: 'Bearer ' + s.c.token,
      'X-Clinic-Id': s.c.clinicId,
    };
    await request(app).get('/api/v1/operations/failures').expect(401);
    const list = await request(app)
      .get('/api/v1/operations/failures')
      .set(headers)
      .expect(200);
    const failure = operationalFailuresSchema.parse(list.body).webhooks[0];
    if (!failure) throw new Error('TEST_FAILURE_REQUIRED');
    const replay = await request(app)
      .post(`/api/v1/operations/webhooks/${failure.id}/replay`)
      .set(headers)
      .send({})
      .expect(201);
    expect(operationalReplayResultSchema.parse(replay.body)).toEqual({
      id: failure.id,
      status: 'QUEUED',
    });
    await request(app)
      .get('/api/v1/operations/failures?limit=101')
      .set(headers)
      .expect(400);
    await request(app)
      .get('/api/v1/operations/failures?clinicId=' + randomUUID())
      .set(headers)
      .expect(400);
    await request(app)
      .post(`/api/v1/operations/webhooks/${randomUUID()}/replay`)
      .set(headers)
      .send({})
      .expect(404);
  });
});
