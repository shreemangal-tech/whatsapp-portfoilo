import { createHmac, randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { conditionalTransaction } from '@clinic/firestore';
import {
  MessagingProviderError,
  type SendTextInput,
  type SendInteractiveInput,
} from '@clinic/whatsapp';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseWhatsAppWebhookService } from '../src/whatsapp/webhook.service.js';
import { FirebaseWebhookProcessor } from '../src/whatsapp/webhook-processor.service.js';
import { FirebaseMessageProjectionService } from '../src/whatsapp/message-projection.service.js';
import {
  FirebaseBotReplyService,
  botReplyRecordSchema,
} from '../src/whatsapp/bot-reply.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { FirebaseConversationControlService } from '../src/whatsapp/conversation-control.service.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { EntitlementReconciliationService } from '../src/billing/entitlement-reconciliation.service.js';
import {
  automationJobSchema,
  nativeMessageSchema,
} from '../src/whatsapp/message-records.js';
import { outboundJobSchema } from '../src/whatsapp/outbound-records.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  vault,
  fixture,
  input,
  edit,
} from './helpers/whatsapp-fixture.js';

const appId = '123456789';
const reply = { type: 'TEXT', text: 'Configured workflow reply' };
const list = {
  type: 'INTERACTIVE',
  body: 'Choose an action',
  header: 'Reception',
  footer: 'Choose one option',
  action: {
    type: 'LIST',
    buttonText: 'Open menu',
    sections: [
      {
        rows: [
          { id: 'menu:book', title: 'Book Appointment' },
          { id: 'menu:handoff', title: 'Talk to Reception' },
        ],
      },
    ],
  },
};

async function setup() {
  const c = await fixture();
  let clock = Date.now();
  const now = () => new Date(clock);
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    { validateConnection: () => Promise.resolve({}) },
    now,
    appId,
  );
  const data = input();
  await connections.save(c.actor, c.clinicId, data);
  await connections.validate(c.actor, c.clinicId);
  await edit(c, {
    phoneRegistrationStatus: 'REGISTERED',
    subscriptionStatus: 'SUBSCRIBED',
    callbackAppId: appId,
    callbackVerifiedAt: now().toISOString(),
    connectionStatus: 'CONNECTED',
  });
  const config = { appId, appSecret: 'synthetic-native-bot-signature-secret' };
  const webhooks = new FirebaseWhatsAppWebhookService(
    db,
    connections,
    vault,
    config,
    now,
  );
  const processor = new FirebaseWebhookProcessor(
    db,
    access,
    new FirebaseMessageProjectionService(
      db,
      connections,
      new FirebaseEntitlementService(db, () => clock),
      appId,
      now,
    ),
    now,
  );
  const sign = (raw: Buffer) =>
    'sha256=' +
    createHmac('sha256', config.appSecret).update(raw).digest('hex');
  const sourceProviderId = 'wamid.source.' + randomUUID();
  const ingest = async (providerId = sourceProviderId) => {
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: data.phoneNumberId },
                  messages: [
                    {
                      id: providerId,
                      from: '14155550101',
                      timestamp: String(Math.floor(clock / 1000)),
                      type: 'text',
                      text: { body: 'hello' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    await webhooks.ingest(raw, sign(raw));
    const rows = await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', c.clinicId)
      .get();
    for (const row of rows.docs) await processor.run(row.id);
  };
  await ingest();
  const jobs = await db
    .collection('whatsappAutomationJobs')
    .where('clinicId', '==', c.clinicId)
    .get();
  const first = jobs.docs[0];
  if (!first) throw new Error('TEST_PROJECTED_AUTOMATION_SOURCE_MISSING');
  const source = automationJobSchema.parse(first.data());
  const bots = new FirebaseBotReplyService(db, connections, appId, true, now);
  const outbound = new FirebaseOutboundService(
    db,
    access,
    connections,
    appId,
    true,
    now,
    undefined,
    bots,
  );
  const sendText = vi
    .fn<(arg: SendTextInput) => Promise<{ providerMessageId: string }>>()
    .mockResolvedValue({ providerMessageId: 'wamid.bot.' + randomUUID() });
  const sendInteractive = vi
    .fn<(arg: SendInteractiveInput) => Promise<{ providerMessageId: string }>>()
    .mockResolvedValue({ providerMessageId: 'wamid.bot-list.' + randomUUID() });
  const worker = new FirebaseOutboundWorker(outbound, {
    sendText,
    sendInteractive,
  });
  const queue = (content: unknown = reply) =>
    conditionalTransaction(db, async (tx) => {
      const plan = await bots.prepare(tx, c.clinicId, source.id, content);
      plan.apply();
      return plan.id;
    });
  return {
    c,
    data,
    now,
    source,
    sourceProviderId,
    connections,
    webhooks,
    processor,
    sign,
    ingest,
    bots,
    outbound,
    worker,
    sendText,
    sendInteractive,
    queue,
    controls: new FirebaseConversationControlService(db, access, now),
    conversation: db.doc(
      `clinics/${c.clinicId}/conversations/${source.conversationId}`,
    ),
    advance: (ms: number) => {
      clock += ms;
    },
    job: async (id: string) =>
      outboundJobSchema.parse(
        (await db.doc('whatsappOutboundJobs/' + id).get()).data(),
      ),
    message: async (id: string) =>
      nativeMessageSchema.parse(
        (await db.doc(`clinics/${c.clinicId}/messages/${id}`).get()).data(),
      ),
  };
}

describe('inbound-bound native bot delivery', () => {
  it('atomically stages one real BOT reply from signed intake and sends without borrowing a staff session', async () => {
    const s = await setup();
    const id = await s.queue({
      ...reply,
      previewUrl: false,
      replyToProviderMessageId: s.sourceProviderId,
    });
    expect(await s.job(id)).toMatchObject({
      actor: null,
      origin: { type: 'AUTOMATION', jobId: s.source.id },
      content: { type: 'TEXT' },
    });
    expect(await s.message(id)).toMatchObject({
      senderType: 'BOT',
      sentByUserId: null,
      messageType: 'TEXT',
      status: 'QUEUED',
    });
    expect(
      automationJobSchema.parse(
        (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data(),
      ),
    ).toMatchObject({
      status: 'PROCESSED',
      workPending: false,
      responseMessageId: id,
    });
    expect(
      botReplyRecordSchema.parse((await s.bots.ref(s.source.id).get()).data()),
    ).toMatchObject({ messageId: id, sourceMessageId: s.source.messageId });
    await db
      .doc('authSessions/' + s.c.sid)
      .update({ revokedAt: s.now().toISOString() });
    await db.doc('users/' + s.c.uid).update({ status: 'INACTIVE' });
    await s.worker.run(id);
    await s.worker.run(id);
    expect(s.sendText).toHaveBeenCalledExactlyOnceWith({
      connection: {
        accessToken: s.data.accessToken,
        phoneNumberId: s.data.phoneNumberId,
      },
      toE164: '+14155550101',
      clientCorrelationId: id,
      replyToProviderMessageId: s.sourceProviderId,
      previewUrl: false,
      text: reply.text,
    });
    expect(await s.job(id)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
      reviewRequired: false,
    });
    expect(await s.message(id)).toMatchObject({
      status: 'SENT',
      outboundSendState: 'ACKNOWLEDGED',
    });
  });

  it.each(['LIST', 'BUTTONS'] as const)(
    'sends validated %s interactions through the same durable worker',
    async (kind) => {
      const s = await setup();
      const content =
        kind === 'LIST'
          ? list
          : {
              type: 'INTERACTIVE',
              body: 'Confirm an action',
              action: {
                type: 'BUTTONS',
                buttons: [{ id: 'confirm', title: 'Confirm' }],
              },
            };
      const id = await s.queue(content);
      await s.worker.run(id);
      expect((await s.job(id)).status).toBe('SUCCEEDED');
      expect(s.sendInteractive).toHaveBeenCalledTimes(1);
      expect(s.sendText).not.toHaveBeenCalled();
      expect(await s.message(id)).toMatchObject({
        senderType: 'BOT',
        sentByUserId: null,
        messageType: 'INTERACTIVE',
        status: 'SENT',
      });
    },
  );

  it('rejects too many rows across sections and a reply target from another message', async () => {
    const s = await setup();
    const rows = Array.from({ length: 6 }, (_, i) => ({
      id: String(i),
      title: 'Choice',
    }));
    await expect(
      s.queue({
        ...list,
        action: { ...list.action, sections: [{ rows }, { rows }] },
      }),
    ).rejects.toMatchObject({ code: 'AUTOMATION_REPLY_INVALID' });
    await expect(
      s.queue({ ...reply, replyToProviderMessageId: 'another-message' }),
    ).rejects.toMatchObject({ code: 'AUTOMATION_REPLY_TARGET_INVALID' });
    expect(
      (
        await db
          .collection('whatsappOutboundJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
  });

  it('persists valid optional fields without undefined values and preserves the provider shape', async () => {
    const s = await setup();
    const id = await s.queue({
      type: 'INTERACTIVE',
      body: 'Choose an action',
      header: undefined,
      footer: undefined,
      action: {
        type: 'LIST',
        buttonText: 'Choose',
        sections: [
          {
            title: undefined,
            rows: [{ id: 'menu:root', title: 'Menu', description: undefined }],
          },
        ],
      },
    });
    await s.worker.run(id);
    expect((await s.job(id)).status).toBe('SUCCEEDED');
    expect(s.sendInteractive).toHaveBeenCalledExactlyOnceWith({
      connection: {
        accessToken: s.data.accessToken,
        phoneNumberId: s.data.phoneNumberId,
      },
      toE164: '+14155550101',
      clientCorrelationId: id,
      body: 'Choose an action',
      action: {
        type: 'LIST',
        buttonText: 'Choose',
        sections: [{ rows: [{ id: 'menu:root', title: 'Menu' }] }],
      },
    });
  });

  it('binds one response to its tenant/source and rejects changed-content replay', async () => {
    const s = await setup(),
      other = await fixture();
    await expect(
      conditionalTransaction(db, (tx) =>
        s.bots.prepare(tx, other.clinicId, s.source.id, reply),
      ),
    ).rejects.toMatchObject({ code: 'AUTOMATION_SOURCE_UNAVAILABLE' });
    const id = await s.queue();
    expect(await s.queue()).toBe(id);
    await expect(
      s.queue({ ...reply, text: 'Changed replay' }),
    ).rejects.toMatchObject({ code: 'AUTOMATION_REPLY_CONFLICT' });
    await expect(
      conditionalTransaction(db, (tx) =>
        s.bots.prepare(tx, other.clinicId, s.source.id, reply),
      ),
    ).rejects.toMatchObject({ code: 'AUTOMATION_REPLY_CONFLICT' });
    expect(
      (await db.collection(`clinics/${other.clinicId}/messages`).get()).empty,
    ).toBe(true);
    expect(
      (
        await db
          .collection(`clinics/${s.c.clinicId}/auditLogs`)
          .where('action', '==', 'AUTOMATION_REPLY_QUEUED')
          .get()
      ).size,
    ).toBe(1);
    await expect(
      s.outbound.queueManual(s.c.actor, s.c.clinicId, s.source.conversationId, {
        text: 'spoof',
        senderType: 'BOT',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CONVERSATION_INPUT' });
    // Settle this test's accepted reply before later recovery sweeps inspect
    // the shared demo database.
    await s.worker.run(id);
    expect((await s.job(id)).status).toBe('SUCCEEDED');
  });

  it('does not publish a reply or source completion when the surrounding domain transaction aborts', async () => {
    const s = await setup();
    await expect(
      conditionalTransaction(db, async (tx) => {
        const plan = await s.bots.prepare(tx, s.c.clinicId, s.source.id, reply);
        plan.apply();
        throw new Error('Synthetic domain rollback');
      }),
    ).rejects.toThrow('Synthetic domain rollback');
    expect((await s.bots.ref(s.source.id).get()).exists).toBe(false);
    expect(
      automationJobSchema.parse(
        (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data(),
      ).status,
    ).toBe('PENDING');
    expect(
      (
        await db
          .collection('whatsappOutboundJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
  });

  it.each([
    'unsigned-routing',
    'unprocessed',
    'wrong-source-message',
    'suppressed',
  ] as const)('requires verified input provenance after %s', async (change) => {
    const s = await setup(),
      ref = db.doc('whatsappWebhookEvents/' + s.source.id);
    if (change === 'unsigned-routing')
      await ref.update({ routingVerified: false });
    if (change === 'unprocessed')
      await ref.update({ processingStatus: 'RECEIVED' });
    if (change === 'wrong-source-message')
      await ref.update({ messageId: randomUUID() });
    if (change === 'suppressed')
      await ref.update({ automationDisposition: 'SUPPRESSED' });
    await expect(s.queue()).rejects.toMatchObject({
      code: 'AUTOMATION_SOURCE_INCONSISTENT',
    });
    expect((await s.bots.ref(s.source.id).get()).exists).toBe(false);
  });

  it.each([
    'takeover',
    'epoch-cycle',
    'plan',
    'clinic',
    'patient',
    'connection',
    'window',
    'future-window',
    'receipt',
  ] as const)('blocks unsent BOT delivery after %s changes', async (change) => {
    const s = await setup(),
      id = await s.queue();
    if (change === 'takeover' || change === 'epoch-cycle') {
      await s.controls.changeMode(
        s.c.actor,
        s.c.clinicId,
        s.source.conversationId,
        'HUMAN',
        {},
      );
      if (change === 'epoch-cycle')
        await s.controls.changeMode(
          s.c.actor,
          s.c.clinicId,
          s.source.conversationId,
          'BOT',
          {},
        );
    }
    if (change === 'plan')
      await db
        .doc('clinics/' + s.c.clinicId)
        .update({ entitlementMode: 'RESTRICTED' });
    if (change === 'clinic')
      await db.doc('clinics/' + s.c.clinicId).update({ status: 'SUSPENDED' });
    if (change === 'patient') {
      const inbound = await s.message(s.source.messageId);
      const conversations = await s.conversation.get();
      expect(inbound.direction).toBe('INBOUND');
      const patientId: unknown = conversations.data()?.patientId;
      if (typeof patientId !== 'string')
        throw new Error('TEST_PATIENT_MISSING');
      await db
        .doc(`clinics/${s.c.clinicId}/patients/${patientId}`)
        .update({ deletedAt: s.now().toISOString() });
    }
    if (change === 'connection')
      await edit(s.c, { businessAccountName: 'Changed connection' });
    if (change === 'window') s.advance(24 * 3600000 + 1000);
    if (change === 'future-window')
      await s.conversation.update({
        lastInboundAt: new Date(s.now().getTime() + 60000).toISOString(),
      });
    if (change === 'receipt')
      await s.bots.ref(s.source.id).update({ sourceMessageId: randomUUID() });
    await s.worker.run(id);
    expect(await s.job(id)).toMatchObject({
      status: 'FAILED',
      attempts: 0,
      workPending: false,
    });
    expect(s.sendText).not.toHaveBeenCalled();
  });

  it('does not revive an old input when a new inbound message opens a new service window', async () => {
    const s = await setup(),
      id = await s.queue();
    s.advance(25 * 3600000);
    await s.ingest('wamid.new-window.' + randomUUID());
    await s.worker.run(id);
    expect(await s.job(id)).toMatchObject({
      status: 'FAILED',
      failureCode: 'MESSAGING_WINDOW_CLOSED',
    });
    expect(s.sendText).not.toHaveBeenCalled();
  });

  it('does not revive an unsent reply cancelled by entitlement reconciliation when the plan is restored', async () => {
    const s = await setup(),
      id = await s.queue();
    await db
      .doc('clinics/' + s.c.clinicId)
      .update({ entitlementMode: 'RESTRICTED' });
    await db.doc('entitlementReconciliations/' + s.c.clinicId).set({
      clinicId: s.c.clinicId,
      revision: randomUUID(),
      status: 'PENDING',
      processedCount: 0,
    });
    await new EntitlementReconciliationService(
      db,
      new FirebaseEntitlementService(db),
    ).run(s.c.clinicId);
    expect((await s.message(id)).status).toBe('FAILED');
    await db
      .doc('clinics/' + s.c.clinicId)
      .update({ entitlementMode: 'LEGACY_FULL_ACCESS' });
    await s.worker.run(id);
    expect(await s.job(id)).toMatchObject({
      status: 'FAILED',
      workPending: false,
      failureCode: 'PLAN_FEATURE_NOT_AVAILABLE',
    });
    expect(s.sendText).not.toHaveBeenCalled();
    await db.doc('entitlementReconciliations/' + s.c.clinicId).delete();
  });

  it('commits one response and sends once across independent concurrent clients', async () => {
    const s = await setup();
    const connections = new FirebaseWhatsAppConnectionService(
      secondDb,
      secondAccess,
      vault,
      null,
      s.now,
      appId,
    );
    const bots = new FirebaseBotReplyService(
      secondDb,
      connections,
      appId,
      true,
      s.now,
    );
    const ids = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        conditionalTransaction(i % 2 ? secondDb : db, async (tx) => {
          const plan = await (i % 2 ? bots : s.bots).prepare(
            tx,
            s.c.clinicId,
            s.source.id,
            reply,
          );
          plan.apply();
          return plan.id;
        }),
      ),
    );
    const first = ids[0];
    if (!first) throw new Error('TEST_RESPONSE_MISSING');
    expect(new Set(ids).size).toBe(1);
    const second = new FirebaseOutboundWorker(
      new FirebaseOutboundService(
        secondDb,
        secondAccess,
        connections,
        appId,
        true,
        s.now,
        undefined,
        bots,
      ),
      { sendText: s.sendText, sendInteractive: s.sendInteractive },
    );
    await Promise.all([s.worker.run(first), second.run(first)]);
    expect(s.sendText).toHaveBeenCalledTimes(1);
  }, 120000);

  it('retries known rejections but quarantines an ambiguous provider effect', async () => {
    const s = await setup(),
      id = await s.queue();
    s.sendText.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rejection',
        true,
        {
          httpStatus: 429,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 10,
        },
      ),
    );
    await s.worker.run(id);
    expect((await s.job(id)).status).toBe('PENDING');
    s.advance(11000);
    s.sendText.mockRejectedValueOnce(new Error('Synthetic unknown effect'));
    await s.worker.run(id);
    await s.worker.drain();
    expect(await s.job(id)).toMatchObject({
      status: 'UNCERTAIN',
      attempts: 2,
      reviewRequired: true,
    });
    expect(s.sendText).toHaveBeenCalledTimes(2);
  });

  it('recovers a journaled acknowledgement after takeover without another transport call', async () => {
    const s = await setup(),
      id = await s.queue();
    const projection = vi
      .spyOn(s.worker, 'project')
      .mockRejectedValueOnce(new Error('Synthetic projection outage'));
    await expect(s.worker.run(id)).rejects.toThrow(
      'Synthetic projection outage',
    );
    expect((await s.job(id)).status).toBe('CONFIRMED');
    await s.controls.changeMode(
      s.c.actor,
      s.c.clinicId,
      s.source.conversationId,
      'HUMAN',
      {},
    );
    await s.worker.run(id);
    projection.mockRestore();
    expect(await s.job(id)).toMatchObject({
      status: 'SUCCEEDED',
      reviewRequired: true,
    });
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it('settles a signed uncertain BOT delivery after phone replacement and keeps READ monotonic', async () => {
    const s = await setup(),
      id = await s.queue();
    s.sendText.mockRejectedValueOnce(new Error('Synthetic uncertain BOT send'));
    await s.worker.run(id);
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    const providerId = 'wamid.bot-receipt.' + randomUUID();
    const receive = async (status: string, correlated: boolean) => {
      const raw = Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    metadata: { phone_number_id: s.data.phoneNumberId },
                    statuses: [
                      {
                        id: providerId,
                        recipient_id: '14155550101',
                        timestamp: String(Math.floor(s.now().getTime() / 1000)),
                        status,
                        ...(correlated ? { biz_opaque_callback_data: id } : {}),
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      );
      const result = await s.webhooks.ingest(raw, s.sign(raw));
      const rows = await db
        .collection('whatsappWebhookEvents')
        .where('clinicId', '==', s.c.clinicId)
        .get();
      for (const row of rows.docs) await s.processor.run(row.id);
      return result;
    };
    await receive('read', true);
    expect(await s.job(id)).toMatchObject({
      status: 'SUCCEEDED',
      providerMessageId: providerId,
    });
    expect(await s.message(id)).toMatchObject({
      status: 'READ',
      senderType: 'BOT',
      sentByUserId: null,
    });
    expect((await receive('read', true)).duplicateCount).toBe(1);
    await receive('sent', false);
    await s.worker.drain();
    expect((await s.message(id)).status).toBe('READ');
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });
});
