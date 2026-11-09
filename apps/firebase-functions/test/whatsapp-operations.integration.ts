import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  MessagingProviderError,
  type MessagingProvider,
} from '@clinic/whatsapp';
import { FirebaseWhatsAppOperationsService } from '../src/whatsapp/operations.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { whatsAppOperationRecordSchema } from '../src/whatsapp/operation-records.js';
import { WhatsAppAccountGate } from '../src/whatsapp/account-gate.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  vault,
  authProvider,
  fixture,
  input,
  service,
  stored,
  edit,
  at,
  type Fixture,
} from './helpers/whatsapp-fixture.js';

function setup() {
  const provider = {
    registerPhoneNumber: vi
      .fn<MessagingProvider['registerPhoneNumber']>()
      .mockResolvedValue(undefined),
    subscribeBusinessAccount: vi
      .fn<MessagingProvider['subscribeBusinessAccount']>()
      .mockResolvedValue(undefined),
    unsubscribeBusinessAccount: vi
      .fn<MessagingProvider['unsubscribeBusinessAccount']>()
      .mockResolvedValue(undefined),
  };
  const connections = service({
    validateConnection: () => Promise.resolve({}),
  });
  let clock = Date.now();
  const ops = new FirebaseWhatsAppOperationsService(
    db,
    access,
    connections,
    vault,
    provider,
    () => new Date(clock),
  );
  return {
    provider,
    connections,
    ops,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
type Setup = ReturnType<typeof setup>;
async function ready(s: Setup, extra: Record<string, unknown> = {}) {
  const c = await fixture(),
    data = input(extra);
  await s.connections.save(c.actor, c.clinicId, data);
  await s.connections.validate(c.actor, c.clinicId);
  return { ...c, data };
}
async function prepared(
  s: Setup,
  c: Fixture,
  kind: 'register' | 'subscribe' | 'disconnect',
) {
  const spy = vi.spyOn(s.ops, 'run').mockResolvedValueOnce(undefined);
  try {
    await expect(s.ops[kind](c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_OPERATION_PENDING',
    });
  } finally {
    spy.mockRestore();
  }
  const id = (await stored(c)).operationId;
  if (!id) throw new Error('Expected durable operation');
  return id;
}
async function job(id: string) {
  return whatsAppOperationRecordSchema.parse(
    (await db.doc(`whatsappOperations/${id}`).get()).data(),
  );
}
const account = (waba: string) => new WhatsAppAccountGate(db).ref(waba);
const rejected = (status = 429, retryAfterSeconds = 0) =>
  new MessagingProviderError(
    status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_AUTHENTICATION_FAILED',
    'private-provider-message',
    status === 429,
    {
      httpStatus: status,
      sendOutcome: 'KNOWN_REJECTED',
      providerMessage: 'private-token',
      retryAfterSeconds,
    },
  );

describe('native durable WhatsApp provider mutations', () => {
  it('a sibling added between membership read and commit invalidates stale last-owner teardown', async () => {
    const s = setup(),
      c = await ready(s),
      sibling = await fixture();
    const gate = new WhatsAppAccountGate(db),
      original = gate.members.bind(gate);
    const spy = vi
      .spyOn(WhatsAppAccountGate.prototype, 'members')
      .mockImplementationOnce(async (tx, waba) => {
        const rows = await original(tx, waba);
        await s.connections.save(
          sibling.actor,
          sibling.clinicId,
          input({ wabaId: c.data.wabaId }),
        );
        return rows;
      });
    try {
      await s.ops.disconnect(c.actor, c.clinicId);
    } finally {
      spy.mockRestore();
    }
    expect(s.provider.unsubscribeBusinessAccount).not.toHaveBeenCalled();
    expect((await stored(c)).connectionStatus).toBe('DISABLED');
    expect((await stored(sibling)).connectionStatus).not.toBe('DISABLED');
  });
  it('revocation before intent commit rolls back the operation, account lock and registration PIN', async () => {
    const s = setup(),
      c = await ready(s),
      original = access.clinic.bind(access);
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementationOnce(async (...args) => {
        const result = await original(...args);
        await db
          .doc(`clinics/${c.clinicId}/members/${c.uid}`)
          .update({ status: 'DISABLED' });
        return result;
      });
    try {
      await expect(s.ops.register(c.actor, c.clinicId)).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      spy.mockRestore();
    }
    expect((await stored(c)).operationId).toBeNull();
    expect((await stored(c)).registrationPinCiphertext).toBeNull();
    expect(
      (
        await db
          .collection('whatsappOperations')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(0);
    expect((await account(c.data.wabaId).get()).exists).toBe(false);
  });
  it('corrupt no-external-call flags quarantine an account instead of skipping last-owner teardown', async () => {
    const s = setup(),
      c = await ready(s),
      id = await prepared(s, c, 'disconnect');
    await db
      .doc(`whatsappOperations/${id}`)
      .update({ externalRequired: false });
    await s.ops.run(id);
    expect(await job(id)).toMatchObject({
      status: 'UNCERTAIN',
      failureCode: 'WHATSAPP_CONNECTION_INCONSISTENT',
    });
    expect((await stored(c)).connectionStatus).not.toBe('DISABLED');
    expect(s.provider.unsubscribeBusinessAccount).not.toHaveBeenCalled();
  });
  it('oversized membership scans fail visibly before intent or external writes', async () => {
    const s = setup(),
      c = await ready(s),
      row = await stored(c),
      docs = Array.from({ length: 300 }, () =>
        db.doc(`clinics/${randomUUID()}/whatsappConnections/main`),
      );
    const batch = db.batch();
    for (const doc of docs)
      batch.create(doc, {
        ...row,
        id: randomUUID(),
        clinicId: doc.parent.parent?.id,
      });
    await batch.commit();
    try {
      await expect(s.ops.disconnect(c.actor, c.clinicId)).rejects.toMatchObject(
        { code: 'WHATSAPP_ACCOUNT_LIMIT' },
      );
    } finally {
      const cleanup = db.batch();
      for (const doc of docs) cleanup.delete(doc);
      await cleanup.commit();
    }
    expect((await stored(c)).operationId).toBeNull();
    expect(s.provider.unsubscribeBusinessAccount).not.toHaveBeenCalled();
  });
  it('registers with one encrypted PIN, subscribes, and retains successful DTO/idempotency', async () => {
    const s = setup(),
      c = await ready(s);
    await edit(c, { callbackVerifiedAt: at() });
    expect(await s.ops.register(c.actor, c.clinicId)).toMatchObject({
      phoneRegistrationStatus: 'REGISTERED',
      ready: false,
    });
    const row = await stored(c),
      secret = vault.open(c.clinicId, row.id, row);
    expect(secret.registrationPin).toMatch(/^\d{6}$/);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledWith({
      accessToken: c.data.accessToken,
      phoneNumberId: c.data.phoneNumberId,
      pin: secret.registrationPin,
    });
    expect(await s.ops.subscribe(c.actor, c.clinicId)).toMatchObject({
      ready: true,
      subscriptionStatus: 'SUBSCRIBED',
      operation: null,
    });
    await s.ops.register(c.actor, c.clinicId);
    await s.ops.subscribe(c.actor, c.clinicId);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    expect(s.provider.subscribeBusinessAccount).toHaveBeenCalledTimes(1);
  });
  it('independent duplicate workers dispatch one provider call', async () => {
    const s = setup(),
      c = await ready(s),
      id = await prepared(s, c, 'register');
    const secondConnections = new FirebaseWhatsAppConnectionService(
      secondDb,
      secondAccess,
      vault,
      null,
    );
    const other = new FirebaseWhatsAppOperationsService(
      secondDb,
      secondAccess,
      secondConnections,
      vault,
      s.provider,
    );
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => (i % 2 ? s.ops : other).run(id)),
    );
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    expect((await job(id)).status).toBe('SUCCEEDED');
    expect((await stored(c)).phoneRegistrationStatus).toBe('REGISTERED');
  });
  it('shared-account disconnect never unsubscribes another clinic and erases local secrets', async () => {
    const s = setup(),
      a = await ready(s),
      b = await ready(s, { wabaId: a.data.wabaId });
    const old = await stored(a);
    expect(await s.ops.disconnect(a.actor, a.clinicId)).toMatchObject({
      configured: false,
      connectionStatus: 'DISABLED',
      credentialsStatus: 'REVOKED',
    });
    expect(s.provider.unsubscribeBusinessAccount).not.toHaveBeenCalled();
    const after = await stored(a);
    expect(after.verifyTokenHash).toBeNull();
    expect(after.accessTokenCiphertext).not.toBe(old.accessTokenCiphertext);
    expect((await stored(b)).connectionStatus).not.toBe('DISABLED');
    await s.ops.disconnect(b.actor, b.clinicId);
    expect(s.provider.unsubscribeBusinessAccount).toHaveBeenCalledTimes(1);
  });
  it('shared WABA lock blocks additions, moves, replacement, validation and rotation while dispatch is pending', async () => {
    const s = setup(),
      c = await ready(s),
      sibling = await fixture();
    const id = await prepared(s, c, 'disconnect');
    for (const run of [
      () => s.connections.save(c.actor, c.clinicId, input()),
      () =>
        s.connections.save(
          sibling.actor,
          sibling.clinicId,
          input({ wabaId: c.data.wabaId }),
        ),
      () => s.connections.validate(c.actor, c.clinicId),
      () => s.connections.rotate(c.actor, c.clinicId),
    ])
      await expect(run()).rejects.toMatchObject({
        code: 'WHATSAPP_ACCOUNT_BUSY',
      });
    expect(
      (await s.connections.get(c.actor, c.clinicId)).operation,
    ).toMatchObject({ id, status: 'PENDING' });
    await s.ops.run(id);
    await expect(
      s.connections.save(
        sibling.actor,
        sibling.clinicId,
        input({ wabaId: c.data.wabaId }),
      ),
    ).resolves.toBeDefined();
  });
  it('competing shared-account disconnects preserve one unsubscribe and both local removals', async () => {
    const s = setup(),
      a = await ready(s),
      b = await ready(s, { wabaId: a.data.wabaId });
    const first = await Promise.allSettled([
      s.ops.disconnect(a.actor, a.clinicId),
      s.ops.disconnect(b.actor, b.clinicId),
    ]);
    for (const result of first)
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject({ code: 'WHATSAPP_ACCOUNT_BUSY' });
    for (const c of [a, b])
      if ((await stored(c)).connectionStatus !== 'DISABLED')
        await s.ops.disconnect(c.actor, c.clinicId);
    expect(s.provider.unsubscribeBusinessAccount).toHaveBeenCalledTimes(1);
    expect((await stored(a)).connectionStatus).toBe('DISABLED');
    expect((await stored(b)).connectionStatus).toBe('DISABLED');
  });
  it('unknown outcomes and 5xx quarantine the account without retrying or releasing it', async () => {
    for (const error of [
      new Error('private-timeout'),
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'private-500',
        true,
        { httpStatus: 500, sendOutcome: 'KNOWN_REJECTED' },
      ),
    ]) {
      const s = setup(),
        c = await ready(s);
      s.provider.unsubscribeBusinessAccount.mockRejectedValue(error);
      await expect(s.ops.disconnect(c.actor, c.clinicId)).rejects.toMatchObject(
        { code: 'WHATSAPP_OPERATION_UNCERTAIN' },
      );
      const row = await stored(c);
      if (!row.operationId) throw new Error('Missing held operation');
      s.advance(180000);
      await s.ops.drain();
      await s.ops.run(row.operationId);
      expect(s.provider.unsubscribeBusinessAccount).toHaveBeenCalledTimes(1);
      expect((await job(row.operationId)).status).toBe('UNCERTAIN');
      expect((await account(c.data.wabaId).get()).data()).toMatchObject({
        operationId: row.operationId,
      });
      await expect(
        s.connections.save(c.actor, c.clinicId, input()),
      ).rejects.toMatchObject({ code: 'WHATSAPP_ACCOUNT_BUSY' });
    }
  });
  it('expired dispatch leases become uncertain; recovery never blindly resends', async () => {
    const s = setup(),
      c = await ready(s),
      id = await prepared(s, c, 'register');
    await db.doc(`whatsappOperations/${id}`).update({
      status: 'DISPATCHING',
      leaseId: randomUUID(),
      leaseUntil: new Date(Date.now() - 1000).toISOString(),
      nextAttemptAt: new Date(Date.now() - 1000).toISOString(),
    });
    await s.ops.drain();
    expect((await job(id)).status).toBe('UNCERTAIN');
    expect(s.provider.registerPhoneNumber).not.toHaveBeenCalled();
    expect((await account(c.data.wabaId).get()).data()?.operationId).toBe(id);
  });
  it('a late definitive original-owner response can finish an expired lease without replay', async () => {
    const s = setup(),
      c = await ready(s),
      id = await prepared(s, c, 'register');
    let resolve: (() => void) | undefined;
    s.provider.registerPhoneNumber.mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const running = s.ops.run(id);
    await vi.waitFor(() => {
      expect(resolve).toBeDefined();
    });
    s.advance(120001);
    await s.ops.run(id);
    expect((await job(id)).status).toBe('UNCERTAIN');
    if (!resolve) throw new Error('Missing dispatch');
    resolve();
    await running;
    expect((await job(id)).status).toBe('SUCCEEDED');
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
  });
  it('confirmed results finalize after restart without another provider request', async () => {
    const s = setup(),
      c = await ready(s),
      id = await prepared(s, c, 'register');
    await db.doc(`whatsappOperations/${id}`).update({ status: 'CONFIRMED' });
    await new FirebaseWhatsAppOperationsService(
      db,
      access,
      s.connections,
      vault,
      null,
    ).run(id);
    expect((await stored(c)).phoneRegistrationStatus).toBe('REGISTERED');
    expect((await job(id)).status).toBe('SUCCEEDED');
    expect(s.provider.registerPhoneNumber).not.toHaveBeenCalled();
  });
  it('known rate limits retry with bounded backoff and the same encrypted PIN', async () => {
    const s = setup(),
      c = await ready(s);
    s.provider.registerPhoneNumber.mockRejectedValue(rejected(429, 120));
    await expect(s.ops.register(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_OPERATION_PENDING',
    });
    const id = (await stored(c)).operationId;
    if (!id) throw new Error('Missing operation');
    await s.ops.run(id);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    s.advance(30001);
    await s.ops.run(id);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) {
      s.advance(600001);
      await s.ops.run(id);
    }
    expect(await job(id)).toMatchObject({ status: 'FAILED', attempts: 5 });
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(5);
    const pins = s.provider.registerPhoneNumber.mock.calls.map(
      ([data]) => data.pin,
    );
    expect(new Set(pins).size).toBe(1);
    expect((await stored(c)).operationId).toBeNull();
  });
  it('known authentication rejection leaves disconnect active with a visible safe failure', async () => {
    const s = setup(),
      c = await ready(s);
    s.provider.unsubscribeBusinessAccount.mockRejectedValue(rejected(401));
    await expect(s.ops.disconnect(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_DISCONNECT_FAILED',
    });
    expect(await s.connections.get(c.actor, c.clinicId)).toMatchObject({
      configured: true,
      lastErrorCode: 'PROVIDER_AUTHENTICATION_FAILED',
      operation: null,
    });
    expect((await account(c.data.wabaId).get()).data()?.operationId).toBeNull();
  });
  it('revoked authority before dispatch cancels the intent without any external call', async () => {
    const s = setup(),
      c = await ready(s),
      id = await prepared(s, c, 'register');
    await db
      .doc(`clinics/${c.clinicId}/members/${c.uid}`)
      .update({ status: 'DISABLED' });
    await s.ops.run(id);
    expect((await job(id)).status).toBe('FAILED');
    expect(s.provider.registerPhoneNumber).not.toHaveBeenCalled();
    expect((await stored(c)).operationId).toBeNull();
  });
  it('revocation after confirmed subscription records the fact while suppressing activation', async () => {
    const s = setup(),
      c = await ready(s);
    await s.ops.register(c.actor, c.clinicId);
    await edit(c, { callbackVerifiedAt: at() });
    s.provider.subscribeBusinessAccount.mockImplementation(async () => {
      await db
        .doc(`clinics/${c.clinicId}/members/${c.uid}`)
        .update({ status: 'DISABLED' });
    });
    await expect(s.ops.subscribe(c.actor, c.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    expect(await stored(c)).toMatchObject({
      subscriptionStatus: 'SUBSCRIBED',
      providerReviewRequired: true,
      connectionStatus: 'ERROR',
      operationId: null,
    });
    await db
      .doc(`clinics/${c.clinicId}/members/${c.uid}`)
      .update({ status: 'ACTIVE' });
    expect((await s.connections.get(c.actor, c.clinicId)).ready).toBe(false);
  });
  it('tenant/RBAC/strict-input guards protect operation initiation and status', async () => {
    const s = setup(),
      c = await ready(s),
      other = await fixture(),
      doctor = await fixture('DOCTOR');
    await expect(
      s.ops.disconnect(doctor.actor, doctor.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.ops.disconnect(other.actor, c.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.ops.subscribe(c.actor, c.clinicId, { clinicId: other.clinicId }),
    ).rejects.toMatchObject({ status: 400 });
    const id = await prepared(s, c, 'register');
    await expect(
      s.ops.status(other.actor, other.clinicId, id),
    ).rejects.toMatchObject({ status: 404 });
    const result = await s.ops.status(c.actor, c.clinicId, id);
    expect(JSON.stringify(result)).not.toContain(c.data.accessToken);
    expect(JSON.stringify(result)).not.toContain('actor');
  });
  it('HTTP subscribe/disconnect/status keep contracts and reject provider-disabled configuration', async () => {
    const s = setup(),
      c = await ready(s),
      disabled = new FirebaseWhatsAppOperationsService(
        db,
        access,
        s.connections,
        vault,
        null,
      );
    const app = createFirebaseApplication({
      access,
      whatsAppConnection: s.connections,
      whatsAppOperations: disabled,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const base = '/api/v1/whatsapp/connection',
      headers = {
        authorization: `Bearer ${c.token}`,
        'x-clinic-id': c.clinicId,
      };
    expect((await request(app).delete(base)).status).toBe(401);
    expect((await request(app).delete(base).set(headers).send({})).status).toBe(
      503,
    );
    await s.ops.register(c.actor, c.clinicId);
    const id = await prepared(s, c, 'subscribe');
    expect(
      (
        await request(app)
          .get(base + '/operations/' + id)
          .set(headers)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post(base + '/subscribe')
          .set(headers)
          .send({ identity: 'injected' })
      ).status,
    ).toBe(400);
  });
});
