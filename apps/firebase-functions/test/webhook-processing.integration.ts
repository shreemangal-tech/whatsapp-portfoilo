import { createHmac, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { webhookProcessingStatusSchema } from '@clinic/contracts';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { nativePatientSchema } from '../src/patients/patient-records.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import {
  FirebaseWhatsAppWebhookService,
  nativeWebhookKey,
} from '../src/whatsapp/webhook.service.js';
import { FirebaseWebhookProcessor } from '../src/whatsapp/webhook-processor.service.js';
import { FirebaseMessageProjectionService } from '../src/whatsapp/message-projection.service.js';
import {
  nativeConversationSchema,
  nativeMessageSchema,
  scopedMessageKey,
} from '../src/whatsapp/message-records.js';
import { webhookMetadataSchema } from '../src/whatsapp/webhook-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  authProvider,
  vault,
  fixture,
  input,
  stored,
  edit,
  type Fixture,
} from './helpers/whatsapp-fixture.js';

const config = {
  appId: '123456789',
  appSecret: 'synthetic-processing-app-secret',
};
const peer = '+14155550101';
function setup() {
  let clock = Date.now();
  const now = () => new Date(clock);
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    { validateConnection: () => Promise.resolve({}) },
    now,
    config.appId,
  );
  const entitlements = new FirebaseEntitlementService(db, () => clock);
  const projection = new FirebaseMessageProjectionService(
    db,
    connections,
    entitlements,
    config.appId,
    now,
  );
  const processor = new FirebaseWebhookProcessor(db, access, projection, now);
  return {
    now,
    connections,
    projection,
    processor,
    webhooks: new FirebaseWhatsAppWebhookService(
      db,
      connections,
      vault,
      config,
      now,
    ),
    advance: (ms = 1000000) => {
      clock += ms;
    },
  };
}
type Setup = ReturnType<typeof setup>;
function independent(s: Setup) {
  return new FirebaseWebhookProcessor(
    secondDb,
    secondAccess,
    new FirebaseMessageProjectionService(
      secondDb,
      new FirebaseWhatsAppConnectionService(
        secondDb,
        secondAccess,
        vault,
        null,
        s.now,
        config.appId,
      ),
      new FirebaseEntitlementService(secondDb, () => s.now().getTime()),
      config.appId,
      s.now,
    ),
    s.now,
  );
}
async function ready(s: Setup) {
  const c = await fixture(),
    data = input();
  await s.connections.save(c.actor, c.clinicId, data);
  await s.connections.validate(c.actor, c.clinicId);
  await edit(c, {
    phoneRegistrationStatus: 'REGISTERED',
    subscriptionStatus: 'SUBSCRIBED',
    callbackAppId: config.appId,
    callbackVerifiedAt: s.now().toISOString(),
    connectionStatus: 'CONNECTED',
  });
  return { ...c, data };
}
async function receive(
  s: Setup,
  c: Awaited<ReturnType<typeof ready>>,
  options: {
    id?: string;
    at?: Date;
    text?: string;
    status?: 'sent' | 'delivered' | 'read' | 'failed';
    correlation?: string;
    recipient?: string;
  } = {},
) {
  const id = options.id ?? 'wamid.' + randomUUID(),
    timestamp = String(Math.floor((options.at ?? s.now()).getTime() / 1000));
  const value = options.status
    ? {
        statuses: [
          {
            id,
            recipient_id: (options.recipient ?? peer).slice(1),
            timestamp,
            status: options.status,
            ...(options.correlation
              ? { biz_opaque_callback_data: options.correlation }
              : {}),
            ...(options.status === 'failed'
              ? { errors: [{ code: 131047, message: 'private diagnostic' }] }
              : {}),
          },
        ],
      }
    : {
        messages: [
          {
            id,
            from: peer.slice(1),
            timestamp,
            type: 'text',
            text: { body: options.text ?? 'synthetic booking enquiry' },
          },
        ],
      };
  const raw = Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: c.data.phoneNumberId },
                ...value,
              },
            },
          ],
        },
      ],
    }),
  );
  await s.webhooks.ingest(
    raw,
    'sha256=' +
      createHmac('sha256', config.appSecret).update(raw).digest('hex'),
  );
  const key = options.status
    ? `${id}:${options.status.toUpperCase()}:${new Date(Number(timestamp) * 1000).toISOString()}`
    : id;
  return nativeWebhookKey(key);
}
async function event(id: string) {
  return webhookMetadataSchema.parse(
    (await db.doc('whatsappWebhookEvents/' + id).get()).data(),
  );
}
async function conversations(c: Fixture) {
  return (
    await db.collection(`clinics/${c.clinicId}/conversations`).get()
  ).docs.map((d) => nativeConversationSchema.parse(d.data()));
}
async function messages(c: Fixture) {
  return (await db.collection(`clinics/${c.clinicId}/messages`).get()).docs.map(
    (d) => nativeMessageSchema.parse(d.data()),
  );
}
async function outbound(
  s: Setup,
  c: Awaited<ReturnType<typeof ready>>,
  extra: Record<string, unknown> = {},
) {
  if (!(await conversations(c)).length) {
    const first = await receive(s, c);
    await s.processor.run(first);
  }
  const source = (await messages(c))[0];
  if (!source) throw new Error('Missing source conversation');
  const id = typeof extra.id === 'string' ? extra.id : randomUUID(),
    at = s.now().toISOString();
  const row = nativeMessageSchema.parse({
    ...source,
    id,
    direction: 'OUTBOUND',
    senderType: 'BOT',
    status: 'QUEUED',
    providerMessageId: null,
    outboundSendState: 'SENDING',
    outboundSendAttempts: 1,
    outboundSendStartedAt: at,
    textBody: 'synthetic outbound',
    structuredPayload: { type: 'TEXT', text: 'synthetic outbound' },
    createdAt: at,
    updatedAt: at,
    ...extra,
  });
  const batch = db.batch();
  batch.create(db.doc(`clinics/${c.clinicId}/messages/${id}`), row);
  if (row.providerMessageId)
    batch.create(
      db.doc(
        `clinics/${c.clinicId}/messageProviderClaims/${scopedMessageKey(row.providerMessageId)}`,
      ),
      {
        clinicId: c.clinicId,
        messageId: id,
        conversationId: row.conversationId,
        connectionId: row.connectionId,
        phoneNumberId: row.phoneNumberId,
        direction: 'OUTBOUND',
      },
    );
  batch.update(db.doc('clinics/' + c.clinicId), {
    _conversationFence: randomUUID(),
  });
  await batch.commit();
  return row;
}

describe('native leased webhook message processing', () => {
  it('atomically creates real patient/conversation/message and eligible workflow work without sending or advancing state', async () => {
    const s = setup(),
      c = await ready(s),
      id = await receive(s, c);
    await s.processor.run(id);
    const result = await event(id),
      rows = await conversations(c),
      msgs = await messages(c);
    expect(result).toMatchObject({
      processingStatus: 'PROCESSED',
      attempts: 1,
      workPending: false,
      automationDisposition: 'PENDING',
    });
    expect(rows).toHaveLength(1);
    expect(msgs).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      botState: 'IDLE',
      mode: 'BOT',
      unreadCount: 1,
      lastMessageId: msgs[0]?.id,
    });
    expect(msgs[0]).toMatchObject({
      direction: 'INBOUND',
      status: 'RECEIVED',
      textBody: 'synthetic booking enquiry',
    });
    const patients = (
      await db.collection(`clinics/${c.clinicId}/patients`).get()
    ).docs.map((d) => nativePatientSchema.parse(d.data()));
    expect(patients).toHaveLength(1);
    expect(patients[0]).toMatchObject({
      whatsappE164: peer,
      name: null,
      clinicId: c.clinicId,
    });
    expect(
      (await db.doc('whatsappAutomationJobs/' + id).get()).data(),
    ).toMatchObject({
      messageId: msgs[0]?.id,
      workPending: true,
      status: 'PENDING',
    });
    expect(
      (await db.collection(`clinics/${c.clinicId}/appointments`).get()).size,
    ).toBe(0);
  });
  it('100 independent duplicate workers produce one message, unread increment and workflow intent', async () => {
    const s = setup(),
      c = await ready(s),
      id = await receive(s, c);
    const other = independent(s);
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? other : s.processor).run(id),
      ),
    );
    expect((await messages(c)).length).toBe(1);
    expect((await conversations(c))[0]?.unreadCount).toBe(1);
    expect(
      (
        await db
          .collection('whatsappAutomationJobs')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(1);
  }, 120000);
  it('100 distinct concurrent events share one patient and conversation with exactly 100 unread messages', async () => {
    const s = setup(),
      c = await ready(s),
      ids: string[] = [];
    for (let i = 0; i < 100; i++) ids.push(await receive(s, c));
    const other = independent(s);
    await Promise.all(
      ids.map((id, i) => (i % 2 ? other : s.processor).run(id)),
    );
    const lane = (await event(ids[0] ?? '')).processingLane;
    if (!lane) throw new Error('Missing durable processing lane');
    for (let i = 0; i < 100; i++)
      await (i % 2 ? other : s.processor).drainLane(lane);
    expect((await messages(c)).length).toBe(100);
    expect(await conversations(c)).toHaveLength(1);
    expect((await conversations(c))[0]?.unreadCount).toBe(100);
    expect(
      (await db.collection(`clinics/${c.clinicId}/patients`).get()).size,
    ).toBe(1);
    expect(
      (await Promise.all(ids.map(event))).every(
        (e) => e.processingStatus === 'PROCESSED',
      ),
    ).toBe(true);
  }, 120000);
  it('uses a staff-created patient without overwriting its profile and keeps timestamps monotonic', async () => {
    const s = setup(),
      c = await ready(s);
    const patient = await new FirebasePatientsService(db, access).create(
      c.actor,
      c.clinicId,
      {
        name: 'Synthetic reception patient',
        whatsappE164: peer,
        email: 'synthetic@example.invalid',
      },
    );
    const recent = await receive(s, c);
    await s.processor.run(recent);
    const late = await receive(s, c, {
      at: new Date(s.now().getTime() - 3600000),
    });
    await s.processor.run(late);
    const row = nativePatientSchema.parse(
      (
        await db.doc(`clinics/${c.clinicId}/patients/${patient.id}`).get()
      ).data(),
    );
    expect(row.name).toBe('Synthetic reception patient');
    expect(row.email).toBe('synthetic@example.invalid');
    expect((await conversations(c))[0]?.patientId).toBe(patient.id);
    expect((await event(late)).automationBlockedReason).toBe('LATE_INBOUND');
    const recentRecord = await event(recent),
      recentMessage = (await messages(c)).find(
        (m) => m.id === recentRecord.messageId,
      );
    expect((await conversations(c))[0]?.lastInboundAt).toBe(
      recentMessage?.createdAt,
    );
  });
  it('preserves HUMAN mode and fences a takeover during the commit', async () => {
    const s = setup(),
      c = await ready(s),
      first = await receive(s, c);
    await s.processor.run(first);
    const conversation = (await conversations(c))[0];
    if (!conversation) throw new Error('Missing conversation');
    const next = await receive(s, c),
      original = s.projection.prepare.bind(s.projection);
    const spy = vi
      .spyOn(s.projection, 'prepare')
      .mockImplementationOnce(async (...args) => {
        const plan = await original(...args);
        await db
          .doc(`clinics/${c.clinicId}/conversations/${conversation.id}`)
          .update({
            mode: 'HUMAN',
            botState: 'HANDOFF',
            takenOverAt: s.now().toISOString(),
            takenOverByUserId: c.uid,
            revision: randomUUID(),
          });
        return plan;
      });
    try {
      await s.processor.run(next);
    } finally {
      spy.mockRestore();
    }
    expect((await event(next)).automationBlockedReason).toBe('HUMAN_MODE');
    expect((await db.doc('whatsappAutomationJobs/' + next).get()).exists).toBe(
      false,
    );
    expect((await conversations(c))[0]).toMatchObject({
      mode: 'HUMAN',
      botState: 'HANDOFF',
      unreadCount: 2,
    });
  });
  it.each(['clinic', 'connection', 'app'] as const)(
    'suppresses queued inbound work after %s revocation without creating patient data',
    async (kind) => {
      const s = setup(),
        c = await ready(s),
        id = await receive(s, c);
      if (kind === 'clinic')
        await db.doc('clinics/' + c.clinicId).update({ status: 'SUSPENDED' });
      if (kind === 'connection')
        await edit(c, { connectionStatus: 'DISABLED' });
      if (kind === 'app') await edit(c, { providerAppId: '987654321' });
      await s.processor.run(id);
      expect(await event(id)).toMatchObject({
        processingStatus: 'SUPPRESSED',
        payloadJson: null,
        workPending: false,
      });
      expect((await messages(c)).length).toBe(0);
      expect(
        (await db.collection(`clinics/${c.clinicId}/patients`).get()).size,
      ).toBe(0);
    },
  );
  it('retains inbox history when the plan removes automation but does not stage bot work', async () => {
    const s = setup(),
      c = await ready(s),
      id = await receive(s, c);
    await db
      .doc('clinics/' + c.clinicId)
      .update({ entitlementMode: 'RESTRICTED' });
    await s.processor.run(id);
    expect((await messages(c)).length).toBe(1);
    expect((await event(id)).automationDisposition).toBe('SUPPRESSED');
    expect((await db.doc('whatsappAutomationJobs/' + id).get()).exists).toBe(
      false,
    );
  });
  it('does not recreate a deleted patient or use future timestamps to extend the messaging window', async () => {
    const s = setup(),
      c = await ready(s),
      first = await receive(s, c);
    await s.processor.run(first);
    const conversation = (await conversations(c))[0];
    if (!conversation) throw new Error('Missing conversation');
    await db
      .doc(`clinics/${c.clinicId}/patients/${conversation.patientId}`)
      .update({ deletedAt: s.now().toISOString() });
    const second = await receive(s, c);
    await s.processor.run(second);
    expect((await event(second)).suppressionReason).toBe('PATIENT_DELETED');
    expect((await messages(c)).length).toBe(1);
    const other = await ready(s),
      future = await receive(s, other, {
        at: new Date(s.now().getTime() + 86400000),
      });
    await s.processor.run(future);
    expect(await event(future)).toMatchObject({
      processingStatus: 'FAILED',
      failureCode: 'WEBHOOK_EVENT_TIME_INVALID',
      workPending: false,
    });
    expect((await conversations(other)).length).toBe(0);
  });
  it('recovers an expired lease once and terminally bounds repeated crashes', async () => {
    const s = setup(),
      c = await ready(s),
      id = await receive(s, c);
    expect(await s.processor.claim(id)).not.toBeNull();
    await s.processor.run(id);
    expect((await event(id)).processingStatus).toBe('PROCESSING');
    s.advance(120001);
    await s.processor.run(id);
    expect(await event(id)).toMatchObject({
      processingStatus: 'PROCESSED',
      attempts: 2,
    });
    const crash = await receive(s, c);
    for (let i = 0; i < 5; i++) {
      expect(await s.processor.claim(crash)).not.toBeNull();
      s.advance(120001);
    }
    await s.processor.run(crash);
    expect(await event(crash)).toMatchObject({
      processingStatus: 'FAILED',
      attempts: 5,
      workPending: false,
      failureCode: 'WEBHOOK_RETRY_BUDGET_EXHAUSTED',
    });
    const queued = await s.processor.retry(c.actor, c.clinicId, crash);
    expect(queued).toMatchObject({ processingStatus: 'RECEIVED', attempts: 5 });
    await s.processor.run(crash);
    expect(await event(crash)).toMatchObject({
      processingStatus: 'PROCESSED',
      attempts: 6,
    });
    expect(
      (
        await db
          .collection(`clinics/${c.clinicId}/auditLogs`)
          .where('action', '==', 'WEBHOOK_EVENT_RETRY_REQUESTED')
          .get()
      ).size,
    ).toBe(1);
  });
  it('keeps malformed/identity-mismatched work visible as terminal failures with no projection', async () => {
    const s = setup(),
      c = await ready(s),
      id = await receive(s, c);
    await db
      .doc('whatsappWebhookEvents/' + id)
      .update({ payloadJson: { invalid: 'private payload' } });
    await s.processor.run(id);
    expect(await event(id)).toMatchObject({
      processingStatus: 'FAILED',
      workPending: false,
      failureCode: 'WEBHOOK_DATA_INVALID',
    });
    expect((await messages(c)).length).toBe(0);
    const next = await receive(s, c),
      row = await event(next);
    await db.doc('whatsappWebhookEvents/' + next).update({
      payloadJson: {
        ...(row.payloadJson as Record<string, unknown>),
        providerEventId: 'other-id',
      },
    });
    await s.processor.run(next);
    expect((await event(next)).failureCode).toBe(
      'WEBHOOK_EVENT_IDENTITY_MISMATCH',
    );
  });
});

describe('native delivery facts and processing operations', () => {
  it('correlates real outbound identity and applies monotonic read/delivered/failure precedence', async () => {
    const s = setup(),
      c = await ready(s),
      message = await outbound(s, c),
      providerId = 'wamid.' + randomUUID();
    const beforeJobs = (
      await db
        .collection('whatsappAutomationJobs')
        .where('clinicId', '==', c.clinicId)
        .get()
    ).size;
    for (const status of [
      'failed',
      'sent',
      'delivered',
      'read',
      'failed',
    ] as const) {
      s.advance(1000);
      const id = await receive(s, c, {
        id: providerId,
        status,
        correlation: message.id,
      });
      await s.processor.run(id);
      expect((await event(id)).processingStatus).toBe('PROCESSED');
      if (status === 'sent')
        expect(
          (await messages(c)).find((m) => m.id === message.id)?.failureCode,
        ).toBe('131047');
    }
    expect((await messages(c)).find((m) => m.id === message.id)).toMatchObject({
      status: 'READ',
      providerMessageId: providerId,
      outboundSendState: 'ACKNOWLEDGED',
      failureCode: null,
    });
    expect(
      (
        await db
          .collection('whatsappDeliveryEvents')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(5);
    expect(
      (
        await db
          .collection('whatsappAutomationJobs')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(beforeJobs);
    expect((await stored(c)).lastSuccessfulOutboundAt).not.toBeNull();
  });
  it('reconciles existing delivery after clinic/connection revocation while suppressing new inbound', async () => {
    const s = setup(),
      c = await ready(s),
      message = await outbound(s, c);
    await db.doc('clinics/' + c.clinicId).update({ status: 'SUSPENDED' });
    await edit(c, { connectionStatus: 'DISABLED' });
    const status = await receive(s, c, {
      id: 'wamid.' + randomUUID(),
      status: 'delivered',
      correlation: message.id,
    });
    await s.processor.run(status);
    expect((await event(status)).processingStatus).toBe('PROCESSED');
    expect((await messages(c)).find((m) => m.id === message.id)?.status).toBe(
      'DELIVERED',
    );
    const inbound = await receive(s, c);
    await s.processor.run(inbound);
    expect((await event(inbound)).processingStatus).toBe('SUPPRESSED');
    expect((await stored(c)).connectionStatus).toBe('DISABLED');
  });
  it('bounds unknown-message retries, then recovers through audited scoped retry after the message arrives', async () => {
    const s = setup(),
      c = await ready(s),
      messageId = randomUUID(),
      id = await receive(s, c, { status: 'sent', correlation: messageId });
    for (let i = 0; i < 5; i++) {
      await s.processor.run(id);
      s.advance();
    }
    expect(await event(id)).toMatchObject({
      processingStatus: 'FAILED',
      workPending: false,
      attempts: 5,
      failureCode: 'OUTBOUND_MESSAGE_NOT_FOUND',
    });
    await outbound(s, c, { id: messageId });
    await s.processor.retry(c.actor, c.clinicId, id);
    await s.processor.run(id);
    expect((await event(id)).processingStatus).toBe('PROCESSED');
  });
  it('rejects foreign correlations, wrong recipient and provider-ID rebinding without touching messages', async () => {
    const s = setup(),
      a = await ready(s),
      b = await ready(s),
      foreign = await outbound(s, b),
      own = await outbound(s, a, { providerMessageId: 'wamid.original' });
    const foreignEvent = await receive(s, a, {
      status: 'sent',
      correlation: foreign.id,
    });
    await s.processor.run(foreignEvent);
    expect((await event(foreignEvent)).failureCode).toBe(
      'OUTBOUND_MESSAGE_NOT_FOUND',
    );
    const rebind = await receive(s, a, {
      id: 'wamid.imposter',
      status: 'read',
      correlation: own.id,
    });
    await s.processor.run(rebind);
    expect((await event(rebind)).failureCode).toBe(
      'WEBHOOK_MESSAGE_ID_CONFLICT',
    );
    const wrongPeer = await receive(s, a, {
      id: 'wamid.original',
      status: 'read',
      recipient: '+14155550199',
    });
    await s.processor.run(wrongPeer);
    expect((await event(wrongPeer)).failureCode).toBe(
      'WEBHOOK_MESSAGE_IDENTITY_MISMATCH',
    );
    expect((await messages(a)).find((m) => m.id === own.id)?.status).toBe(
      'QUEUED',
    );
    expect((await messages(b)).find((m) => m.id === foreign.id)?.status).toBe(
      'QUEUED',
    );
  });
  it('ignores purged-message receipts without recreating records', async () => {
    const s = setup(),
      c = await ready(s),
      providerId = 'wamid.' + randomUUID();
    await db
      .doc(
        `clinics/${c.clinicId}/purgedMessages/${scopedMessageKey('provider', providerId)}`,
      )
      .set({
        clinicId: c.clinicId,
        messageId: randomUUID(),
        providerMessageId: providerId,
      });
    const id = await receive(s, c, { id: providerId, status: 'read' });
    await s.processor.run(id);
    expect((await event(id)).suppressionReason).toBe('MESSAGE_PURGED');
    expect((await messages(c)).length).toBe(0);
  });
  it('enforces scoped role/session/plan guards and exposes redacted HTTP processing status/retry', async () => {
    const s = setup(),
      c = await ready(s),
      foreign = await ready(s),
      id = await receive(s, c);
    await expect(
      s.processor.status(foreign.actor, c.clinicId, id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.processor.status(c.actor, c.clinicId, await receive(s, foreign)),
    ).rejects.toMatchObject({ status: 404 });
    const app = createFirebaseApplication({
      access,
      webhookProcessor: s.processor,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const base = '/api/v1/whatsapp/webhook-events/' + id,
      headers = {
        authorization: `Bearer ${c.token}`,
        'x-clinic-id': c.clinicId,
      };
    expect((await request(app).get(base)).status).toBe(401);
    const status = await request(app).get(base).set(headers);
    expect(status.status).toBe(200);
    expect(
      webhookProcessingStatusSchema.parse(status.body).processingStatus,
    ).toBe('RECEIVED');
    expect(JSON.stringify(status.body)).not.toMatch(
      /payloadJson|peerE164|leaseId|Ciphertext/,
    );
    expect(
      (
        await request(app)
          .post(base + '/retry')
          .set(headers)
          .send({ ready: true })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base + '/retry')
          .set(headers)
          .send({})
      ).status,
    ).toBe(409);
    await db
      .doc(`clinics/${c.clinicId}/members/${c.uid}`)
      .update({ role: 'DOCTOR' });
    await expect(
      s.processor.status(c.actor, c.clinicId, id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.processor.retry(c.actor, c.clinicId, id),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .doc(`clinics/${c.clinicId}/members/${c.uid}`)
      .update({ role: 'OWNER' });
    await db
      .doc('clinics/' + c.clinicId)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(
      s.processor.status(c.actor, c.clinicId, id),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .doc('clinics/' + c.clinicId)
      .update({ entitlementMode: 'LEGACY_FULL_ACCESS' });
    await db
      .doc('authSessions/' + c.sid)
      .update({ revokedAt: s.now().toISOString() });
    await expect(
      s.processor.status(c.actor, c.clinicId, id),
    ).rejects.toMatchObject({ status: 403 });
  });
});
