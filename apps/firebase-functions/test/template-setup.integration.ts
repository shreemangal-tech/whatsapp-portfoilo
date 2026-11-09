import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { Argon2PasswordHasher } from '@clinic/security';
import { conditionalTransaction } from '@clinic/firestore';
import { FirebasePurgeWorker } from '../src/record-deletion/purge-worker.js';
import {
  MessagingProviderError,
  type CreateProviderTemplateInput,
  type ProviderTemplate,
} from '@clinic/whatsapp';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseTemplateCatalogueService } from '../src/whatsapp/template-catalogue.service.js';
import { FirebaseTemplateSyncWorker } from '../src/whatsapp/template-sync-worker.service.js';
import { FirebaseTemplateSetupService } from '../src/whatsapp/template-setup.service.js';
import { FirebaseTemplateSetupWorker } from '../src/whatsapp/template-setup-worker.service.js';
import { FirebaseTemplateCompatibility } from '../src/whatsapp/template-compatibility.service.js';
import {
  providerMessageOptionSchema,
  providerMessageRefreshSchema,
} from '@clinic/contracts';
import { templateSetupJobSchema } from '../src/whatsapp/template-setup-records.js';
import {
  templateBlueprintSchema,
  type TemplateBlueprint,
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
  operator = 'test-setup-' + randomUUID(),
  directoryRef = db.doc('referenceData/templateBlueprints');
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
async function setup(
  options: {
    bp?: TemplateBlueprint;
    wabaId?: string;
    remote?: ProviderTemplate[];
  } = {},
) {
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
  await connections.save(
    c.actor,
    c.clinicId,
    input(options.wabaId ? { wabaId: options.wabaId } : {}),
  );
  await connections.validate(c.actor, c.clinicId);
  await edit(c, {
    phoneRegistrationStatus: 'REGISTERED',
    subscriptionStatus: 'SUBSCRIBED',
    callbackAppId: appId,
    callbackVerifiedAt: now().toISOString(),
    connectionStatus: 'CONNECTED',
  });
  const bp =
    options.bp ??
    templateBlueprintSchema.parse({
      id: randomUUID(),
      code: randomUUID(),
      title: 'Configured reminder',
      description: 'Configured reminder option',
      languageLabel: 'English',
      isActive: true,
      sortOrder: 0,
      input: {
        name: 'reminder_' + randomUUID().replaceAll('-', ''),
        languageCode: 'en_US',
        bodyText: 'Hello {{1}}',
        exampleValues: ['Configured example'],
        purpose: 'APPOINTMENT_REMINDER',
        parameterMappings: ['PATIENT_NAME'],
      },
    });
  await replaceTemplateBlueprintDirectory(db, { items: [bp] }, operator);
  const remote = options.remote ?? [];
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
      Promise.resolve({ templates: structuredClone(remote), nextCursor: null }),
  });
  const service = new FirebaseTemplateSetupService(catalogue);
  const fact = (): ProviderTemplate => ({
    name: bp.input.name,
    languageCode: bp.input.languageCode,
    status: 'PENDING',
    category: 'UTILITY',
    components: [{ type: 'BODY', text: bp.input.bodyText }],
  });
  const create = vi
    .fn<(arg: CreateProviderTemplateInput) => Promise<ProviderTemplate>>()
    .mockImplementation(() => {
      const value = fact();
      remote.push(value);
      return Promise.resolve(value);
    });
  const worker = new FirebaseTemplateSetupWorker(service, {
    createTemplate: create,
  });
  const queue = () => service.queue(c.actor, c.clinicId, bp.id, {});
  const job = async (id: string) =>
    templateSetupJobSchema.parse((await service.ref(id).get()).data());
  const advance = (ms: number) => {
    clock += ms;
  };
  const drive = async (id: string) => {
    for (let i = 0; i < 24; i++) {
      const row = await job(id);
      if (!row.workPending || row.nextAttemptAt > now().toISOString())
        return row;
      if (row.syncJobId) await sync.run(row.syncJobId);
      await worker.run(id);
    }
    throw new Error('SETUP_DID_NOT_SETTLE');
  };
  const preflight = async (id: string) => {
    const row = await job(id);
    if (!row.syncJobId) throw new Error('MISSING_SYNC');
    await sync.run(row.syncJobId);
  };
  return {
    c,
    bp,
    now,
    connections,
    catalogue,
    sync,
    service,
    worker,
    create,
    fact,
    remote,
    queue,
    job,
    drive,
    preflight,
    advance,
  };
}
const timeout = () =>
  new MessagingProviderError(
    'PROVIDER_TRANSIENT_FAILURE',
    'Synthetic timeout',
    true,
    { sendOutcome: 'UNKNOWN' },
  );
async function password(s: Awaited<ReturnType<typeof setup>>) {
  const value = 'Synthetic-confirmation-123!';
  await db
    .doc('users/' + s.c.uid)
    .update({ passwordHash: await new Argon2PasswordHasher().hash(value) });
  return value;
}
async function resolution(
  s: Awaited<ReturnType<typeof setup>>,
  id: string,
  outcome: 'APPLIED' | 'NOT_APPLIED',
) {
  const row = await s.job(id);
  if (!row.leaseId) throw new Error('MISSING_DISPATCH_LEASE');
  return {
    outcome,
    evidenceReference: 'synthetic-settled-evidence/' + randomUUID(),
    requestsSettled: true,
    expectedConnectionRevision: (await stored(s.c)).revision,
    expectedLeaseId: row.leaseId,
    password: await password(s),
  };
}

describe('retained completed template API contracts', () => {
  const compatibility = (s: Awaited<ReturnType<typeof setup>>) =>
    new FirebaseTemplateCompatibility(s.catalogue, s.service, s.sync, s.worker);
  it('returns the completed configured option and reconciles a retry without another provider create', async () => {
    const s = await setup(),
      api = compatibility(s);
    const created = providerMessageOptionSchema.parse(
      await api.configure(s.c.actor, s.c.clinicId, s.bp.id, {}),
    );
    expect(created).toMatchObject({ id: s.bp.id, status: 'WAITING_FOR_META' });
    expect(created.configuredTemplateId).not.toBeNull();
    expect(s.create).toHaveBeenCalledTimes(1);
    expect(
      await s.catalogue.capabilities(s.c.actor, s.c.clinicId),
    ).toMatchObject({ reminderReady: false });
    const remote = s.remote[0];
    if (!remote) throw new Error('TEST_PROVIDER_FACT_REQUIRED');
    remote.status = 'APPROVED';
    const retried = await api.configure(s.c.actor, s.c.clinicId, s.bp.id, {});
    expect(retried).toMatchObject({
      id: s.bp.id,
      status: 'READY',
      configuredTemplateId: created.configuredTemplateId,
    });
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it('returns all pages and the real snapshot timestamp in the retained refresh body', async () => {
    const s = await setup(),
      read = vi
        .fn()
        .mockResolvedValueOnce({
          templates: [s.fact()],
          nextCursor: 'synthetic-page-2',
        })
        .mockResolvedValueOnce({ templates: [], nextCursor: null }),
      sync = new FirebaseTemplateSyncWorker(s.catalogue, {
        listTemplatesPage: read,
      }),
      api = new FirebaseTemplateCompatibility(
        s.catalogue,
        s.service,
        sync,
        s.worker,
      ),
      result = providerMessageRefreshSchema.parse(
        await api.refresh(s.c.actor, s.c.clinicId, {}),
      );
    expect(read).toHaveBeenCalledTimes(2);
    expect(result.templates).toHaveLength(1);
    expect(result.templates[0]).toMatchObject({
      approvalStatus: 'PENDING',
      providerTemplateName: s.bp.input.name,
    });
    expect(result.options).toHaveLength(1);
    expect(result.synchronizedAt).toBe(s.now().toISOString());
    expect(JSON.stringify(result)).not.toMatch(
      /accessToken|providerFact|sessionId|actor/,
    );
  });
  it('reports an uncertain provider create with progress and never submits it again on a retained retry', async () => {
    const s = await setup(),
      api = compatibility(s);
    s.create.mockRejectedValue(timeout());
    await expect(
      api.configure(s.c.actor, s.c.clinicId, s.bp.id, {}),
    ).rejects.toMatchObject({
      status: 503,
      code: 'PROVIDER_TRANSIENT_FAILURE',
    });
    await expect(
      api.configure(s.c.actor, s.c.clinicId, s.bp.id, {}),
    ).rejects.toMatchObject({ status: 503 });
    expect(s.create).toHaveBeenCalledTimes(1);
    const jobs = await db
      .collection('whatsappTemplateSetupJobs')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    expect(jobs.size).toBe(1);
    expect(jobs.docs[0]?.data().status).toBe('UNCERTAIN');
    await expect(
      conditionalTransaction(db, async (tx) => {
        await tx.get(db.doc('clinics/' + s.c.clinicId));
        await new FirebasePurgeWorker(db).assertClinicIdle(tx, s.c.clinicId);
      }),
    ).rejects.toMatchObject({ code: 'DELETION_BLOCKED' });
  });
  it('keeps a retryable read pending, respects backoff, and exposes its original progress URL', async () => {
    const s = await setup(),
      read = vi
        .fn()
        .mockRejectedValue(
          new MessagingProviderError(
            'PROVIDER_TRANSIENT_FAILURE',
            'Synthetic read timeout',
            true,
          ),
        ),
      sync = new FirebaseTemplateSyncWorker(s.catalogue, {
        listTemplatesPage: read,
      }),
      api = new FirebaseTemplateCompatibility(
        s.catalogue,
        s.service,
        sync,
        s.worker,
      );
    await expect(
      api.refresh(s.c.actor, s.c.clinicId, {}),
    ).rejects.toHaveProperty(
      'details.progressUrl',
      expect.stringContaining('/template-operations/'),
    );
    expect(read).toHaveBeenCalledTimes(1);
    const rows = await db
      .collection('whatsappTemplateSyncJobs')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    expect(rows.docs[0]?.data()).toMatchObject({
      status: 'PENDING',
      workPending: true,
      pageAttempts: 1,
    });
  });
  it('rejects an authority or connection change before publishing a successful response', async () => {
    const s = await setup(),
      read = vi.fn().mockImplementation(async () => {
        await edit(s.c, { providerReviewRequired: true });
        return { templates: [], nextCursor: null };
      }),
      sync = new FirebaseTemplateSyncWorker(s.catalogue, {
        listTemplatesPage: read,
      }),
      api = new FirebaseTemplateCompatibility(
        s.catalogue,
        s.service,
        sync,
        s.worker,
      );
    await expect(
      api.refresh(s.c.actor, s.c.clinicId, {}),
    ).rejects.toMatchObject({ status: 503 });
    expect(
      (await s.catalogue.stateRef(s.c.clinicId).get()).data()?.trusted,
    ).toBe(false);
    expect(s.create).not.toHaveBeenCalled();
  });
  it('returns retained 201 bodies over HTTP and keeps explicit 202 background aliases', async () => {
    const s = await setup(),
      api = compatibility(s),
      app = createFirebaseApplication({
        access,
        templateCatalogue: s.catalogue,
        templateSetup: s.service,
        templateCompatibility: api,
        sessions: new AuthSessionService(db, authProvider),
        rateLimiter: new AuthRateLimiter(db),
        allowedOrigins: [],
        secureCookies: false,
        readiness: () => Promise.resolve(),
      }),
      base = `/api/v1/platform/clinics/${s.c.clinicId}/whatsapp/message-options`,
      headers = { authorization: 'Bearer ' + s.c.token };
    expect(
      (
        await request(app)
          .post(base + '/' + s.bp.id + '/setup')
          .send({})
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(base + '/refresh')
          .set(headers)
          .send({ status: 'APPROVED' })
      ).status,
    ).toBe(400);
    const response = await request(app)
      .post(base + '/' + s.bp.id + '/setup')
      .set(headers)
      .send({});
    expect(response.status).toBe(201);
    expect(providerMessageOptionSchema.parse(response.body).id).toBe(s.bp.id);
    const refreshed = await request(app)
      .post(base + '/refresh')
      .set(headers)
      .send({});
    expect(refreshed.status).toBe(201);
    expect(
      providerMessageRefreshSchema.parse(refreshed.body).options,
    ).toHaveLength(1);
    expect(
      (
        await request(app)
          .post(base + '/refresh/async')
          .set(headers)
          .send({})
      ).status,
    ).toBe(202);
  });
});
describe('durable native configured template setup', () => {
  it('submits configured content once and publishes readiness only from a later real catalogue approval', async () => {
    const s = await setup(),
      queued = await s.queue();
    const initial = await s.job(queued.id);
    if (!initial.syncJobId) throw new Error('MISSING_SYNC');
    await s.worker.wakeSync(initial.syncJobId);
    expect(s.create).not.toHaveBeenCalled();
    await s.preflight(queued.id);
    await s.worker.wakeSync(initial.syncJobId);
    const done = await s.drive(queued.id);
    expect(done).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      attempts: 1,
      refreshRequired: false,
    });
    expect(s.create).toHaveBeenCalledTimes(1);
    expect(s.create.mock.calls[0]?.[0]).toMatchObject({
      name: s.bp.input.name,
      bodyText: s.bp.input.bodyText,
      businessAccountId: (await stored(s.c)).wabaId,
    });
    expect(
      await s.catalogue.capabilities(s.c.actor, s.c.clinicId),
    ).toMatchObject({ reminderReady: false });
    expect(
      (await s.service.review(s.c.actor, s.c.clinicId, queued.id)).operation,
    ).toMatchObject({ templateId: done.templateId, requiresReview: false });
    const asset = s.remote[0];
    if (!asset) throw new Error('MISSING_REMOTE_ASSET');
    asset.status = 'APPROVED';
    const refresh = await s.catalogue.queueRefresh(s.c.actor, s.c.clinicId, {});
    await s.sync.run(refresh.id);
    expect(
      await s.catalogue.capabilities(s.c.actor, s.c.clinicId),
    ).toMatchObject({ reminderReady: true });
    expect((await s.queue()).id).toBe(queued.id);
  });
  it('exposes actual provider reclassification as a configuration review without granting readiness', async () => {
    const s = await setup();
    s.create.mockImplementation(() => {
      const fact = { ...s.fact(), category: 'MARKETING', status: 'APPROVED' };
      s.remote.push(fact);
      return Promise.resolve(fact);
    });
    const queued = await s.queue();
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      failureCode: 'WHATSAPP_TEMPLATE_CONFIGURATION_REVIEW_REQUIRED',
      refreshRequired: false,
    });
    expect(
      await s.catalogue.capabilities(s.c.actor, s.c.clinicId),
    ).toMatchObject({ reminderReady: false });
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it.each(['normalized', 'altered'])(
    'associates confirmed creation only with compatible actual content: %s',
    async (kind) => {
      const s = await setup();
      s.bp.input.bodyText = 'Hello\r\n{{1}}';
      await replaceTemplateBlueprintDirectory(db, { items: [s.bp] }, operator);
      s.create.mockImplementation(() => {
        const acknowledged = s.fact();
        s.remote.push({
          ...acknowledged,
          status: 'APPROVED',
          components: [
            {
              type: 'BODY',
              text: kind === 'normalized' ? 'Hello\n{{1}}' : 'Different {{1}}',
            },
          ],
        });
        return Promise.resolve(acknowledged);
      });
      const queued = await s.queue(),
        done = await s.drive(queued.id);
      expect(done).toMatchObject({
        status: 'SUCCEEDED',
        result: 'CREATED',
        refreshRequired: false,
        failureCode:
          kind === 'normalized'
            ? null
            : 'WHATSAPP_TEMPLATE_CONFIGURATION_REVIEW_REQUIRED',
      });
      expect(
        await s.catalogue.capabilities(s.c.actor, s.c.clinicId),
      ).toMatchObject({ reminderReady: kind === 'normalized' });
      expect(s.create).toHaveBeenCalledTimes(1);
    },
  );
  it('does not recreate existing or disabled historical identities', async () => {
    const s = await setup();
    s.remote.push(s.fact());
    const first = await s.queue();
    expect(await s.drive(first.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'EXISTING',
      attempts: 0,
    });
    s.remote.splice(0);
    await edit(s.c, { businessAccountName: 'Changed configuration revision' });
    const next = await s.queue();
    expect(next.id).not.toBe(first.id);
    expect(await s.drive(next.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'EXISTING',
      attempts: 0,
    });
    expect(s.create).not.toHaveBeenCalled();
    expect(await s.catalogue.evidence(s.c.actor, s.c.clinicId)).toMatchObject([
      { approvalStatus: 'DISABLED' },
    ]);
  });
  it('deduplicates 100 setup requests and competing worker claims across independent clients', async () => {
    const s = await setup(),
      otherCatalogue = new FirebaseTemplateCatalogueService(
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
      );
    const other = new FirebaseTemplateSetupService(otherCatalogue),
      otherWorker = new FirebaseTemplateSetupWorker(other, {
        createTemplate: s.create,
      });
    const replies = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? s.service : other).queue(s.c.actor, s.c.clinicId, s.bp.id, {}),
      ),
    );
    expect(new Set(replies.map((row) => row.id)).size).toBe(1);
    const first = replies[0];
    if (!first) throw new Error('MISSING_OPERATION');
    await s.preflight(first.id);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? s.worker : otherWorker).run(first.id),
      ),
    );
    expect(s.create).toHaveBeenCalledTimes(1);
    expect(await s.drive(first.id)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
    });
  }, 60000);
  it('prevents sibling clinics from submitting the same shared-account identity concurrently', async () => {
    const a = await setup(),
      b = await setup({
        bp: a.bp,
        wabaId: (await stored(a.c)).wabaId,
        remote: a.remote,
      });
    const qa = await a.queue(),
      qb = await b.queue();
    await Promise.all([a.preflight(qa.id), b.preflight(qb.id)]);
    await Promise.all([a.worker.run(qa.id), b.worker.run(qb.id)]);
    expect(a.create.mock.calls.length + b.create.mock.calls.length).toBe(1);
    const rows = [await a.job(qa.id), await b.job(qb.id)];
    expect(
      rows.some((row) => row.failureCode === 'WHATSAPP_TEMPLATE_ACCOUNT_BUSY'),
    ).toBe(true);
    await a.drive(qa.id);
    await b.drive(qb.id);
    const losing =
      rows[0]?.failureCode === 'WHATSAPP_TEMPLATE_ACCOUNT_BUSY' ? a : b;
    const retried = await losing.queue();
    expect(await losing.drive(retried.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'EXISTING',
    });
    expect(a.create.mock.calls.length + b.create.mock.calls.length).toBe(1);
  }, 60000);
  it('rejects a conflicting real provider name and another active purpose without a mutation', async () => {
    const s = await setup();
    s.remote.push({
      ...s.fact(),
      components: [{ type: 'BODY', text: 'Different provider content' }],
    });
    const conflict = await s.queue();
    expect(await s.drive(conflict.id)).toMatchObject({
      status: 'FAILED',
      failureCode: 'WHATSAPP_TEMPLATE_NAME_CONFLICT',
    });
    const another = await setup(),
      other = templateBlueprintSchema.parse({
        ...another.bp,
        id: randomUUID(),
        code: randomUUID(),
        input: {
          ...another.bp.input,
          name: 'other_' + randomUUID().replaceAll('-', ''),
        },
      });
    await replaceTemplateBlueprintDirectory(
      db,
      { items: [another.bp, other] },
      operator,
    );
    another.remote.push({ ...another.fact(), name: other.input.name });
    const purpose = await another.queue();
    expect(await another.drive(purpose.id)).toMatchObject({
      status: 'FAILED',
      failureCode: 'WHATSAPP_MESSAGE_OPTION_PURPOSE_ALREADY_SETUP',
    });
    expect(s.create).not.toHaveBeenCalled();
    expect(another.create).not.toHaveBeenCalled();
  });
  it.each([
    'session',
    'role',
    'plan',
    'connection',
    'option',
    'captured-input',
  ])('rechecks %s changes before a provider mutation', async (change) => {
    const s = await setup(),
      queued = await s.queue();
    await s.preflight(queued.id);
    if (change === 'session')
      await db
        .doc('authSessions/' + s.c.sid)
        .update({ revokedAt: s.now().toISOString() });
    if (change === 'role')
      await db.doc('users/' + s.c.uid).update({ 'profile.platformRole': null });
    if (change === 'plan')
      await db
        .doc('clinics/' + s.c.clinicId)
        .update({ entitlementMode: 'RESTRICTED' });
    if (change === 'connection')
      await edit(s.c, { businessAccountName: 'Connection changed' });
    if (change === 'option')
      await replaceTemplateBlueprintDirectory(
        db,
        {
          items: [
            { ...s.bp, input: { ...s.bp.input, bodyText: 'Changed {{1}}' } },
          ],
        },
        operator,
      );
    if (change === 'captured-input')
      await s.service
        .ref(queued.id)
        .update({ 'input.bodyText': 'Corrupted {{1}}' });
    await s.worker.run(queued.id);
    expect(await s.job(queued.id)).toMatchObject({
      status: 'SUPERSEDED',
      attempts: 0,
    });
    expect(s.create).not.toHaveBeenCalled();
  });
  it('retries only explicit known 4xx rejections, with fresh catalogue checks and a five-attempt bound', async () => {
    const s = await setup();
    s.create.mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rejection',
        true,
        {
          httpStatus: 429,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 30,
        },
      ),
    );
    const queued = await s.queue();
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'CHECKING',
      attempts: 1,
    });
    await s.worker.run(queued.id);
    expect(s.create).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) {
      s.advance(600000);
      await s.drive(queued.id);
    }
    expect(await s.job(queued.id)).toMatchObject({
      status: 'FAILED',
      attempts: 5,
      workPending: false,
    });
    expect(s.create).toHaveBeenCalledTimes(5);
    const row = await s.job(queued.id);
    expect((await s.service.mutationRef(row.identity).get()).exists).toBe(
      false,
    );
  });
  it.each(['timeout', 'server-error', 'malformed-success'])(
    'quarantines %s instead of blindly repeating POST',
    async (kind) => {
      const s = await setup();
      if (kind === 'timeout') s.create.mockRejectedValue(timeout());
      if (kind === 'server-error')
        s.create.mockRejectedValue(
          new MessagingProviderError(
            'PROVIDER_TRANSIENT_FAILURE',
            'Synthetic ambiguous 5xx',
            true,
            { httpStatus: 503, sendOutcome: 'KNOWN_REJECTED' },
          ),
        );
      if (kind === 'malformed-success')
        s.create.mockResolvedValue({
          ...s.fact(),
          name: 'unexpected_identity',
        });
      const queued = await s.queue();
      expect(await s.drive(queued.id)).toMatchObject({
        status: 'UNCERTAIN',
        attempts: 1,
      });
      s.advance(600000);
      await s.worker.drain();
      expect(s.create).toHaveBeenCalledTimes(1);
      expect((await s.queue()).id).toBe(queued.id);
    },
  );
  it('honors bounded Retry-After and releases definitely rejected requests', async () => {
    const s = await setup();
    s.create.mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rejection',
        true,
        {
          httpStatus: 429,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 601,
        },
      ),
    );
    const queued = await s.queue();
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'FAILED',
      attempts: 1,
    });
    const row = await s.job(queued.id);
    expect((await s.service.mutationRef(row.identity).get()).exists).toBe(
      false,
    );
  });
  it('quarantines an expired dispatch but accepts its late original acknowledgement without a resend', async () => {
    const s = await setup(),
      queued = await s.queue();
    await s.preflight(queued.id);
    let release!: (fact: ProviderTemplate) => void, started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    s.create.mockImplementation(() => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const pending = s.worker.run(queued.id);
    await ready;
    s.advance(120001);
    await s.worker.drain();
    expect(await s.job(queued.id)).toMatchObject({ status: 'UNCERTAIN' });
    s.remote.push(s.fact());
    release(s.fact());
    await pending;
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      attempts: 1,
    });
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it('releases an uncertain reservation when the late original response explicitly rejects the request', async () => {
    const s = await setup(),
      queued = await s.queue();
    await s.preflight(queued.id);
    let reject!: (error: Error) => void, started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    s.create.mockImplementation(() => {
      started();
      return new Promise((_resolve, rejectRequest) => {
        reject = rejectRequest;
      });
    });
    const running = s.worker.run(queued.id);
    await ready;
    s.advance(120001);
    await s.worker.drain();
    expect(await s.job(queued.id)).toMatchObject({ status: 'UNCERTAIN' });
    reject(
      new MessagingProviderError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'Synthetic explicit rejection',
        false,
        { httpStatus: 401, sendOutcome: 'KNOWN_REJECTED' },
      ),
    );
    await running;
    const done = await s.job(queued.id);
    expect(done).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect((await s.service.mutationRef(done.identity).get()).exists).toBe(
      false,
    );
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it('records an acknowledgement after authority revocation without publishing unverified readiness', async () => {
    const s = await setup();
    s.create.mockImplementation(async () => {
      await db
        .doc('authSessions/' + s.c.sid)
        .update({ revokedAt: s.now().toISOString() });
      return s.fact();
    });
    const queued = await s.queue();
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      refreshRequired: true,
      templateId: null,
    });
    expect((await s.job(queued.id)).providerFact?.name).toBe(s.bp.input.name);
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it('allows a new authorized setup to finish a confirmed normalized asset after original-session revocation without another POST', async () => {
    const s = await setup();
    s.bp.input.bodyText = 'Hello\r\n{{1}}';
    await replaceTemplateBlueprintDirectory(db, { items: [s.bp] }, operator);
    s.create.mockImplementation(async () => {
      await db
        .doc('authSessions/' + s.c.sid)
        .update({ revokedAt: s.now().toISOString() });
      return s.fact();
    });
    const first = await s.queue();
    expect(await s.drive(first.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      refreshRequired: true,
    });
    s.remote.push({
      ...s.fact(),
      status: 'APPROVED',
      components: [{ type: 'BODY', text: 'Hello\n{{1}}' }],
    });
    const operatorUser = await fixture();
    await db
      .doc('users/' + operatorUser.uid)
      .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
    const actor = await access.authenticate('Bearer ' + operatorUser.token);
    const followup = await s.service.queue(actor, s.c.clinicId, s.bp.id, {});
    expect(followup.id).not.toBe(first.id);
    expect(await s.drive(followup.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'EXISTING',
      attempts: 0,
      refreshRequired: false,
    });
    expect(await s.catalogue.capabilities(actor, s.c.clinicId)).toMatchObject({
      reminderReady: true,
    });
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it('requires password and settled lease evidence, then resolves NOT_APPLIED with exact replay and no send', async () => {
    const s = await setup();
    s.create.mockRejectedValue(timeout());
    const queued = await s.queue();
    await s.drive(queued.id);
    const body = await resolution(s, queued.id, 'NOT_APPLIED');
    await expect(
      s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, {
        ...body,
        password: 'Wrong password',
      }),
    ).rejects.toMatchObject({ code: 'PASSWORD_CONFIRMATION_FAILED' });
    await expect(
      s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, body),
    ).rejects.toMatchObject({
      code: 'WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT',
    });
    s.advance(120001);
    expect(
      (await s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, body))
        .operation.status,
    ).toBe('FAILED');
    expect(
      (await s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, body))
        .reconciliation?.outcome,
    ).toBe('NOT_APPLIED');
    await expect(
      s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, {
        ...body,
        outcome: 'APPLIED',
      }),
    ).rejects.toMatchObject({
      code: 'WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT',
    });
    expect(s.create).toHaveBeenCalledTimes(1);
    const row = await s.job(queued.id);
    expect((await s.service.mutationRef(row.identity).get()).exists).toBe(
      false,
    );
  });
  it('rejects stale connection/lease evidence and a password changed during confirmation', async () => {
    const s = await setup();
    s.create.mockRejectedValue(timeout());
    const queued = await s.queue();
    await s.drive(queued.id);
    const body = await resolution(s, queued.id, 'NOT_APPLIED');
    s.advance(120001);
    await expect(
      s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, {
        ...body,
        expectedLeaseId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: 'WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT',
    });
    await edit(s.c, { businessAccountName: 'Changed during review' });
    await expect(
      s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, body),
    ).rejects.toMatchObject({
      code: 'WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT',
    });
    const hasher = new Argon2PasswordHasher(),
      verify = hasher.verifySafely.bind(hasher);
    vi.spyOn(hasher, 'verifySafely').mockImplementation(async (hash, value) => {
      const result = await verify(hash, value);
      await db.doc('users/' + s.c.uid).update({
        passwordHash: await hasher.hash('Different synthetic password!'),
      });
      return result;
    });
    const guarded = new FirebaseTemplateSetupService(s.catalogue, hasher);
    await expect(
      guarded.reconcile(s.c.actor, s.c.clinicId, queued.id, {
        ...body,
        expectedConnectionRevision: (await stored(s.c)).revision,
      }),
    ).rejects.toMatchObject({ code: 'PASSWORD_CONFIRMATION_FAILED' });
    expect(await s.job(queued.id)).toMatchObject({
      status: 'UNCERTAIN',
      reconciliation: null,
    });
  });
  it('does not let operator resolution overwrite a provider response arriving during password confirmation', async () => {
    const s = await setup(),
      queued = await s.queue();
    await s.preflight(queued.id);
    let releaseProvider!: (fact: ProviderTemplate) => void,
      providerStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      providerStarted = resolve;
    });
    s.create.mockImplementation(() => {
      providerStarted();
      return new Promise((resolve) => {
        releaseProvider = resolve;
      });
    });
    const running = s.worker.run(queued.id);
    await started;
    s.advance(120001);
    await s.worker.drain();
    const body = await resolution(s, queued.id, 'NOT_APPLIED'),
      hasher = new Argon2PasswordHasher();
    let releasePassword!: () => void, passwordStarted!: () => void;
    const inspecting = new Promise<void>((resolve) => {
      passwordStarted = resolve;
    });
    vi.spyOn(hasher, 'verifySafely').mockImplementation(() => {
      passwordStarted();
      return new Promise((resolve) => {
        releasePassword = () => {
          resolve(true);
        };
      });
    });
    const guarded = new FirebaseTemplateSetupService(s.catalogue, hasher);
    const outcome = guarded
      .reconcile(s.c.actor, s.c.clinicId, queued.id, body)
      .then(
        () => 'unexpected-success',
        (error: unknown) => error,
      );
    await inspecting;
    s.remote.push(s.fact());
    releaseProvider(s.fact());
    await running;
    releasePassword();
    expect(await outcome).toMatchObject({
      code: 'WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT',
    });
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      reconciliation: null,
    });
    expect(s.create).toHaveBeenCalledTimes(1);
  });
  it('preserves the provider fact if the clinic is removed during the external request', async () => {
    const s = await setup();
    s.create.mockImplementation(async () => {
      await db.recursiveDelete(db.doc('clinics/' + s.c.clinicId));
      return s.fact();
    });
    const queued = await s.queue();
    expect(await s.drive(queued.id)).toMatchObject({
      status: 'SUCCEEDED',
      result: 'CREATED',
      refreshRequired: true,
    });
    expect((await s.job(queued.id)).providerFact?.name).toBe(s.bp.input.name);
    expect((await db.doc('clinics/' + s.c.clinicId).get()).exists).toBe(false);
  });
  it.each([true, false])(
    'APPLIED evidence never fabricates approval; actual asset observable=%s',
    async (observable) => {
      const s = await setup();
      s.create.mockRejectedValue(timeout());
      const queued = await s.queue();
      await s.drive(queued.id);
      if (observable) s.remote.push({ ...s.fact(), status: 'APPROVED' });
      const body = await resolution(s, queued.id, 'APPLIED');
      s.advance(120001);
      await s.service.reconcile(s.c.actor, s.c.clinicId, queued.id, body);
      expect(await s.drive(queued.id)).toMatchObject({
        status: 'SUCCEEDED',
        result: 'RECONCILED',
        refreshRequired: !observable,
      });
      expect(
        await s.catalogue.capabilities(s.c.actor, s.c.clinicId),
      ).toMatchObject({ reminderReady: observable });
      expect(s.create).toHaveBeenCalledTimes(1);
    },
  );
  it('enforces HTTP authentication, tenant scope, strict configured input and secret-safe review', async () => {
    const s = await setup(),
      other = await fixture(),
      app = createFirebaseApplication({
        access,
        templateSetup: s.service,
        sessions: new AuthSessionService(db, authProvider),
        rateLimiter: new AuthRateLimiter(db),
        allowedOrigins: [],
        secureCookies: false,
        readiness: () => Promise.resolve(),
      });
    const base = `/api/v1/platform/clinics/${s.c.clinicId}/whatsapp`,
      path = base + '/message-options/' + s.bp.id + '/setup/async',
      headers = { authorization: 'Bearer ' + s.c.token };
    expect((await request(app).post(path).send({})).status).toBe(401);
    expect(
      (
        await request(app)
          .post(path)
          .set({ authorization: 'Bearer ' + other.token })
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(path)
          .set(headers)
          .send({ approvalStatus: 'APPROVED', name: 'client_name' })
      ).status,
    ).toBe(400);
    const queued = await request(app).post(path).set(headers).send({});
    expect(queued.status).toBe(202);
    const body = queued.body as { id: string };
    const review = await request(app)
      .get(base + '/template-setups/' + body.id)
      .set(headers);
    expect(review.status).toBe(200);
    expect(JSON.stringify(review.body)).not.toMatch(
      /accessToken|exampleValues|bodyText|providerFact|actor|sessionId/,
    );
    await db
      .doc('users/' + other.uid)
      .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
    const owner = await access.authenticate('Bearer ' + other.token);
    await expect(
      s.service.review(owner, other.clinicId, body.id),
    ).rejects.toMatchObject({ status: 404 });
  });
});
