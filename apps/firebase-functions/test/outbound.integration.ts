import { createHmac, randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import {
  createConversationContext,
  queuedManualMessageSchema,
} from '@clinic/contracts';
import { MessagingProviderError, type SendTextInput } from '@clinic/whatsapp';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseConversationControlService } from '../src/whatsapp/conversation-control.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import {
  nativeConversationSchema,
  nativeMessageSchema,
  processingLaneSchema,
  scopedMessageKey,
} from '../src/whatsapp/message-records.js';
import { FirebaseWhatsAppWebhookService } from '../src/whatsapp/webhook.service.js';
import { FirebaseWebhookDestinationResolver } from '../src/whatsapp/webhook-destination.js';
import { FirebaseDeliveryRoutingRecovery } from '../src/whatsapp/delivery-routing-recovery.service.js';
import { webhookMetadataSchema } from '../src/whatsapp/webhook-records.js';
import {
  deliveryRouteKey,
  deliveryRouteSchema,
  deliveryIdentityFromJob,
} from '../src/whatsapp/delivery-identity.js';
import { outboundJobSchema } from '../src/whatsapp/outbound-records.js';
import {
  nativePatientSchema,
  patientPhoneKey,
} from '../src/patients/patient-records.js';
import { FirebaseMessageProjectionService } from '../src/whatsapp/message-projection.service.js';
import { FirebaseWebhookProcessor } from '../src/whatsapp/webhook-processor.service.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  fixture,
  input,
  edit,
  vault,
  authProvider,
  stored,
} from './helpers/whatsapp-fixture.js';

const appId = '123456789';
async function setup() {
  let clock = Date.now();
  const now = () => new Date(clock),
    c = await fixture();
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
  const patient = await new FirebasePatientsService(db, access, now).create(
    c.actor,
    c.clinicId,
    { name: 'Synthetic patient', whatsappE164: '+14155550101' },
  );
  const id = randomUUID(),
    conversationRef = db.doc(`clinics/${c.clinicId}/conversations/${id}`);
  await conversationRef.create(
    nativeConversationSchema.parse({
      id,
      clinicId: c.clinicId,
      patientId: patient.id,
      whatsappPhoneNumberId: data.phoneNumberId,
      revision: randomUUID(),
      botContextJson: createConversationContext(now()),
      mode: 'BOT',
      status: 'OPEN',
      botState: 'ROOT_MENU',
      assignedUserId: null,
      handoffRequestedAt: null,
      takenOverAt: null,
      takenOverByUserId: null,
      lastInboundAt: now().toISOString(),
      lastOutboundAt: null,
      lastMessageAt: null,
      lastMessageId: null,
      lastMessageCreatedAt: null,
      unreadCount: 3,
      createdAt: now().toISOString(),
      updatedAt: now().toISOString(),
    }),
  );
  const controls = new FirebaseConversationControlService(db, access, now);
  await controls.changeMode(c.actor, c.clinicId, id, 'HUMAN', {});
  const service = new FirebaseOutboundService(
    db,
    access,
    connections,
    appId,
    true,
    now,
  );
  const sendText = vi
    .fn<(arg: SendTextInput) => Promise<{ providerMessageId: string }>>()
    .mockResolvedValue({ providerMessageId: 'wamid.' + randomUUID() });
  const worker = new FirebaseOutboundWorker(service, { sendText });
  return {
    c,
    id,
    data,
    now,
    controls,
    connections,
    conversationRef,
    patient,
    service,
    worker,
    sendText,
    advance: (ms: number) => {
      clock += ms;
    },
    queue: (key?: string) =>
      service.queueManual(
        c.actor,
        c.clinicId,
        id,
        { text: ' A real queued reply ' },
        key,
      ),
    job: async (messageId: string) =>
      (await db.doc('whatsappOutboundJobs/' + messageId).get()).data(),
    message: async (messageId: string) =>
      (
        await db.doc(`clinics/${c.clinicId}/messages/${messageId}`).get()
      ).data(),
  };
}

type OutboundSetup = Awaited<ReturnType<typeof setup>>;
function deliverySetup(s: OutboundSetup) {
  const config = { appId, appSecret: 'synthetic-retired-phone-secret' };
  const webhooks = new FirebaseWhatsAppWebhookService(
    db,
    s.connections,
    vault,
    config,
    s.now,
  );
  const second = new FirebaseWhatsAppWebhookService(
    secondDb,
    new FirebaseWhatsAppConnectionService(
      secondDb,
      secondAccess,
      vault,
      null,
      s.now,
      appId,
    ),
    vault,
    config,
    s.now,
  );
  const processor = new FirebaseWebhookProcessor(
    db,
    access,
    new FirebaseMessageProjectionService(
      db,
      s.connections,
      new FirebaseEntitlementService(db),
      appId,
      s.now,
    ),
    s.now,
  );
  return {
    webhooks,
    second,
    processor,
    recovery: new FirebaseDeliveryRoutingRecovery(db, s.now),
    config,
    sign: (raw: Buffer) =>
      'sha256=' +
      createHmac('sha256', config.appSecret).update(raw).digest('hex'),
    process: async (clinicId = s.c.clinicId) => {
      const rows = await db
        .collection('whatsappWebhookEvents')
        .where('clinicId', '==', clinicId)
        .get();
      for (const row of rows.docs) await processor.run(row.id);
      return rows.docs.map((row) => webhookMetadataSchema.parse(row.data()));
    },
  };
}
function deliveryBody(
  s: OutboundSetup,
  providerId: string,
  correlation?: string,
  options: {
    phone?: string;
    peer?: string;
    status?: string;
    inbound?: boolean;
  } = {},
) {
  return Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: {
                  phone_number_id: options.phone ?? s.data.phoneNumberId,
                },
                statuses: [
                  {
                    id: providerId,
                    recipient_id: options.peer ?? '14155550101',
                    timestamp: String(Math.floor(s.now().getTime() / 1000)),
                    status: options.status ?? 'read',
                    ...(correlation
                      ? { biz_opaque_callback_data: correlation }
                      : {}),
                  },
                ],
                ...(options.inbound
                  ? {
                      messages: [
                        {
                          id: 'wamid.inbound.' + randomUUID(),
                          from: '14155550102',
                          timestamp: String(
                            Math.floor(s.now().getTime() / 1000),
                          ),
                          type: 'text',
                          text: { body: 'synthetic new owner enquiry' },
                        },
                      ],
                    }
                  : {}),
              },
            },
          ],
        },
      ],
    }),
  );
}
async function providerIdFor(s: OutboundSetup, id: string) {
  const row = nativeMessageSchema.parse(await s.message(id));
  if (!row.providerMessageId)
    throw new Error('Missing provider acknowledgement');
  return row.providerMessageId;
}

async function pendingTransfer(s: OutboundSetup, id: string) {
  let finish!: (value: { providerMessageId: string }) => void;
  let began!: () => void;
  const started = new Promise<void>((resolve) => {
    began = resolve;
  });
  s.sendText.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
        began();
      }),
  );
  const sending = s.worker.run(id);
  await started;
  await s.connections.save(s.c.actor, s.c.clinicId, input());
  const next = await fixture();
  await s.connections.save(
    next.actor,
    next.clinicId,
    input({ phoneNumberId: s.data.phoneNumberId }),
  );
  return { sending, finish, next };
}
async function provisionalReceipt(clinicId: string) {
  const rows = await db
    .collection('whatsappWebhookEvents')
    .where('clinicId', '==', clinicId)
    .get();
  const doc = rows.docs[0];
  if (!doc) throw new Error('Missing provisional receipt');
  return { ref: doc.ref, data: webhookMetadataSchema.parse(doc.data()) };
}

describe('native historical delivery ownership', () => {
  it('projects provider-only delivery from a captured fact before the local provider-ID alias exists', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    const pending = await pendingTransfer(s, queued.id),
      providerId = 'wamid.capture-only.' + randomUUID();
    const spy = vi
      .spyOn(s.worker, 'project')
      .mockRejectedValueOnce(new Error('synthetic projection crash'));
    pending.finish({ providerMessageId: providerId });
    try {
      await expect(pending.sending).rejects.toThrow(
        'synthetic projection crash',
      );
    } finally {
      spy.mockRestore();
    }
    expect(await s.job(queued.id)).toMatchObject({ status: 'CONFIRMED' });
    expect(await s.message(queued.id)).toMatchObject({
      providerMessageId: null,
      outboundSendState: 'SENDING',
    });
    const raw = deliveryBody(s, providerId);
    await h.webhooks.ingest(raw, h.sign(raw));
    await h.process();
    expect(await s.message(queued.id)).toMatchObject({
      status: 'READ',
      providerMessageId: providerId,
    });
    expect(await s.job(queued.id)).toMatchObject({ status: 'SUCCEEDED' });
    await s.worker.run(queued.id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it.each([1, 5])(
    'recovers provisional delivery after %i failed lookups when the send response confirms ownership',
    async (attempts) => {
      const s = await setup(),
        queued = await s.queue(),
        h = deliverySetup(s);
      const pending = await pendingTransfer(s, queued.id),
        providerId = 'wamid.early.' + randomUUID();
      const raw = deliveryBody(s, providerId);
      await h.webhooks.ingest(raw, h.sign(raw));
      const receipt = await provisionalReceipt(pending.next.clinicId);
      expect(receipt.data).toMatchObject({ routingVerified: false });
      // An unverified temporary clinic disappearing must not discard another
      // clinic's signed delivery before its real owner becomes known.
      if (attempts === 1)
        await db.doc('clinics/' + pending.next.clinicId).delete();
      for (let i = 0; i < attempts; i++) {
        await h.processor.run(receipt.data.id);
        s.advance(1000000);
      }
      expect((await receipt.ref.get()).data()).toMatchObject({
        failureCode: 'OUTBOUND_MESSAGE_NOT_FOUND',
        attempts,
        workPending: attempts < 5,
      });
      pending.finish({ providerMessageId: providerId });
      await pending.sending;
      const key = deliveryRouteKey(appId, s.data.phoneNumberId, providerId);
      await h.recovery.run(key);
      const repaired = webhookMetadataSchema.parse(
        (await receipt.ref.get()).data(),
      );
      expect(repaired).toMatchObject({
        clinicId: s.c.clinicId,
        routingVerified: true,
        processingStatus: 'RECEIVED',
        attempts,
        workPending: true,
        payloadHash: receipt.data.payloadHash,
        payloadJson: receipt.data.payloadJson,
        createdAt: receipt.data.createdAt,
      });
      await h.processor.run(repaired.id);
      expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
      expect(
        (await db.collection(`clinics/${pending.next.clinicId}/messages`).get())
          .empty,
      ).toBe(true);
      expect(s.sendText).toHaveBeenCalledTimes(1);
      expect((await h.webhooks.ingest(raw, h.sign(raw))).duplicateCount).toBe(
        1,
      );
      expect(
        (
          await db
            .collection(`clinics/${s.c.clinicId}/auditLogs`)
            .where('action', '==', 'WHATSAPP_DELIVERY_OWNER_RESOLVED')
            .get()
        ).size,
      ).toBe(1);
    },
  );

  it('defers a provisional active receipt lease then safely releases only that expired lane', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    const pending = await pendingTransfer(s, queued.id),
      providerId = 'wamid.leased.' + randomUUID();
    const raw = deliveryBody(s, providerId);
    await h.webhooks.ingest(raw, h.sign(raw));
    const receipt = await provisionalReceipt(pending.next.clinicId),
      lease = randomUUID(),
      until = new Date(s.now().getTime() + 120000).toISOString();
    const laneKey = receipt.data.processingLane;
    if (!laneKey) throw new Error('Missing processing lane');
    const lane = db.doc('whatsappProcessingLanes/' + laneKey),
      batch = db.batch();
    batch.update(receipt.ref, {
      processingStatus: 'PROCESSING',
      attempts: 1,
      leaseId: lease,
      leaseUntil: until,
      nextAttemptAt: until,
    });
    batch.set(
      lane,
      processingLaneSchema.parse({
        clinicId: pending.next.clinicId,
        phoneNumberId: s.data.phoneNumberId,
        ownerEventId: receipt.data.id,
        leaseId: lease,
        leaseUntil: until,
      }),
    );
    await batch.commit();
    pending.finish({ providerMessageId: providerId });
    await pending.sending;
    const key = deliveryRouteKey(appId, s.data.phoneNumberId, providerId);
    await h.recovery.run(key);
    expect((await receipt.ref.get()).data()).toMatchObject({
      clinicId: pending.next.clinicId,
      processingStatus: 'PROCESSING',
      leaseId: lease,
    });
    s.advance(121000);
    await h.recovery.run(key);
    expect((await lane.get()).data()).toMatchObject({
      ownerEventId: null,
      leaseId: null,
    });
    expect((await receipt.ref.get()).data()).toMatchObject({
      clinicId: s.c.clinicId,
      routingVerified: true,
      leaseId: null,
    });
    await h.processor.run(receipt.data.id);
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
  });

  it('recovers an abandoned ownership-recovery lease through the due-work sweep', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    const pending = await pendingTransfer(s, queued.id),
      providerId = 'wamid.recovery.' + randomUUID();
    const raw = deliveryBody(s, providerId);
    await h.webhooks.ingest(raw, h.sign(raw));
    const receipt = await provisionalReceipt(pending.next.clinicId);
    pending.finish({ providerMessageId: providerId });
    await pending.sending;
    const key = deliveryRouteKey(appId, s.data.phoneNumberId, providerId),
      routeRef = db.doc('whatsappDeliveryRoutes/' + key),
      until = new Date(s.now().getTime() + 120000).toISOString();
    await routeRef.update({
      recoveryLeaseId: randomUUID(),
      recoveryLeaseUntil: until,
      nextRecoveryAt: until,
    });
    await h.recovery.run(key);
    expect((await receipt.ref.get()).data()?.clinicId).toBe(
      pending.next.clinicId,
    );
    s.advance(121000);
    await h.recovery.drain();
    expect((await receipt.ref.get()).data()).toMatchObject({
      clinicId: s.c.clinicId,
      routingVerified: true,
    });
    expect((await routeRef.get()).data()).toMatchObject({
      recoveryPending: false,
      recoveryLeaseId: null,
    });
    await h.processor.run(receipt.data.id);
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
  });

  it('revalidates a missing ownership claim when the send response arrives during intake', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    const pending = await pendingTransfer(s, queued.id),
      providerId = 'wamid.intake-race.' + randomUUID();
    const raw = deliveryBody(s, providerId),
      resolver = new FirebaseWebhookDestinationResolver(db, s.connections),
      original = resolver.resolve.bind(resolver);
    const spy = vi
      .spyOn(FirebaseWebhookDestinationResolver.prototype, 'resolve')
      .mockImplementationOnce(async (...args) => {
        const dest = await original(...args);
        pending.finish({ providerMessageId: providerId });
        await pending.sending;
        return dest;
      });
    try {
      await h.webhooks.ingest(raw, h.sign(raw));
    } finally {
      spy.mockRestore();
    }
    expect(
      (
        await db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', pending.next.clinicId)
          .get()
      ).empty,
    ).toBe(true);
    const receipt = await provisionalReceipt(s.c.clinicId);
    expect(receipt.data.routingVerified).toBe(true);
    await h.processor.run(receipt.data.id);
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
  });

  it('accepts the maximum 100 correlated deliveries across 25 clinics within the commit bound', async () => {
    const s = await setup(),
      first = await s.queue(),
      h = deliverySetup(s);
    await s.worker.run(first.id);
    const sourceMessage = nativeMessageSchema.parse(await s.message(first.id));
    const sourceJob = outboundJobSchema.parse(await s.job(first.id));
    const sourceConversation = nativeConversationSchema.parse(
      (await s.conversationRef.get()).data(),
    );
    const sourcePatient = nativePatientSchema.parse(
      (
        await db.doc(`clinics/${s.c.clinicId}/patients/${s.patient.id}`).get()
      ).data(),
    );
    const groups = [{ c: s.c, connection: await stored(s.c) }];
    for (let i = 1; i < 25; i++) {
      const c = await fixture();
      await s.connections.save(c.actor, c.clinicId, input());
      groups.push({ c, connection: await stored(c) });
    }
    // Only test data is seeded here; the production path under test is the
    // real signed intake and its complete conditional ownership/read fence.
    const seed = db.batch();
    const entry = groups.map(({ c, connection }) => {
      const isSource = c.clinicId === s.c.clinicId;
      const patientId = isSource ? s.patient.id : randomUUID();
      const conversationId = isSource ? s.id : randomUUID();
      if (!isSource) {
        seed.create(
          db.doc(`clinics/${c.clinicId}/patients/${patientId}`),
          nativePatientSchema.parse({
            ...sourcePatient,
            id: patientId,
            clinicId: c.clinicId,
          }),
        );
        seed.create(
          db.doc(
            `clinics/${c.clinicId}/patientPhones/${patientPhoneKey(sourcePatient.whatsappE164)}`,
          ),
          { clinicId: c.clinicId, patientId },
        );
      }
      const messageIds = Array.from({ length: 4 }, () => randomUUID());
      seed.set(
        db.doc(`clinics/${c.clinicId}/conversations/${conversationId}`),
        nativeConversationSchema.parse({
          ...sourceConversation,
          id: conversationId,
          clinicId: c.clinicId,
          patientId,
          whatsappPhoneNumberId: connection.phoneNumberId,
          takenOverByUserId: c.uid,
          lastMessageId: [...messageIds].sort().at(-1),
          lastMessageCreatedAt: sourceMessage.createdAt,
        }),
      );
      seed.set(
        db.doc(
          `clinics/${c.clinicId}/conversationKeys/${scopedMessageKey(patientId, connection.phoneNumberId)}`,
        ),
        {
          clinicId: c.clinicId,
          patientId,
          phoneNumberId: connection.phoneNumberId,
          conversationId,
        },
      );
      const statuses = messageIds.map((id) => {
        const providerId = 'wamid.capacity.' + randomUUID();
        const job = outboundJobSchema.parse({
          ...sourceJob,
          id,
          clinicId: c.clinicId,
          conversationId,
          connectionId: connection.id,
          connectionRevision: connection.revision,
          phoneNumberId: connection.phoneNumberId,
          providerMessageId: providerId,
          actor: {
            uid: c.uid,
            userId: c.actor.user.id,
            sessionId: c.sid,
            issuedAt: c.actor.issuedAt,
          },
        });
        seed.create(db.doc('whatsappOutboundJobs/' + id), job);
        seed.create(
          db.doc(`clinics/${c.clinicId}/messages/${id}`),
          nativeMessageSchema.parse({
            ...sourceMessage,
            id,
            outboundJobId: id,
            clinicId: c.clinicId,
            conversationId,
            connectionId: connection.id,
            phoneNumberId: connection.phoneNumberId,
            providerMessageId: providerId,
            sentByUserId: c.actor.user.id,
          }),
        );
        seed.create(
          db.doc(
            'whatsappDeliveryRoutes/' +
              deliveryRouteKey(appId, connection.phoneNumberId, providerId),
          ),
          deliveryRouteSchema.parse({
            ...deliveryIdentityFromJob(job),
            providerMessageId: providerId,
            conflicted: false,
          }),
        );
        seed.create(
          db.doc(
            `clinics/${c.clinicId}/messageProviderClaims/${scopedMessageKey(providerId)}`,
          ),
          {
            clinicId: c.clinicId,
            messageId: id,
            conversationId,
            connectionId: connection.id,
            phoneNumberId: connection.phoneNumberId,
            direction: 'OUTBOUND',
          },
        );
        return {
          id: providerId,
          recipient_id: job.peerE164.slice(1),
          timestamp: String(Math.floor(s.now().getTime() / 1000)),
          status: 'read',
          biz_opaque_callback_data: id,
        };
      });
      return {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: connection.phoneNumberId },
              statuses,
            },
          },
        ],
      };
    });
    await seed.commit();
    const raw = Buffer.from(
      JSON.stringify({ object: 'whatsapp_business_account', entry }),
    );
    const invalidEntry = structuredClone(entry);
    const lastStatus = invalidEntry.at(-1)?.changes[0]?.value.statuses.at(-1);
    if (!lastStatus) throw new Error('TEST_DELIVERY_REQUIRED');
    lastStatus.recipient_id = '14155559999';
    const invalidRaw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: invalidEntry,
      }),
    );
    await expect(
      h.webhooks.ingest(invalidRaw, h.sign(invalidRaw)),
    ).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_PAYLOAD' });
    for (const { c, connection } of groups) {
      expect(
        (
          await db
            .collection('whatsappWebhookEvents')
            .where('clinicId', '==', c.clinicId)
            .get()
        ).size,
      ).toBe(0);
      expect(
        (await s.connections.ref(c.clinicId).get()).data()?.lastWebhookAt,
      ).toEqual(connection.lastWebhookAt);
    }
    expect(await h.webhooks.ingest(raw, h.sign(raw))).toMatchObject({
      accepted: true,
      enqueuedCount: 100,
      duplicateCount: 0,
    });
    for (const { c } of groups)
      expect(
        (
          await db
            .collection('whatsappWebhookEvents')
            .where('clinicId', '==', c.clinicId)
            .get()
        ).size,
      ).toBe(4);
    expect(await h.webhooks.ingest(raw, h.sign(raw))).toMatchObject({
      enqueuedCount: 0,
      duplicateCount: 100,
    });
  }, 120000);

  it('routes late provider-only delivery to the original clinic after its phone is retired', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    await s.worker.run(queued.id);
    const providerId = await providerIdFor(s, queued.id);
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    const before = await stored(s.c);
    const raw = deliveryBody(s, providerId);
    expect((await h.webhooks.ingest(raw, h.sign(raw))).enqueuedCount).toBe(1);
    const receipts = await h.process();
    expect(receipts[0]).toMatchObject({
      clinicId: s.c.clinicId,
      connectionId: nativeMessageSchema.parse(await s.message(queued.id))
        .connectionId,
    });
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
    expect((await s.connections.ref(s.c.clinicId).get()).data()).toMatchObject({
      lastWebhookAt: before.lastWebhookAt,
      lastSuccessfulOutboundAt: before.lastSuccessfulOutboundAt,
    });
  });

  it('routes mixed same-phone delivery and new inbound to different clinics after reassignment', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s),
      next = await fixture();
    await s.worker.run(queued.id);
    const providerId = await providerIdFor(s, queued.id);
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    await s.connections.save(
      next.actor,
      next.clinicId,
      input({ phoneNumberId: s.data.phoneNumberId }),
    );
    const raw = deliveryBody(s, providerId, undefined, { inbound: true });
    expect((await h.webhooks.ingest(raw, h.sign(raw))).enqueuedCount).toBe(2);
    const oldReceipts = await h.process(),
      newReceipts = await h.process(next.clinicId);
    expect(oldReceipts).toHaveLength(1);
    expect(newReceipts).toHaveLength(1);
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
    const newMessages = await db
      .collection(`clinics/${next.clinicId}/messages`)
      .get();
    expect(newMessages.size).toBe(1);
    expect(
      nativeMessageSchema.parse(newMessages.docs[0]?.data()),
    ).toMatchObject({
      direction: 'INBOUND',
      textBody: 'synthetic new owner enquiry',
    });
  });

  it('settles uncertain delivery by owned correlation before any provider-ID route exists', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    s.sendText.mockRejectedValue(new Error('synthetic request timeout'));
    await s.worker.run(queued.id);
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    const providerId = 'wamid.uncertain.' + randomUUID(),
      raw = deliveryBody(s, providerId, queued.id);
    await h.webhooks.ingest(raw, h.sign(raw));
    await h.process();
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      workPending: false,
    });
    expect(await s.message(queued.id)).toMatchObject({
      status: 'READ',
      providerMessageId: providerId,
    });
    const index = await db
      .doc(
        'whatsappDeliveryRoutes/' +
          deliveryRouteKey(appId, s.data.phoneNumberId, providerId),
      )
      .get();
    expect(index.data()).toMatchObject({
      clinicId: s.c.clinicId,
      messageId: queued.id,
    });
    s.advance(1000);
    const delayed = deliveryBody(s, providerId, undefined, { status: 'sent' });
    await h.webhooks.ingest(delayed, h.sign(delayed));
    await h.process();
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
  });

  it('fences number replacement during intake without marking the new number healthy', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    await s.worker.run(queued.id);
    const providerId = await providerIdFor(s, queued.id),
      raw = deliveryBody(s, providerId);
    const resolver = new FirebaseWebhookDestinationResolver(db, s.connections);
    const original = resolver.resolve.bind(resolver);
    const spy = vi
      .spyOn(FirebaseWebhookDestinationResolver.prototype, 'resolve')
      .mockImplementationOnce(async (...args) => {
        const dest = await original(...args);
        await s.connections.save(s.c.actor, s.c.clinicId, input());
        return dest;
      });
    try {
      await h.webhooks.ingest(raw, h.sign(raw));
    } finally {
      spy.mockRestore();
    }
    await h.process();
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
    expect(
      (await s.connections.ref(s.c.clinicId).get()).data()?.lastWebhookAt,
    ).toBeNull();
  });

  it('deduplicates 100 late receipts across independent clients and survives message retention', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    await s.worker.run(queued.id);
    const providerId = await providerIdFor(s, queued.id),
      raw = deliveryBody(s, providerId);
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? h.second : h.webhooks).ingest(raw, h.sign(raw)),
      ),
    );
    expect(results.reduce((n, r) => n + r.enqueuedCount, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.duplicateCount, 0)).toBe(99);
    await h.process();
    await db.doc(`clinics/${s.c.clinicId}/messages/${queued.id}`).delete();
    expect((await h.webhooks.ingest(raw, h.sign(raw))).duplicateCount).toBe(1);
    expect(
      (await db.doc(`clinics/${s.c.clinicId}/messages/${queued.id}`).get())
        .exists,
    ).toBe(false);
  }, 120000);

  it.each(['peer', 'phone', 'correlation', 'app'] as const)(
    'rejects a historical %s mismatch without cross-tenant effects',
    async (mismatch) => {
      const s = await setup(),
        queued = await s.queue(),
        h = deliverySetup(s);
      await s.worker.run(queued.id);
      const providerId = await providerIdFor(s, queued.id);
      await s.connections.save(s.c.actor, s.c.clinicId, input());
      const raw = deliveryBody(
        s,
        providerId,
        mismatch === 'correlation' ? randomUUID() : queued.id,
        {
          ...(mismatch === 'peer' ? { peer: '14155550199' } : {}),
          ...(mismatch === 'phone' ? { phone: '999999999' } : {}),
        },
      );
      const receiver =
        mismatch === 'app'
          ? new FirebaseWhatsAppWebhookService(
              db,
              s.connections,
              vault,
              { ...h.config, appId: '987654321' },
              s.now,
            )
          : h.webhooks;
      await expect(receiver.ingest(raw, h.sign(raw))).rejects.toMatchObject({
        status: 400,
      });
      expect(
        (
          await db
            .collection('whatsappWebhookEvents')
            .where('clinicId', '==', s.c.clinicId)
            .get()
        ).empty,
      ).toBe(true);
      expect(await s.message(queued.id)).toMatchObject({ status: 'SENT' });
    },
  );

  it('rejects correlation for a message that has never started dispatch', async () => {
    const s = await setup(),
      queued = await s.queue(),
      h = deliverySetup(s);
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    const raw = deliveryBody(s, 'wamid.forged.' + randomUUID(), queued.id);
    await expect(h.webhooks.ingest(raw, h.sign(raw))).rejects.toMatchObject({
      status: 400,
    });
    expect(await s.job(queued.id)).toMatchObject({
      status: 'PENDING',
      attempts: 0,
    });
  });
});

describe('native durable manual outbound', () => {
  it('fences takeover and send authorization when permission or mode changes before commit', async () => {
    const s = await setup(),
      queued = await s.queue();
    const original = s.service.authorize.bind(s.service);
    const spy = vi
      .spyOn(s.service, 'authorize')
      .mockImplementationOnce(async (...args) => {
        const result = await original(...args);
        await s.controls.changeMode(s.c.actor, s.c.clinicId, s.id, 'BOT', {});
        return result;
      });
    try {
      await s.worker.run(queued.id);
    } finally {
      spy.mockRestore();
    }
    expect(s.sendText).not.toHaveBeenCalled();
    expect(await s.job(queued.id)).toMatchObject({
      status: 'FAILED',
      failureCode: 'CONVERSATION_MODE_CHANGED',
    });
    const epoch = nativeConversationSchema.parse(
      (await s.conversationRef.get()).data(),
    ).automationEpoch;
    const authorize = access.clinic.bind(access);
    const revoked = vi
      .spyOn(access, 'clinic')
      .mockImplementationOnce(async (...args) => {
        const result = await authorize(...args);
        await db
          .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
          .update({ role: 'DOCTOR' });
        return result;
      });
    try {
      await expect(
        s.controls.changeMode(s.c.actor, s.c.clinicId, s.id, 'HUMAN', {}),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      revoked.mockRestore();
    }
    expect((await s.conversationRef.get()).data()).toMatchObject({
      mode: 'BOT',
      automationEpoch: epoch,
    });
  });

  it('retains a real provider acknowledgement after authority is revoked during the request', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendText.mockImplementation(async () => {
      await db
        .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
        .update({ role: 'DOCTOR' });
      return { providerMessageId: 'wamid.revoked.' + randomUUID() };
    });
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      reviewRequired: true,
    });
    expect(await s.message(queued.id)).toMatchObject({
      status: 'SENT',
      outboundSendState: 'ACKNOWLEDGED',
    });
  });

  it('atomically limits fresh replies while allowing exact idempotent replays', async () => {
    const s = await setup(),
      key = randomUUID();
    const queued = await s.queue(key);
    await db
      .doc(
        `clinics/${s.c.clinicId}/outboundRateLimits/${scopedMessageKey(s.c.uid)}`,
      )
      .set({ bucket: Math.floor(s.now().getTime() / 60000), count: 59 });
    const results = await Promise.allSettled([s.queue(), s.queue()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: { code: 'RATE_LIMITED' },
    });
    expect(await s.queue(key)).toEqual(queued);
    const acceptedIds = [
      queued.id,
      ...results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value.id] : [],
      ),
    ].sort();
    expect((await s.conversationRef.get()).data()?.lastMessageId).toBe(
      acceptedIds.at(-1),
    );
    await expect(
      s.service.queueManual(s.c.actor, s.c.clinicId, s.id, {
        text: 'reply',
        senderType: 'SYSTEM',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('100 concurrent retries stage one audited message and 100 independent workers dispatch once', async () => {
    const s = await setup(),
      key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 100 }, () => s.queue(key)),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    const first = results[0];
    if (!first) throw new Error('Missing queued result');
    const id = first.id;
    const second = new FirebaseOutboundWorker(
      new FirebaseOutboundService(
        secondDb,
        secondAccess,
        new FirebaseWhatsAppConnectionService(
          secondDb,
          secondAccess,
          vault,
          null,
          s.now,
          appId,
        ),
        appId,
        true,
        s.now,
      ),
      { sendText: s.sendText },
    );
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? second : s.worker).run(id),
      ),
    );
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect(s.sendText.mock.calls[0]?.[0]).toMatchObject({
      text: 'A real queued reply',
      toE164: '+14155550101',
      clientCorrelationId: id,
    });
    expect(await s.job(id)).toMatchObject({ status: 'SUCCEEDED', attempts: 1 });
    expect(await s.message(id)).toMatchObject({
      status: 'SENT',
      outboundSendState: 'ACKNOWLEDGED',
      sentByUserId: s.c.uid,
    });
    const audits = await db
      .collection(`clinics/${s.c.clinicId}/auditLogs`)
      .where('action', '==', 'CONVERSATION_MANUAL_MESSAGE_QUEUED')
      .get();
    expect(audits.size).toBe(1);
    expect(
      (
        await db
          .collection('whatsappDeliveryEvents')
          .where('messageId', '==', id)
          .get()
      ).size,
    ).toBe(1);
    await expect(
      s.service.queueManual(
        s.c.actor,
        s.c.clinicId,
        s.id,
        { text: 'different' },
        key,
      ),
    ).rejects.toMatchObject({ code: 'OUTBOUND_IDEMPOTENCY_CONFLICT' });
  }, 120000);

  it.each([
    'role',
    'session',
    'plan',
    'patient',
    'connection',
    'mode',
  ] as const)('blocks dispatch after %s changes', async (kind) => {
    const s = await setup(),
      queued = await s.queue();
    if (kind === 'role')
      await db
        .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
        .update({ role: 'DOCTOR' });
    if (kind === 'session')
      await db
        .doc('authSessions/' + s.c.sid)
        .update({ revokedAt: s.now().toISOString() });
    if (kind === 'plan')
      await db
        .doc('clinics/' + s.c.clinicId)
        .update({ entitlementMode: 'RESTRICTED' });
    if (kind === 'patient')
      await db
        .doc(`clinics/${s.c.clinicId}/patients/${s.patient.id}`)
        .update({ deletedAt: s.now().toISOString() });
    if (kind === 'connection')
      await edit(s.c, { connectionStatus: 'DISABLED' });
    if (kind === 'mode') {
      await s.controls.changeMode(s.c.actor, s.c.clinicId, s.id, 'BOT', {});
      await s.controls.changeMode(s.c.actor, s.c.clinicId, s.id, 'HUMAN', {});
    }
    await s.worker.run(queued.id);
    expect(s.sendText).not.toHaveBeenCalled();
    expect(await s.job(queued.id)).toMatchObject({
      status: 'FAILED',
      workPending: false,
    });
    expect(await s.message(queued.id)).toMatchObject({
      status: 'FAILED',
      outboundSendState: 'REJECTED',
    });
  });

  it('enforces exact 24-hour window, rejects future timestamps, and expires queued authority', async () => {
    const s = await setup();
    await s.conversationRef.update({
      lastInboundAt: new Date(s.now().getTime() - 86400000).toISOString(),
    });
    const queued = await s.queue();
    s.advance(1);
    await expect(s.queue()).rejects.toMatchObject({
      code: 'MESSAGING_WINDOW_CLOSED',
    });
    await s.worker.run(queued.id);
    expect(s.sendText).not.toHaveBeenCalled();
    await s.conversationRef.update({
      lastInboundAt: new Date(s.now().getTime() + 1000).toISOString(),
    });
    await expect(s.queue()).rejects.toMatchObject({
      code: 'MESSAGING_WINDOW_CLOSED',
    });
    await s.conversationRef.update({ lastInboundAt: s.now().toISOString() });
    const later = await s.queue();
    s.advance(901000);
    // Identity expiry follows wall time; advancing only the appointment clock
    // must not age a freshly authenticated operator.
    await db.doc('whatsappOutboundJobs/' + later.id).update({
      'actor.issuedAt': Math.floor(Date.now() / 1000) - 901,
    });
    await s.worker.run(later.id);
    expect(await s.job(later.id)).toMatchObject({
      failureCode: 'OUTBOUND_AUTHORIZATION_EXPIRED',
    });
  });

  it('quarantines unknown outcomes without replay and sanitizes provider diagnostics', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendText.mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'private access-token diagnostic',
        true,
        { sendOutcome: 'UNKNOWN' },
      ),
    );
    await s.worker.run(queued.id);
    s.advance(300000);
    await s.worker.drain();
    await s.worker.run(queued.id);
    // The recovery sweep also claims due jobs left by other clinic fixtures.
    // Assert the uncertain message itself is never dispatched a second time.
    expect(
      s.sendText.mock.calls.filter(
        ([call]) => call.clientCorrelationId === queued.id,
      ),
    ).toHaveLength(1);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'UNCERTAIN',
      reviewRequired: true,
      workPending: false,
    });
    expect(JSON.stringify(await s.job(queued.id))).not.toContain('private');
  });

  it('bounds known rejected retries and respects Retry-After', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendText.mockRejectedValue(
      new MessagingProviderError('PROVIDER_RATE_LIMITED', 'rate limit', true, {
        sendOutcome: 'KNOWN_REJECTED',
        httpStatus: 429,
        retryAfterSeconds: 60,
      }),
    );
    await s.worker.run(queued.id);
    await s.worker.run(queued.id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) {
      s.advance(180000);
      await s.worker.run(queued.id);
    }
    expect(s.sendText).toHaveBeenCalledTimes(5);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'FAILED',
      attempts: 5,
    });
  });

  it('keeps an expired in-flight attempt uncertain, then accepts its late original result without resend', async () => {
    const s = await setup(),
      queued = await s.queue();
    let finish!: (value: { providerMessageId: string }) => void;
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    s.sendText.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
          began();
        }),
    );
    const running = s.worker.run(queued.id);
    await started;
    s.advance(121000);
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({ status: 'UNCERTAIN' });
    finish({ providerMessageId: 'wamid.late.' + randomUUID() });
    await running;
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      reviewRequired: true,
    });
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it('recovers a confirmed response after local projection failure without another transport attempt', async () => {
    const s = await setup(),
      queued = await s.queue();
    const spy = vi
      .spyOn(s.worker, 'project')
      .mockRejectedValueOnce(new Error('synthetic local crash'));
    await expect(s.worker.run(queued.id)).rejects.toThrow(
      'synthetic local crash',
    );
    expect(await s.job(queued.id)).toMatchObject({ status: 'CONFIRMED' });
    spy.mockRestore();
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it('does not replay provider 5xx responses even when the adapter labels them rejected', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendText.mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'synthetic provider 503',
        true,
        { sendOutcome: 'KNOWN_REJECTED', httpStatus: 503 },
      ),
    );
    await s.worker.run(queued.id);
    s.advance(60000);
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'UNCERTAIN',
      reviewRequired: true,
    });
    expect(s.sendText).toHaveBeenCalledTimes(1);
  });

  it('quarantines a provider ID already owned by another message without rebinding it', async () => {
    const s = await setup(),
      first = await s.queue();
    await s.worker.run(first.id);
    const second = await s.queue();
    await s.worker.run(second.id);
    expect(await s.job(first.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(await s.job(second.id)).toMatchObject({
      status: 'UNCERTAIN',
      failureCode: 'OUTBOUND_PROVIDER_ID_CONFLICT',
    });
    expect(await s.message(second.id)).toMatchObject({
      providerMessageId: null,
      outboundSendState: 'UNCERTAIN',
      failureCode: 'OUTBOUND_PROVIDER_ID_CONFLICT',
    });
    const providerId = await providerIdFor(s, first.id),
      h = deliverySetup(s);
    expect(
      (
        await db
          .doc(
            'whatsappDeliveryRoutes/' +
              deliveryRouteKey(appId, s.data.phoneNumberId, providerId),
          )
          .get()
      ).data(),
    ).toMatchObject({ conflicted: true, messageId: first.id });
    const raw = deliveryBody(s, providerId);
    await expect(h.webhooks.ingest(raw, h.sign(raw))).rejects.toMatchObject({
      status: 400,
    });
  });

  it('an authenticated read webhook wins over a later transport failure', async () => {
    const s = await setup(),
      queued = await s.queue();
    const config = { appId, appSecret: 'synthetic-outbound-secret' };
    const webhooks = new FirebaseWhatsAppWebhookService(
      db,
      s.connections,
      vault,
      config,
      s.now,
    );
    const processor = new FirebaseWebhookProcessor(
      db,
      access,
      new FirebaseMessageProjectionService(
        db,
        s.connections,
        new FirebaseEntitlementService(db),
        appId,
        s.now,
      ),
      s.now,
    );
    s.sendText.mockImplementation(async () => {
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
                        id: 'wamid.read.' + randomUUID(),
                        recipient_id: '14155550101',
                        timestamp: String(Math.floor(s.now().getTime() / 1000)),
                        status: 'read',
                        biz_opaque_callback_data: queued.id,
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      );
      await webhooks.ingest(
        raw,
        'sha256=' +
          createHmac('sha256', config.appSecret).update(raw).digest('hex'),
      );
      const events = await db
        .collection('whatsappWebhookEvents')
        .where('clinicId', '==', s.c.clinicId)
        .get();
      for (const event of events.docs) await processor.run(event.id);
      throw new Error('synthetic transport timeout after provider delivery');
    });
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      workPending: false,
    });
    expect(await s.message(queued.id)).toMatchObject({
      status: 'READ',
      outboundSendState: 'ACKNOWLEDGED',
    });
  });

  it('HTTP takeover and reply routes enforce tenant scope, strict input and redacted status', async () => {
    const s = await setup(),
      foreign = await fixture();
    const app = createFirebaseApplication({
      access,
      conversationControls: s.controls,
      outbound: s.service,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const headers = {
      authorization: 'Bearer ' + s.c.token,
      'x-clinic-id': s.c.clinicId,
    };
    const base = '/api/v1/conversations/' + s.id;
    expect(
      (
        await request(app)
          .post(base + '/handoff')
          .send({})
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(base + '/handoff')
          .set(headers)
          .send({ clinicId: foreign.clinicId })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base + '/handoff')
          .set({ ...headers, 'x-clinic-id': foreign.clinicId })
          .send({})
      ).status,
    ).toBe(403);
    const resumed = await request(app)
      .post(base + '/resume-bot')
      .set(headers)
      .send({});
    expect(resumed.body).toMatchObject({
      mode: 'BOT',
      botState: 'ROOT_MENU',
      takenOverByUserId: null,
    });
    expect(
      (
        await request(app)
          .post(base + '/messages')
          .set(headers)
          .send({ text: 'reply' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(base + '/handoff')
          .set(headers)
          .send({})
      ).status,
    ).toBe(201);
    const response = await request(app)
      .post(base + '/messages')
      .set(headers)
      .send({ text: 'reply' });
    expect(response.status).toBe(201);
    const queued = queuedManualMessageSchema.parse(response.body);
    const status = await request(app)
      .get('/api/v1/whatsapp/outbound-messages/' + queued.id)
      .set(headers);
    expect(status.status).toBe(200);
    expect(JSON.stringify(status.body)).not.toMatch(
      /peerE164|leaseId|actor|accessToken/,
    );
    expect((await s.conversationRef.get()).data()).toMatchObject({
      unreadCount: 3,
      mode: 'HUMAN',
    });
    await expect(
      s.service.status(foreign.actor, foreign.clinicId, queued.id),
    ).rejects.toMatchObject({ status: 404 });
  });
});
