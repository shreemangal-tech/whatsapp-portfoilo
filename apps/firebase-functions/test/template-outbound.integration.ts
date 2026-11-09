import { createHmac, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import {
  createConversationContext,
  conversationTemplateOptionSchema,
  whatsappConnectionTestResultSchema,
} from '@clinic/contracts';
import {
  MessagingProviderError,
  type ProviderTemplate,
  type SendTemplateInput,
} from '@clinic/whatsapp';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseTemplateCatalogueService } from '../src/whatsapp/template-catalogue.service.js';
import { FirebaseTemplateSyncWorker } from '../src/whatsapp/template-sync-worker.service.js';
import { FirebaseManualTemplateService } from '../src/whatsapp/manual-template.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { FirebaseWhatsAppWebhookService } from '../src/whatsapp/webhook.service.js';
import { FirebaseWebhookProcessor } from '../src/whatsapp/webhook-processor.service.js';
import { FirebaseMessageProjectionService } from '../src/whatsapp/message-projection.service.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { nativeConversationSchema } from '../src/whatsapp/message-records.js';
import { outboundJobSchema } from '../src/whatsapp/outbound-records.js';
import {
  templateBlueprintSchema,
  templateBindingSchema,
} from '../src/whatsapp/template-records.js';
import { replaceTemplateBlueprintDirectory } from '../src/whatsapp/template-blueprints.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  vault,
  fixture,
  input,
  edit,
  authProvider,
  type Fixture,
} from './helpers/whatsapp-fixture.js';

const appId = '123456789',
  operatorName = 'test-template-send-' + randomUUID();
const directory = db.doc('referenceData/templateBlueprints');
let original: FirebaseFirestore.DocumentData | undefined, operator: Fixture;
beforeAll(async () => {
  original = (await directory.get()).data();
  operator = await fixture();
  await db
    .doc('users/' + operator.uid)
    .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  operator.actor = await access.authenticate('Bearer ' + operator.token);
});
afterAll(async () => {
  if (original) await directory.set(original);
  else await directory.delete();
  const rows = await db
    .collection('referenceAuditLogs')
    .where('operator', '==', operatorName)
    .get();
  await Promise.all(rows.docs.map((row) => row.ref.delete()));
});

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
  const connectionInput = input();
  await connections.save(c.actor, c.clinicId, connectionInput);
  await connections.validate(c.actor, c.clinicId);
  await edit(c, {
    phoneRegistrationStatus: 'REGISTERED',
    subscriptionStatus: 'SUBSCRIBED',
    callbackAppId: appId,
    callbackVerifiedAt: now().toISOString(),
    connectionStatus: 'CONNECTED',
  });
  const bp = templateBlueprintSchema.parse({
    id: randomUUID(),
    code: randomUUID(),
    title: 'Configured staff contact',
    description: 'Configured fixed contact message',
    languageLabel: 'English',
    isActive: true,
    sortOrder: 0,
    input: {
      name: 'contact_' + randomUUID().replaceAll('-', ''),
      languageCode: 'en_US',
      bodyText: 'Please contact reception about your appointment.',
      purpose: 'PATIENT_CONTACT',
      exampleValues: [],
      parameterMappings: [],
    },
  });
  await replaceTemplateBlueprintDirectory(db, { items: [bp] }, operatorName);
  const remote: ProviderTemplate[] = [
    {
      name: bp.input.name,
      languageCode: bp.input.languageCode,
      category: 'UTILITY',
      status: 'APPROVED',
      components: [{ type: 'BODY', text: bp.input.bodyText }],
    },
  ];
  const catalogue = new FirebaseTemplateCatalogueService(
    db,
    access,
    connections,
    appId,
    true,
    now,
  );
  const sync = new FirebaseTemplateSyncWorker(catalogue, {
    listTemplatesPage: () =>
      Promise.resolve({ templates: remote, nextCursor: null }),
  });
  const refresh = async () => {
    const job = await catalogue.queueRefresh(operator.actor, c.clinicId, {});
    await sync.run(job.id);
    expect(
      (await db.doc('whatsappTemplateSyncJobs/' + job.id).get()).data()?.status,
    ).toBe('SUCCEEDED');
  };
  await refresh();
  const evidence = await catalogue.evidence(operator.actor, c.clinicId);
  const firstTemplate = evidence[0];
  if (!firstTemplate) throw new Error('TEST_APPROVED_TEMPLATE_MISSING');
  const templateId = firstTemplate.id;
  const patient = await new FirebasePatientsService(db, access, now).create(
    c.actor,
    c.clinicId,
    { name: 'Synthetic template recipient', whatsappE164: '+14155550101' },
  );
  const id = randomUUID(),
    conversation = db.doc(`clinics/${c.clinicId}/conversations/${id}`);
  await conversation.create(
    nativeConversationSchema.parse({
      id,
      clinicId: c.clinicId,
      patientId: patient.id,
      whatsappPhoneNumberId: connectionInput.phoneNumberId,
      revision: randomUUID(),
      automationEpoch: randomUUID(),
      botContextJson: createConversationContext(now()),
      mode: 'HUMAN',
      status: 'OPEN',
      botState: 'ROOT_MENU',
      assignedUserId: null,
      handoffRequestedAt: now().toISOString(),
      takenOverAt: now().toISOString(),
      takenOverByUserId: c.uid,
      lastInboundAt: new Date(clock - 25 * 3600000).toISOString(),
      lastOutboundAt: null,
      lastMessageAt: null,
      lastMessageId: null,
      lastMessageCreatedAt: null,
      unreadCount: 0,
      createdAt: now().toISOString(),
      updatedAt: now().toISOString(),
    }),
  );
  const templates = new FirebaseManualTemplateService(catalogue);
  const service = new FirebaseOutboundService(
    db,
    access,
    connections,
    appId,
    true,
    now,
    templates,
  );
  const sendTemplate = vi
    .fn<(arg: SendTemplateInput) => Promise<{ providerMessageId: string }>>()
    .mockResolvedValue({ providerMessageId: 'wamid.template.' + randomUUID() });
  const sendText = vi
    .fn()
    .mockResolvedValue({ providerMessageId: 'wamid.text.' + randomUUID() });
  const worker = new FirebaseOutboundWorker(service, {
    sendText,
    sendTemplate,
  });
  return {
    c,
    id,
    bp,
    remote,
    catalogue,
    connections,
    connectionInput,
    templates,
    patient,
    now,
    service,
    worker,
    sendTemplate,
    sendText,
    refresh,
    conversation,
    templateId,
    binding: db.doc(`clinics/${c.clinicId}/messageTemplates/${templateId}`),
    advance: (ms: number) => {
      clock += ms;
    },
    queue: (key?: string) =>
      service.queueTemplate(c.actor, c.clinicId, id, { templateId }, key),
    job: async (messageId: string) =>
      outboundJobSchema.parse(
        (await db.doc('whatsappOutboundJobs/' + messageId).get()).data(),
      ),
    message: async (messageId: string) =>
      (
        await db.doc(`clinics/${c.clinicId}/messages/${messageId}`).get()
      ).data(),
  };
}

describe('retained WhatsApp connection test-send', () => {
  it('queues one audited USER template in BOT mode with the retained response shape', async () => {
    const s = await setup(),
      key = randomUUID();
    await s.conversation.update({ mode: 'BOT' });
    await expect(s.queue()).rejects.toMatchObject({
      code: 'CONVERSATION_MODE_CHANGED',
    });
    const input = { conversationId: s.id, templateId: s.templateId };
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        s.service.queueConnectionTest(s.c.actor, s.c.clinicId, input, key),
      ),
    );
    const queued = results[0];
    if (!queued) throw new Error('TEST_CONNECTION_MESSAGE_REQUIRED');
    expect(new Set(results.map((row) => row.messageId)).size).toBe(1);
    expect(queued).toEqual({ messageId: queued.messageId, status: 'QUEUED' });
    expect((await s.job(queued.messageId)).origin).toEqual({
      type: 'STAFF',
      purpose: 'CONNECTION_TEST',
    });
    expect(await s.message(queued.messageId)).toMatchObject({
      senderType: 'USER',
      sentByUserId: s.c.uid,
      messageType: 'TEMPLATE',
    });
    const audits = await db
      .collection(`clinics/${s.c.clinicId}/auditLogs`)
      .where('action', '==', 'WHATSAPP_TEST_MESSAGE_QUEUED')
      .get();
    expect(audits.docs).toHaveLength(1);
    await s.worker.run(queued.messageId);
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
    expect((await s.job(queued.messageId)).status).toBe('SUCCEEDED');
    expect((await s.conversation.get()).data()?.mode).toBe('BOT');
  });

  it('requires WHATSAPP_MANAGE independently of ordinary reply permission', async () => {
    const s = await setup();
    const member = db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`);
    await member.update({
      role: 'RECEPTIONIST',
      overrides: [
        { permissionKey: 'WHATSAPP_MANAGE', allowed: true },
        { permissionKey: 'CONVERSATION_WRITE', allowed: false },
      ],
    });
    await expect(s.queue()).rejects.toMatchObject({ status: 403 });
    const queued = await s.service.queueConnectionTest(
      s.c.actor,
      s.c.clinicId,
      { conversationId: s.id, templateId: s.templateId },
    );
    await s.worker.run(queued.messageId);
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
    await member.update({
      overrides: [{ permissionKey: 'WHATSAPP_MANAGE', allowed: false }],
    });
    await expect(
      s.service.queueConnectionTest(s.c.actor, s.c.clinicId, {
        conversationId: s.id,
        templateId: s.templateId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('revalidates the test permission before dispatch', async () => {
    const s = await setup();
    await db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`).update({
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'WHATSAPP_MANAGE', allowed: true }],
    });
    const queued = await s.service.queueConnectionTest(
      s.c.actor,
      s.c.clinicId,
      { conversationId: s.id, templateId: s.templateId },
    );
    await db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`).update({
      overrides: [{ permissionKey: 'WHATSAPP_MANAGE', allowed: false }],
    });
    await s.worker.run(queued.messageId);
    expect((await s.job(queued.messageId)).status).toBe('FAILED');
    expect(s.sendTemplate).not.toHaveBeenCalled();
  });

  it('cannot reuse a normal staff reply idempotency key for test authority', async () => {
    const s = await setup(),
      key = randomUUID();
    await s.queue(key);
    await expect(
      s.service.queueConnectionTest(
        s.c.actor,
        s.c.clinicId,
        { conversationId: s.id, templateId: s.templateId },
        key,
      ),
    ).rejects.toMatchObject({ code: 'OUTBOUND_IDEMPOTENCY_CONFLICT' });
  });

  it('serves the retained authenticated route and rejects foreign scope and client template content', async () => {
    const s = await setup(),
      foreign = await fixture();
    const app = createFirebaseApplication({
      access,
      readiness: () => Promise.resolve(),
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: true,
      whatsAppConnection: s.connections,
      outbound: s.service,
    });
    const path = '/api/v1/whatsapp/connection/test';
    const headers = {
      Authorization: 'Bearer ' + s.c.token,
      'X-Clinic-Id': s.c.clinicId,
    };
    const input = { conversationId: s.id, templateId: s.templateId };
    await request(app).post(path).send(input).expect(401);
    await request(app)
      .post(path)
      .set({ ...headers, Authorization: 'Bearer ' + foreign.token })
      .send(input)
      .expect(403);
    await request(app)
      .post(path)
      .set(headers)
      .send({ ...input, text: 'client content' })
      .expect(400);
    const unavailable = await request(app)
      .post(path)
      .set(headers)
      .send({ ...input, templateId: randomUUID() })
      .expect(404);
    expect(unavailable.body).toMatchObject({
      code: 'WHATSAPP_TEST_TEMPLATE_UNAVAILABLE',
    });
    const first = await request(app)
      .post(path)
      .set({ ...headers, 'Idempotency-Key': randomUUID() })
      .send(input)
      .expect(201);
    expect(whatsappConnectionTestResultSchema.parse(first.body).status).toBe(
      'QUEUED',
    );
    expect(Object.keys(first.body as object).sort()).toEqual([
      'messageId',
      'status',
    ]);
    expect(s.sendTemplate).not.toHaveBeenCalled();
    await expect(
      s.service.queueConnectionTest(s.c.actor, s.c.clinicId, {
        conversationId: randomUUID(),
        templateId: s.templateId,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('native approved staff template dispatch', () => {
  it('lists real configured approval, sends outside the text window and journals one provider acknowledgement', async () => {
    const s = await setup();
    const options = await s.service.manualTemplates(
      s.c.actor,
      s.c.clinicId,
      s.id,
    );
    expect(options).toHaveLength(1);
    expect(conversationTemplateOptionSchema.parse(options[0])).toMatchObject({
      id: s.templateId,
      preview: s.bp.input.bodyText,
    });
    await expect(
      s.service.queueManual(s.c.actor, s.c.clinicId, s.id, {
        text: 'Free text',
      }),
    ).rejects.toMatchObject({ code: 'MESSAGING_WINDOW_CLOSED' });
    const key = randomUUID(),
      queued = await s.queue(key);
    expect(await s.message(queued.id)).toMatchObject({
      messageType: 'TEMPLATE',
      textBody: null,
      status: 'QUEUED',
      sentByUserId: s.c.uid,
    });
    await s.worker.run(queued.id);
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
      workPending: false,
      content: { type: 'TEMPLATE', templateId: s.templateId },
    });
    expect(s.sendTemplate).toHaveBeenCalledExactlyOnceWith({
      connection: {
        accessToken: s.connectionInput.accessToken,
        phoneNumberId: s.connectionInput.phoneNumberId,
      },
      toE164: '+14155550101',
      clientCorrelationId: queued.id,
      templateName: s.bp.input.name,
      languageCode: s.bp.input.languageCode,
    });
    expect(s.sendText).not.toHaveBeenCalled();
    expect(await s.queue(key)).toEqual(queued);
    expect(await s.message(queued.id)).toMatchObject({
      status: 'SENT',
      outboundSendState: 'ACKNOWLEDGED',
    });
    const audits = await db
      .collection(`clinics/${s.c.clinicId}/auditLogs`)
      .where('action', '==', 'CONVERSATION_TEMPLATE_MESSAGE_QUEUED')
      .get();
    expect(audits.size).toBe(1);
  });

  it('accepts a newer complete snapshot when approval and configuration are unchanged', async () => {
    const s = await setup(),
      queued = await s.queue();
    const before = templateBindingSchema.parse(
      (await s.binding.get()).data(),
    ).revision;
    await s.refresh();
    expect((await s.binding.get()).data()?.revision).not.toBe(before);
    await s.worker.run(queued.id);
    expect((await s.job(queued.id)).status).toBe('SUCCEEDED');
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it.each(['unconfigured', 'footer-parameter', 'pending'] as const)(
    'excludes a %s provider asset even when its ID is supplied directly',
    async (kind) => {
      const s = await setup();
      const remote = s.remote[0];
      if (!remote) throw new Error('TEST_REMOTE_TEMPLATE_MISSING');
      if (kind === 'unconfigured')
        await replaceTemplateBlueprintDirectory(
          db,
          { items: [] },
          operatorName,
        );
      if (kind === 'pending') {
        remote.status = 'PENDING';
        await s.refresh();
      }
      if (kind === 'footer-parameter') {
        await replaceTemplateBlueprintDirectory(
          db,
          {
            items: [
              {
                ...s.bp,
                input: { ...s.bp.input, footerText: 'Reference {{1}}' },
              },
            ],
          },
          operatorName,
        );
        remote.components.push({ type: 'FOOTER', text: 'Reference {{1}}' });
        await s.refresh();
      }
      expect(
        await s.service.manualTemplates(s.c.actor, s.c.clinicId, s.id),
      ).toEqual([]);
      await expect(s.queue()).rejects.toMatchObject({
        code: 'CONVERSATION_TEMPLATE_NOT_FOUND',
      });
      expect(s.sendTemplate).not.toHaveBeenCalled();
    },
  );

  it('lists configured fixed messages across multiple bounded evidence-query batches', async () => {
    const s = await setup();
    const blueprints = Array.from({ length: 32 }, (_, i) =>
      templateBlueprintSchema.parse({
        ...s.bp,
        id: randomUUID(),
        code: randomUUID(),
        sortOrder: i,
        input: {
          ...s.bp.input,
          name: 'batch_' + randomUUID().replaceAll('-', ''),
        },
      }),
    );
    await replaceTemplateBlueprintDirectory(
      db,
      { items: blueprints },
      operatorName,
    );
    s.remote.splice(
      0,
      s.remote.length,
      ...blueprints.map((bp): ProviderTemplate => ({
        name: bp.input.name,
        languageCode: bp.input.languageCode,
        category: 'UTILITY',
        status: 'APPROVED',
        components: [{ type: 'BODY', text: bp.input.bodyText }],
      })),
    );
    await s.refresh();
    const options = await s.service.manualTemplates(
      s.c.actor,
      s.c.clinicId,
      s.id,
    );
    expect(options).toHaveLength(32);
    expect(new Set(options.map((row) => row.id)).size).toBe(32);
  });

  it.each([
    'rejected',
    'marketing',
    'changed-content',
    'disabled',
    'purpose',
    'blueprint',
    'catalogue',
    'session',
    'membership',
    'role',
    'plan',
    'expired',
    'clinic',
    'connection',
    'peer',
    'mode',
    'epoch',
  ] as const)(
    'rechecks current %s before dispatch and does not send a stale selection',
    async (change) => {
      const s = await setup(),
        queued = await s.queue();
      const remote = s.remote[0];
      if (!remote) throw new Error('TEST_REMOTE_TEMPLATE_MISSING');
      if (change === 'rejected') {
        remote.status = 'REJECTED';
        await s.refresh();
      }
      if (change === 'marketing') {
        remote.category = 'MARKETING';
        await s.refresh();
      }
      if (change === 'changed-content') {
        remote.components = [
          { type: 'BODY', text: 'Different provider content' },
        ];
        await s.refresh();
      }
      if (change === 'disabled')
        await s.binding.update({ isActive: false, revision: randomUUID() });
      if (change === 'purpose')
        await s.binding.update({
          purpose: 'UNASSIGNED',
          revision: randomUUID(),
        });
      if (change === 'blueprint')
        await replaceTemplateBlueprintDirectory(
          db,
          { items: [{ ...s.bp, title: 'Changed configuration' }] },
          operatorName,
        );
      if (change === 'catalogue')
        await s.catalogue.stateRef(s.c.clinicId).update({ trusted: false });
      if (change === 'session')
        await db
          .doc('authSessions/' + s.c.sid)
          .update({ revokedAt: s.now().toISOString() });
      if (change === 'membership')
        await db
          .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
          .update({ status: 'INACTIVE' });
      if (change === 'clinic')
        await db.doc('clinics/' + s.c.clinicId).update({ status: 'SUSPENDED' });
      if (change === 'role')
        await db
          .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
          .update({ role: 'DOCTOR' });
      if (change === 'plan')
        await db
          .doc('clinics/' + s.c.clinicId)
          .update({ entitlementMode: 'RESTRICTED' });
      if (change === 'expired') {
        // Authentication uses wall-clock time, independently of the injected
        // appointment/provider clock. Persist an actually expired authority.
        await db.doc('whatsappOutboundJobs/' + queued.id).update({
          'actor.issuedAt': Math.floor(Date.now() / 1000) - 16 * 60,
        });
      }
      if (change === 'epoch')
        await s.conversation.update({ automationEpoch: randomUUID() });
      if (change === 'connection')
        await edit(s.c, { businessAccountName: 'Changed connection revision' });
      if (change === 'peer')
        await db
          .doc(`clinics/${s.c.clinicId}/patients/${s.patient.id}`)
          .update({ whatsappE164: '+14155550199' });
      if (change === 'mode')
        await s.conversation.update({
          mode: 'BOT',
          automationEpoch: randomUUID(),
        });
      await s.worker.run(queued.id);
      expect(await s.job(queued.id)).toMatchObject({
        status: 'FAILED',
        attempts: 0,
        workPending: false,
      });
      expect(s.sendTemplate).not.toHaveBeenCalled();
      expect(s.sendText).not.toHaveBeenCalled();
    },
  );

  it('deduplicates concurrent requests and dispatch claims across independent clients', async () => {
    const s = await setup(),
      key = randomUUID();
    const otherConnections = new FirebaseWhatsAppConnectionService(
      secondDb,
      secondAccess,
      vault,
      null,
      s.now,
      appId,
    );
    const otherCatalogue = new FirebaseTemplateCatalogueService(
      secondDb,
      secondAccess,
      otherConnections,
      appId,
      true,
      s.now,
    );
    const second = new FirebaseOutboundService(
      secondDb,
      secondAccess,
      otherConnections,
      appId,
      true,
      s.now,
      new FirebaseManualTemplateService(otherCatalogue),
    );
    const rows = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        (i % 2 ? second : s.service).queueTemplate(
          s.c.actor,
          s.c.clinicId,
          s.id,
          { templateId: s.templateId },
          key,
        ),
      ),
    );
    expect(new Set(rows.map((row) => row.id)).size).toBe(1);
    const secondWorker = new FirebaseOutboundWorker(second, {
      sendText: s.sendText,
      sendTemplate: s.sendTemplate,
    });
    const queued = rows[0];
    if (!queued) throw new Error('TEST_QUEUED_MESSAGE_MISSING');
    await Promise.all([s.worker.run(queued.id), secondWorker.run(queued.id)]);
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
    await expect(
      s.service.queueManual(
        s.c.actor,
        s.c.clinicId,
        s.id,
        { text: 'Different request type' },
        key,
      ),
    ).rejects.toMatchObject({ code: 'OUTBOUND_IDEMPOTENCY_CONFLICT' });
  }, 120000);

  it('retries a definitely rejected request and revalidates the selected template', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendTemplate.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rate limit',
        true,
        {
          httpStatus: 429,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 10,
        },
      ),
    );
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'PENDING',
      attempts: 1,
    });
    s.advance(11000);
    await s.refresh();
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 2,
    });
    expect(s.sendTemplate).toHaveBeenCalledTimes(2);
  });

  it.each(['network', 'ambiguous-5xx', 'invalid-success'] as const)(
    'quarantines %s without automatically resending',
    async (failure) => {
      const s = await setup(),
        queued = await s.queue();
      if (failure === 'network')
        s.sendTemplate.mockRejectedValueOnce(
          new Error('Synthetic network failure'),
        );
      if (failure === 'ambiguous-5xx')
        s.sendTemplate.mockRejectedValueOnce(
          new MessagingProviderError(
            'PROVIDER_TRANSIENT_FAILURE',
            'Synthetic ambiguity',
            true,
            { httpStatus: 503, sendOutcome: 'KNOWN_REJECTED' },
          ),
        );
      if (failure === 'invalid-success')
        s.sendTemplate.mockResolvedValueOnce({ providerMessageId: '' });
      await s.worker.run(queued.id);
      s.advance(121000);
      await s.worker.drain();
      expect(await s.job(queued.id)).toMatchObject({
        status: 'UNCERTAIN',
        reviewRequired: true,
        attempts: 1,
        workPending: false,
      });
      expect(s.sendTemplate).toHaveBeenCalledTimes(1);
    },
  );

  it('journals a late original acknowledgement after dispatch expiry without another send', async () => {
    const s = await setup(),
      queued = await s.queue();
    let started!: () => void,
      finish!: (value: { providerMessageId: string }) => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const response = new Promise<{ providerMessageId: string }>((resolve) => {
      finish = resolve;
    });
    s.sendTemplate.mockImplementationOnce(() => {
      started();
      return response;
    });
    const sending = s.worker.run(queued.id);
    await Promise.race([
      ready,
      sending.then(() => {
        throw new Error('TEST_TEMPLATE_TRANSPORT_NOT_STARTED');
      }),
    ]);
    s.advance(121000);
    await s.worker.run(queued.id);
    expect((await s.job(queued.id)).status).toBe('UNCERTAIN');
    finish({ providerMessageId: 'wamid.late.' + randomUUID() });
    await sending;
    expect((await s.job(queued.id)).status).toBe('SUCCEEDED');
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('preserves the external fact when authority is revoked while the request is in flight', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendTemplate.mockImplementationOnce(async () => {
      await db
        .doc('authSessions/' + s.c.sid)
        .update({ revokedAt: s.now().toISOString() });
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
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('settles an uncertain template by signed original ownership after phone replacement without resending', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.sendTemplate.mockRejectedValueOnce(
      new Error('Synthetic template request timeout'),
    );
    await s.worker.run(queued.id);
    expect((await s.job(queued.id)).status).toBe('UNCERTAIN');
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    const config = { appId, appSecret: 'synthetic-template-delivery-secret' };
    const receiver = new FirebaseWhatsAppWebhookService(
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
    const providerId = 'wamid.template-receipt.' + randomUUID();
    const receive = async (status: string, correlation: boolean) => {
      const raw = Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    metadata: {
                      phone_number_id: s.connectionInput.phoneNumberId,
                    },
                    statuses: [
                      {
                        id: providerId,
                        recipient_id: '14155550101',
                        timestamp: String(Math.floor(s.now().getTime() / 1000)),
                        status,
                        ...(correlation
                          ? { biz_opaque_callback_data: queued.id }
                          : {}),
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      );
      const result = await receiver.ingest(
        raw,
        'sha256=' +
          createHmac('sha256', config.appSecret).update(raw).digest('hex'),
      );
      const events = await db
        .collection('whatsappWebhookEvents')
        .where('clinicId', '==', s.c.clinicId)
        .get();
      for (const row of events.docs) await processor.run(row.id);
      return result;
    };
    await receive('read', true);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      workPending: false,
      providerMessageId: providerId,
    });
    expect(await s.message(queued.id)).toMatchObject({
      status: 'READ',
      providerMessageId: providerId,
      messageType: 'TEMPLATE',
    });
    expect((await receive('read', true)).duplicateCount).toBe(1);
    await receive('sent', false);
    await s.worker.drain();
    expect(await s.message(queued.id)).toMatchObject({ status: 'READ' });
    expect(s.sendTemplate).toHaveBeenCalledTimes(1);
    expect(s.sendText).not.toHaveBeenCalled();
  });

  it('enforces authenticated tenant scope, strict selection input and replay conflict over HTTP', async () => {
    const s = await setup(),
      other = await fixture();
    const app = createFirebaseApplication({
      access,
      outbound: s.service,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const base = '/api/v1/conversations/' + s.id;
    const headers = {
      authorization: 'Bearer ' + s.c.token,
      'x-clinic-id': s.c.clinicId,
    };
    expect((await request(app).get(base + '/templates')).status).toBe(401);
    expect(
      (
        await request(app)
          .get(base + '/templates')
          .set({ ...headers, authorization: 'Bearer ' + other.token })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(base + '/template-messages')
          .set({ ...headers, authorization: 'Bearer ' + other.token })
          .send({ templateId: s.templateId })
      ).status,
    ).toBe(403);
    const foreignTemplateId = randomUUID();
    await db
      .doc(`clinics/${other.clinicId}/messageTemplates/${foreignTemplateId}`)
      .create({
        ...templateBindingSchema.parse((await s.binding.get()).data()),
        id: foreignTemplateId,
        clinicId: other.clinicId,
      });
    await expect(
      s.service.queueTemplate(s.c.actor, s.c.clinicId, s.id, {
        templateId: foreignTemplateId,
      }),
    ).rejects.toMatchObject({
      code: 'CONVERSATION_TEMPLATE_NOT_FOUND',
      status: 404,
    });
    expect(
      (
        await request(app)
          .get(base + '/templates')
          .set(headers)
      ).body,
    ).toHaveLength(1);
    expect(
      (
        await request(app)
          .post(base + '/template-messages')
          .set(headers)
          .send({ templateId: s.templateId, templateName: 'client_supplied' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base + '/template-messages')
          .set(headers)
          .send({ templateId: randomUUID() })
      ).status,
    ).toBe(404);
    const key = randomUUID();
    const queued = await request(app)
      .post(base + '/template-messages')
      .set({ ...headers, 'idempotency-key': key })
      .send({ templateId: s.templateId });
    expect(queued.status).toBe(201);
    expect(
      (
        await request(app)
          .post(base + '/template-messages')
          .set({ ...headers, 'idempotency-key': key })
          .send({ templateId: s.templateId })
      ).body,
    ).toEqual(queued.body);
    await expect(
      s.service.manualTemplates(other.actor, other.clinicId, s.id),
    ).rejects.toMatchObject({ status: 404 });
    expect(s.sendTemplate).not.toHaveBeenCalled();
  });
});
