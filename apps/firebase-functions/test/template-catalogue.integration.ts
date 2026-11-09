import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import {
  MessagingProviderError,
  type ListTemplatesPageInput,
  type ProviderTemplate,
  type ProviderTemplatePage,
} from '@clinic/whatsapp';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseTemplateCatalogueService } from '../src/whatsapp/template-catalogue.service.js';
import { FirebaseTemplateSyncWorker } from '../src/whatsapp/template-sync-worker.service.js';
import {
  templateSyncJobSchema,
  templateCatalogueSchema,
  templateBlueprintSchema,
  templateBindingSchema,
  templateIdentity,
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
  stored,
  authProvider,
} from './helpers/whatsapp-fixture.js';

const appId = '123456789',
  operator = 'test-template-' + randomUUID();
const directoryRef = db.doc('referenceData/templateBlueprints');
let original: FirebaseFirestore.DocumentData | undefined;
beforeAll(async () => {
  original = (await directoryRef.get()).data();
});
afterAll(async () => {
  if (original) await directoryRef.set(original);
  else await directoryRef.delete();
  const audits = await db
    .collection('referenceAuditLogs')
    .where('operator', '==', operator)
    .get();
  await Promise.all(audits.docs.map((doc) => doc.ref.delete()));
});
async function setup() {
  const c = await fixture();
  await db
    .doc('users/' + c.uid)
    .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  c.actor = await access.authenticate('Bearer ' + c.token);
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
  await connections.save(c.actor, c.clinicId, input());
  await connections.validate(c.actor, c.clinicId);
  await edit(c, {
    phoneRegistrationStatus: 'REGISTERED',
    subscriptionStatus: 'SUBSCRIBED',
    callbackAppId: appId,
    callbackVerifiedAt: now().toISOString(),
    connectionStatus: 'CONNECTED',
  });
  const blueprint = templateBlueprintSchema.parse({
    id: randomUUID(),
    code: randomUUID(),
    title: 'Configured reminder',
    description: 'Configured appointment reminder',
    languageLabel: 'English',
    isActive: true,
    sortOrder: 0,
    input: {
      name: 'reminder_' + randomUUID().replaceAll('-', ''),
      languageCode: 'en_US',
      bodyText: 'Hello {{1}}',
      exampleValues: ['Configured example'],
      parameterMappings: ['PATIENT_NAME'],
      purpose: 'APPOINTMENT_REMINDER',
    },
  });
  await replaceTemplateBlueprintDirectory(db, { items: [blueprint] }, operator);
  const template: ProviderTemplate = {
    name: blueprint.input.name,
    languageCode: blueprint.input.languageCode,
    status: 'APPROVED',
    category: 'UTILITY',
    components: [{ type: 'BODY', text: blueprint.input.bodyText }],
  };
  const read = vi
    .fn<(arg: ListTemplatesPageInput) => Promise<ProviderTemplatePage>>()
    .mockResolvedValue({ templates: [template], nextCursor: null });
  const service = new FirebaseTemplateCatalogueService(
      db,
      access,
      connections,
      appId,
      true,
      now,
    ),
    worker = new FirebaseTemplateSyncWorker(service, {
      listTemplatesPage: read,
    });
  const queue = () => service.queueRefresh(c.actor, c.clinicId, {});
  const job = async (id: string) =>
    templateSyncJobSchema.parse(
      (await db.doc('whatsappTemplateSyncJobs/' + id).get()).data(),
    );
  const state = async () =>
    templateCatalogueSchema.parse(
      (await service.stateRef(c.clinicId).get()).data(),
    );
  return {
    c,
    connections,
    now,
    service,
    worker,
    read,
    template,
    blueprint,
    queue,
    job,
    state,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('native provider template catalogue', () => {
  it('selects the current configured identity when an option is renamed without removing historical bindings', async () => {
    const s = await setup(),
      connection = await stored(s.c);
    // Keep the historical row first in Firestore's ID order, so this regression
    // cannot pass merely because a random new UUID sorts before the old option.
    const historicalId = '00000000-0000-4000-8000-000000000000';
    const identity = templateIdentity(
      appId,
      connection.wabaId,
      s.template.name,
      s.template.languageCode,
    );
    await db
      .doc(`clinics/${s.c.clinicId}/messageTemplates/${historicalId}`)
      .create(
        templateBindingSchema.parse({
          id: historicalId,
          clinicId: s.c.clinicId,
          provider: 'META',
          providerAppId: appId,
          wabaId: connection.wabaId,
          identity,
          providerTemplateName: s.template.name,
          languageCode: s.template.languageCode,
          blueprintId: s.blueprint.id,
          purpose: s.blueprint.input.purpose,
          parameterMappings: s.blueprint.input.parameterMappings,
          isActive: true,
          revision: randomUUID(),
          createdAt: s.now().toISOString(),
          updatedAt: s.now().toISOString(),
          lastCategory: null,
        }),
      );
    await db
      .doc(`clinics/${s.c.clinicId}/templateIdentities/${identity}`)
      .create({ clinicId: s.c.clinicId, templateId: historicalId, identity });
    const first = await s.queue();
    await s.worker.run(first.id);
    const historical = (await s.service.evidence(s.c.actor, s.c.clinicId))[0];
    if (!historical) throw new Error('MISSING_TEMPLATE_EVIDENCE');
    const renamed = {
      ...s.blueprint,
      input: {
        ...s.blueprint.input,
        name: 'renamed_' + randomUUID().replaceAll('-', ''),
      },
    };
    await replaceTemplateBlueprintDirectory(db, { items: [renamed] }, operator);
    s.read.mockResolvedValue({
      templates: [{ ...s.template, name: renamed.input.name }],
      nextCursor: null,
    });
    const refreshed = await s.queue();
    await s.worker.run(refreshed.id);
    expect(await s.service.options(s.c.actor, s.c.clinicId)).toMatchObject([
      { status: 'READY' },
    ]);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: true },
    );
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: historical.id,
          approvalStatus: 'DISABLED',
        }),
      ]),
    );
    expect(
      (await s.service.options(s.c.actor, s.c.clinicId))[0]
        ?.configuredTemplateId,
    ).not.toBe(historical.id);
  });
  it('publishes a complete provider snapshot, adopts configured content and returns redacted evidence', async () => {
    const s = await setup(),
      queued = await s.queue();
    expect(queued.status).toBe('PENDING');
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: false },
    );
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      pages: 1,
      templateCount: 1,
      workPending: false,
    });
    expect(await s.service.options(s.c.actor, s.c.clinicId)).toMatchObject([
      { status: 'READY', preview: 'Hello [Patient name]' },
    ]);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toEqual({
      reminderReady: true,
      appointmentConfirmationReady: false,
      staffFollowUpReady: false,
    });
    const evidence = await s.service.evidence(s.c.actor, s.c.clinicId);
    expect(evidence).toMatchObject([
      { approvalStatus: 'APPROVED', purpose: 'APPOINTMENT_REMINDER' },
    ]);
    expect(JSON.stringify(evidence)).not.toMatch(
      /components|exampleValues|accessToken|cursor|wabaId/,
    );
    expect(await s.connections.get(s.c.actor, s.c.clinicId)).toMatchObject({
      templateCount: 1,
      approvedTemplateCount: 1,
    });
    expect(s.read.mock.calls[0]?.[0]).toMatchObject({
      businessAccountId: (await stored(s.c)).wabaId,
    });
  });
  it('does not expose partial approval and fits maximum 100-template pages in atomic commits', async () => {
    const s = await setup(),
      templates = Array.from({ length: 100 }, (_, i) => ({
        ...s.template,
        name: i ? 'external_' + String(i) : s.template.name,
      }));
    s.read
      .mockResolvedValueOnce({ templates, nextCursor: 'opaque-next' })
      .mockResolvedValueOnce({
        templates: [{ ...s.template, name: 'last_external' }],
        nextCursor: null,
      });
    const queued = await s.queue();
    await s.worker.run(queued.id);
    expect(await s.state()).toMatchObject({
      trusted: false,
      activeSnapshot: null,
    });
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toEqual([]);
    expect(await s.connections.get(s.c.actor, s.c.clinicId)).toMatchObject({
      approvedTemplateCount: 0,
    });
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      pages: 2,
      templateCount: 101,
    });
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toHaveLength(101);
    expect(s.read.mock.calls[1]?.[0].after).toBe('opaque-next');
    // Updating 100 existing bindings costs more conditional writes than creation.
    s.read.mockResolvedValue({ templates, nextCursor: null });
    const second = await s.queue();
    await s.worker.run(second.id);
    expect(await s.job(second.id)).toMatchObject({
      status: 'SUCCEEDED',
      templateCount: 100,
    });
  }, 60000);
  it('preserves stable identities and local settings; missing provider templates become disabled', async () => {
    const s = await setup(),
      first = await s.queue();
    await s.worker.run(first.id);
    const initial = (await s.service.evidence(s.c.actor, s.c.clinicId))[0];
    if (!initial) throw new Error('MISSING_TEMPLATE_EVIDENCE');
    await db
      .doc(`clinics/${s.c.clinicId}/messageTemplates/${initial.id}`)
      .update({ isActive: false });
    s.read.mockResolvedValue({ templates: [], nextCursor: null });
    const missing = await s.queue();
    await s.worker.run(missing.id);
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toMatchObject([
      { id: initial.id, approvalStatus: 'DISABLED', isActive: false },
    ]);
    s.read.mockResolvedValue({ templates: [s.template], nextCursor: null });
    const returned = await s.queue();
    await s.worker.run(returned.id);
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toMatchObject([
      { id: initial.id, approvalStatus: 'APPROVED', isActive: false },
    ]);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: false },
    );
  });
  it.each([
    'PENDING',
    'REJECTED',
    'PAUSED',
    'DISABLED',
    'FUTURE_PROVIDER_STATUS',
  ])('never treats %s as approval', async (status) => {
    const s = await setup();
    s.read.mockResolvedValue({
      templates: [{ ...s.template, status }],
      nextCursor: null,
    });
    const queued = await s.queue();
    await s.worker.run(queued.id);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: false },
    );
    expect(await s.connections.get(s.c.actor, s.c.clinicId)).toMatchObject({
      approvedTemplateCount: 0,
    });
    expect((await s.service.options(s.c.actor, s.c.clinicId))[0]?.status).toBe(
      status === 'PENDING' ? 'WAITING_FOR_META' : 'NEEDS_ATTENTION',
    );
  });
  it('requires configured exact content, mappings and current utility category for readiness', async () => {
    const s = await setup();
    s.read.mockResolvedValue({
      templates: [
        {
          ...s.template,
          components: [{ type: 'BODY', text: 'Different content' }],
        },
      ],
      nextCursor: null,
    });
    const queued = await s.queue();
    await s.worker.run(queued.id);
    expect(await s.service.options(s.c.actor, s.c.clinicId)).toMatchObject([
      { status: 'NOT_SETUP' },
    ]);
    s.read.mockResolvedValue({ templates: [s.template], nextCursor: null });
    const adopted = await s.queue();
    await s.worker.run(adopted.id);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: true },
    );
    s.read.mockResolvedValue({
      templates: [{ ...s.template, category: 'MARKETING' }],
      nextCursor: null,
    });
    const changed = await s.queue();
    await s.worker.run(changed.id);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: false },
    );
    expect(await s.service.options(s.c.actor, s.c.clinicId)).toMatchObject([
      { status: 'NEEDS_ATTENTION' },
    ]);
  });
  it('deduplicates 100 refresh requests and competing worker claims across independent clients', async () => {
    const s = await setup(),
      otherConnections = new FirebaseWhatsAppConnectionService(
        secondDb,
        secondAccess,
        vault,
        null,
        s.now,
        appId,
      );
    const other = new FirebaseTemplateCatalogueService(
      secondDb,
      secondAccess,
      otherConnections,
      appId,
      true,
      s.now,
    );
    const queued = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? other : s.service).queueRefresh(s.c.actor, s.c.clinicId, {}),
      ),
    );
    expect(new Set(queued.map((item) => item.id)).size).toBe(1);
    const first = queued[0];
    if (!first) throw new Error('MISSING_QUEUED_REFRESH');
    const secondWorker = new FirebaseTemplateSyncWorker(other, {
      listTemplatesPage: s.read,
    });
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? secondWorker : s.worker).run(first.id),
      ),
    );
    expect(s.read).toHaveBeenCalledTimes(1);
    expect(await s.job(first.id)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
    });
  }, 60000);
  it.each([
    'duplicate-page',
    'duplicate-across-pages',
    'cursor-loop',
    'too-many-pages',
    'oversized-fact',
  ])('fails closed for %s', async (kind) => {
    const s = await setup(),
      queued = await s.queue();
    if (kind === 'duplicate-page')
      s.read.mockResolvedValue({
        templates: [s.template, s.template],
        nextCursor: null,
      });
    if (kind === 'oversized-fact')
      s.read.mockResolvedValue({
        templates: [{ ...s.template, components: ['x'.repeat(64001)] }],
        nextCursor: null,
      });
    if (kind === 'too-many-pages') {
      await db
        .doc('whatsappTemplateSyncJobs/' + queued.id)
        .update({ pages: 19 });
      s.read.mockResolvedValue({
        templates: [s.template],
        nextCursor: 'cursor',
      });
    }
    if (kind === 'duplicate-across-pages' || kind === 'cursor-loop') {
      s.read
        .mockResolvedValueOnce({
          templates: [s.template],
          nextCursor: 'cursor',
        })
        .mockResolvedValue({
          templates: kind === 'cursor-loop' ? [] : [s.template],
          nextCursor: kind === 'cursor-loop' ? 'cursor' : null,
        });
      await s.worker.run(queued.id);
    }
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'FAILED',
      workPending: false,
    });
    expect(await s.state()).toMatchObject({
      trusted: false,
      refreshJobId: null,
    });
  });
  it.each(['revision', 'session', 'role', 'clinic', 'plan'])(
    'fences %s changes before publishing a provider response',
    async (change) => {
      const s = await setup(),
        queued = await s.queue();
      s.read.mockImplementation(async () => {
        if (change === 'revision')
          await edit(s.c, {
            businessAccountName: 'Changed during provider read',
          });
        if (change === 'session')
          await db
            .doc('authSessions/' + s.c.sid)
            .update({ revokedAt: s.now().toISOString() });
        if (change === 'role')
          await db
            .doc('users/' + s.c.uid)
            .update({ 'profile.platformRole': null });
        if (change === 'clinic')
          await db
            .doc('clinics/' + s.c.clinicId)
            .update({ status: 'INACTIVE' });
        if (change === 'plan')
          await db
            .doc('clinics/' + s.c.clinicId)
            .update({ entitlementMode: 'RESTRICTED' });
        return { templates: [s.template], nextCursor: null };
      });
      await s.worker.run(queued.id);
      expect(await s.job(queued.id)).toMatchObject({
        status: 'SUPERSEDED',
        workPending: false,
      });
      expect(await s.state()).toMatchObject({
        trusted: false,
        activeSnapshot: null,
      });
      expect(
        (await db.collection(`clinics/${s.c.clinicId}/messageTemplates`).get())
          .empty,
      ).toBe(true);
    },
  );
  it('rechecks authority before reading and does not borrow another operator session', async () => {
    const s = await setup(),
      queued = await s.queue();
    await db
      .doc('authSessions/' + s.c.sid)
      .update({ revokedAt: s.now().toISOString() });
    await s.worker.run(queued.id);
    expect(s.read).not.toHaveBeenCalled();
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUPERSEDED',
      workPending: false,
    });
  });
  it('retries read-only provider errors with bounded backoff, then releases a failed refresh', async () => {
    const s = await setup(),
      queued = await s.queue();
    s.read.mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'Synthetic read failure',
        true,
        { retryAfterSeconds: 30 },
      ),
    );
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      pageAttempts: 1,
    });
    await s.worker.run(queued.id);
    expect(s.read).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) {
      s.advance(600000);
      await s.worker.drain();
    }
    expect(s.read).toHaveBeenCalledTimes(5);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'FAILED',
      workPending: false,
      pageAttempts: 5,
    });
    expect(await s.state()).toMatchObject({
      trusted: false,
      refreshJobId: null,
    });
  });
  it('recovers an expired read lease while refusing the late old result', async () => {
    const s = await setup(),
      queued = await s.queue();
    let release!: (page: ProviderTemplatePage) => void, started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    s.read.mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const old = s.worker.run(queued.id);
    await ready;
    s.advance(120001);
    await s.worker.drain();
    release({
      templates: [{ ...s.template, name: 'late_stale_result' }],
      nextCursor: null,
    });
    await old;
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 2,
      templateCount: 1,
    });
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toMatchObject([
      { providerTemplateName: s.template.name },
    ]);
  });
  it('rejects stale account approvals immediately and keeps other clinics isolated', async () => {
    const s = await setup(),
      queued = await s.queue();
    await s.worker.run(queued.id);
    const other = await fixture();
    expect(await s.service.evidence(s.c.actor, other.clinicId)).toEqual([]);
    await expect(
      s.service.status(s.c.actor, other.clinicId, queued.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      s.service.evidence(other.actor, s.c.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.service.capabilities(other.actor, s.c.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await s.connections.save(s.c.actor, s.c.clinicId, input());
    expect(await s.service.evidence(s.c.actor, s.c.clinicId)).toEqual([]);
    expect(await s.service.capabilities(s.c.actor, s.c.clinicId)).toMatchObject(
      { reminderReady: false },
    );
  });
  it('enforces authenticated HTTP scope, strict input and redacted asynchronous progress', async () => {
    const s = await setup(),
      app = createFirebaseApplication({
        access,
        templateCatalogue: s.service,
        sessions: new AuthSessionService(db, authProvider),
        rateLimiter: new AuthRateLimiter(db),
        allowedOrigins: [],
        secureCookies: false,
        readiness: () => Promise.resolve(),
      });
    const base = `/api/v1/platform/clinics/${s.c.clinicId}/whatsapp`,
      headers = { authorization: 'Bearer ' + s.c.token };
    expect((await request(app).get(base + '/templates')).status).toBe(401);
    expect(
      (
        await request(app)
          .post(base + '/message-options/refresh/async')
          .set(headers)
          .send({ approvalStatus: 'APPROVED' })
      ).status,
    ).toBe(400);
    const queued = await request(app)
      .post(base + '/message-options/refresh/async')
      .set(headers)
      .send({});
    expect(queued.status).toBe(202);
    const body = queued.body as { id: string };
    const status = await request(app)
      .get(base + '/template-operations/' + body.id)
      .set(headers);
    expect(status.status).toBe(200);
    expect(JSON.stringify(status.body)).not.toMatch(
      /actor|cursor|accessToken|leaseId|wabaId/,
    );
    const clinic = await fixture();
    expect(
      (
        await request(app)
          .get(base + '/message-options')
          .set({ authorization: 'Bearer ' + clinic.token })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/whatsapp/templates/capabilities')
          .set({
            authorization: 'Bearer ' + clinic.token,
            'x-clinic-id': clinic.clinicId,
          })
      ).status,
    ).toBe(200);
    const unavailable = new FirebaseTemplateCatalogueService(
      db,
      access,
      s.connections,
      appId,
      false,
      s.now,
    );
    await expect(
      unavailable.queueRefresh(s.c.actor, s.c.clinicId, {}),
    ).rejects.toMatchObject({ status: 503 });
  });
});
