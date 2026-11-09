import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Argon2PasswordHasher } from '@clinic/security';
import { whatsappOperationReviewSchema } from '@clinic/contracts';
import type { MessagingProvider } from '@clinic/whatsapp';
import { FirebaseWhatsAppOperationsService } from '../src/whatsapp/operations.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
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
  fixture,
  input,
  stored,
  audits,
  authProvider,
} from './helpers/whatsapp-fixture.js';

const password = 'Synthetic-reconcile-password-2026';
const hasher = new Argon2PasswordHasher();
let passwordHash: string;
beforeAll(async () => {
  passwordHash = await hasher.hash(password);
});
function setup() {
  let clock = Date.now();
  const now = () => new Date(clock);
  const provider = {
    registerPhoneNumber: vi
      .fn<MessagingProvider['registerPhoneNumber']>()
      .mockRejectedValue(new Error('synthetic unknown outcome')),
    subscribeBusinessAccount: vi
      .fn<MessagingProvider['subscribeBusinessAccount']>()
      .mockRejectedValue(new Error('synthetic unknown outcome')),
    unsubscribeBusinessAccount: vi
      .fn<MessagingProvider['unsubscribeBusinessAccount']>()
      .mockRejectedValue(new Error('synthetic unknown outcome')),
  };
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    { validateConnection: () => Promise.resolve({}) },
    now,
  );
  const ops = new FirebaseWhatsAppOperationsService(
    db,
    access,
    connections,
    vault,
    provider,
    now,
    null,
    hasher,
  );
  return {
    now,
    provider,
    connections,
    ops,
    advance: () => {
      clock += 120001;
    },
  };
}
async function uncertain(
  s: ReturnType<typeof setup>,
  kind: 'register' | 'subscribe' | 'disconnect' = 'register',
) {
  const c = await fixture();
  await db
    .doc(`users/${c.uid}`)
    .update({ passwordHash, 'profile.platformRole': 'PLATFORM_OWNER' });
  await s.connections.save(c.actor, c.clinicId, input());
  await s.connections.validate(c.actor, c.clinicId);
  if (kind === 'subscribe')
    await db
      .doc(`clinics/${c.clinicId}/whatsappConnections/main`)
      .update({ phoneRegistrationStatus: 'REGISTERED' });
  await expect(s.ops[kind](c.actor, c.clinicId)).rejects.toMatchObject({
    code: 'WHATSAPP_OPERATION_UNCERTAIN',
  });
  const row = await stored(c);
  if (!row.operationId) throw new Error('Missing uncertain operation');
  const review = await s.ops.review(c.actor, c.clinicId, row.operationId);
  if (!review.leaseId) throw new Error('Missing dispatch lease');
  s.advance();
  return {
    ...c,
    id: row.operationId,
    data: {
      password,
      outcome: 'APPLIED' as const,
      evidenceReference: 'INC-' + randomUUID(),
      requestsSettled: true as const,
      expectedConnectionRevision: review.connectionRevision,
      expectedLeaseId: review.leaseId,
    },
  };
}

describe('native explicit provider reconciliation', () => {
  it.each(['register', 'subscribe', 'disconnect'] as const)(
    'projects settled %s facts without repeating the provider mutation',
    async (kind) => {
      const s = setup(),
        c = await uncertain(s, kind);
      const result = await s.ops.reconcile(c.actor, c.clinicId, c.id, c.data);
      expect(result.operation.status).toBe('SUCCEEDED');
      expect(result.reconciliation).toMatchObject({
        outcome: 'APPLIED',
        actorUserId: c.uid,
        dispatchLeaseId: c.data.expectedLeaseId,
      });
      const row = await stored(c);
      expect(row.operationId).toBeNull();
      expect(row.providerReviewRequired).toBe(true);
      expect((await s.connections.get(c.actor, c.clinicId)).ready).toBe(false);
      expect(
        (await new WhatsAppAccountGate(db).ref(row.wabaId).get()).data()
          ?.operationId,
      ).toBeNull();
      if (kind === 'register')
        expect(row.phoneRegistrationStatus).toBe('REGISTERED');
      if (kind === 'subscribe')
        expect(row.subscriptionStatus).toBe('SUBSCRIBED');
      if (kind === 'disconnect') {
        expect(row.connectionStatus).toBe('DISABLED');
        expect(row.verifyTokenHash).toBeNull();
        expect(s.connections.decrypt(row).registrationPin).toBeNull();
      }
      await s.ops.run(c.id);
      expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(
        kind === 'register' ? 1 : 0,
      );
      expect(s.provider.subscribeBusinessAccount).toHaveBeenCalledTimes(
        kind === 'subscribe' ? 1 : 0,
      );
      expect(s.provider.unsubscribeBusinessAccount).toHaveBeenCalledTimes(
        kind === 'disconnect' ? 1 : 0,
      );
      const logs = (await audits(c)).docs.filter(
        (d) => d.data().action === 'WHATSAPP_OPERATION_RECONCILED',
      );
      expect(logs).toHaveLength(1);
      expect(logs[0]?.data()).toMatchObject({
        evidenceReference: c.data.evidenceReference,
        actorUserId: c.uid,
        requestsSettled: true,
      });
      expect(
        JSON.stringify(result) + JSON.stringify(logs.map((d) => d.data())),
      ).not.toContain(password);
    },
  );
  it('records confirmed non-application, retains credentials and requires fresh review', async () => {
    const s = setup(),
      c = await uncertain(s, 'disconnect'),
      before = await stored(c);
    const result = await s.ops.reconcile(c.actor, c.clinicId, c.id, {
      ...c.data,
      outcome: 'NOT_APPLIED',
    });
    expect(result.operation).toMatchObject({
      status: 'FAILED',
      failureCode: 'WHATSAPP_PROVIDER_CONFIRMED_NOT_APPLIED',
    });
    const after = await stored(c);
    expect(after.accessTokenCiphertext).toBe(before.accessTokenCiphertext);
    expect(after.verifyTokenHash).toBe(before.verifyTokenHash);
    expect(after.providerReviewRequired).toBe(true);
    expect(after.connectionStatus).toBe('ERROR');
    expect(after.operationId).toBeNull();
  });
  it('is idempotent across two clients and conflicts on a contradictory decision or stale lease', async () => {
    const s = setup(),
      c = await uncertain(s);
    const second = new FirebaseWhatsAppOperationsService(
      secondDb,
      secondAccess,
      new FirebaseWhatsAppConnectionService(
        secondDb,
        secondAccess,
        vault,
        null,
        s.now,
      ),
      vault,
      s.provider,
      s.now,
    );
    const results = await Promise.all(
      [s.ops, second].map((ops) =>
        ops.reconcile(c.actor, c.clinicId, c.id, c.data),
      ),
    );
    expect(results.every((r) => r.operation.status === 'SUCCEEDED')).toBe(true);
    expect(
      (await audits(c)).docs.filter(
        (d) => d.data().action === 'WHATSAPP_OPERATION_RECONCILED',
      ),
    ).toHaveLength(1);
    for (const change of [
      { outcome: 'NOT_APPLIED' },
      { expectedLeaseId: randomUUID() },
    ])
      await expect(
        s.ops.reconcile(c.actor, c.clinicId, c.id, { ...c.data, ...change }),
      ).rejects.toMatchObject({ code: 'WHATSAPP_RECONCILIATION_CONFLICT' });
  });
  it('rejects active leases, unacknowledged settlement and stale connection revisions without clearing locks', async () => {
    const s = setup(),
      c = await uncertain(s);
    const ref = db.doc(`whatsappOperations/${c.id}`);
    await ref.update({
      leaseUntil: new Date(s.now().getTime() + 120000).toISOString(),
    });
    await expect(
      s.ops.reconcile(c.actor, c.clinicId, c.id, c.data),
    ).rejects.toMatchObject({ status: 409 });
    s.advance();
    await expect(
      s.ops.reconcile(c.actor, c.clinicId, c.id, {
        ...c.data,
        requestsSettled: false,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      s.ops.reconcile(c.actor, c.clinicId, c.id, {
        ...c.data,
        expectedConnectionRevision: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await stored(c)).operationId).toBe(c.id);
  });
  it('checks owner, clinic, current session and password before modifying an operation', async () => {
    const s = setup(),
      c = await uncertain(s),
      foreign = await fixture();
    await expect(
      s.ops.reconcile(foreign.actor, c.clinicId, c.id, c.data),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.ops.review(c.actor, foreign.clinicId, c.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      s.ops.reconcile(c.actor, c.clinicId, c.id, {
        ...c.data,
        password: 'wrong',
      }),
    ).rejects.toMatchObject({ code: 'PASSWORD_CONFIRMATION_FAILED' });
    await db
      .doc(`authSessions/${c.sid}`)
      .update({ revokedAt: new Date().toISOString() });
    await expect(
      s.ops.reconcile(c.actor, c.clinicId, c.id, c.data),
    ).rejects.toMatchObject({ status: 403 });
    expect((await stored(c)).operationId).toBe(c.id);
  });
  it.each([{ entitlementMode: 'RESTRICTED' }, { status: 'SUSPENDED' }])(
    'rejects clinic/plan restrictions %j',
    async (patch) => {
      const s = setup(),
        c = await uncertain(s);
      await db.doc(`clinics/${c.clinicId}`).update(patch);
      await expect(
        s.ops.reconcile(c.actor, c.clinicId, c.id, c.data),
      ).rejects.toMatchObject({ status: 403 });
      expect((await stored(c)).operationId).toBe(c.id);
    },
  );
  it('rate limits repeated incorrect password confirmations', async () => {
    const s = setup(),
      c = await uncertain(s);
    for (let i = 0; i < 5; i++)
      await expect(
        s.ops.reconcile(c.actor, c.clinicId, c.id, {
          ...c.data,
          password: 'wrong',
        }),
      ).rejects.toMatchObject({ status: 401 });
    await expect(
      s.ops.reconcile(c.actor, c.clinicId, c.id, c.data),
    ).rejects.toMatchObject({ status: 429 });
    expect((await stored(c)).operationId).toBe(c.id);
  });
  it.each(['password', 'authority'] as const)(
    'fences %s changes during expensive password verification',
    async (changed) => {
      const s = setup(),
        c = await uncertain(s);
      const verify = hasher.verifySafely.bind(hasher);
      const spy = vi
        .spyOn(hasher, 'verifySafely')
        .mockImplementationOnce(async (...args) => {
          const matched = await verify(...args);
          await db
            .doc(`users/${c.uid}`)
            .update(
              changed === 'password'
                ? { passwordHash: 'changed-after-verification' }
                : { 'profile.platformRole': null },
            );
          return matched;
        });
      try {
        await expect(
          s.ops.reconcile(c.actor, c.clinicId, c.id, c.data),
        ).rejects.toMatchObject(
          changed === 'password'
            ? { code: 'PASSWORD_CONFIRMATION_FAILED' }
            : { status: 403 },
        );
      } finally {
        spy.mockRestore();
      }
      expect((await stored(c)).operationId).toBe(c.id);
    },
  );
  it('recovers a confirmed receipt after a projection crash without a second provider call', async () => {
    const s = setup(),
      c = await uncertain(s);
    const original = s.connections.claims.bind(s.connections);
    const spy = vi
      .spyOn(s.connections, 'claims')
      .mockImplementation(async (...args) => {
        if (args[3] !== args[4]) throw new Error('synthetic projection crash');
        return original(...args);
      });
    try {
      await expect(
        s.ops.reconcile(c.actor, c.clinicId, c.id, c.data),
      ).rejects.toThrow('synthetic projection crash');
    } finally {
      spy.mockRestore();
    }
    expect(
      (await db.doc(`whatsappOperations/${c.id}`).get()).data()?.status,
    ).toBe('CONFIRMED');
    expect((await stored(c)).operationId).toBe(c.id);
    await s.ops.run(c.id);
    expect(
      (await s.ops.review(c.actor, c.clinicId, c.id)).operation.status,
    ).toBe('SUCCEEDED');
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
  });
  it('ignores a late original response after the operator has recorded its settled result', async () => {
    const s = setup(),
      c = await fixture();
    await db
      .doc(`users/${c.uid}`)
      .update({ passwordHash, 'profile.platformRole': 'PLATFORM_OWNER' });
    await s.connections.save(c.actor, c.clinicId, input());
    await s.connections.validate(c.actor, c.clinicId);
    let release!: () => void, entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    s.provider.registerPhoneNumber.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          entered();
        }),
    );
    const pending = s.ops.register(c.actor, c.clinicId);
    await started;
    const before = await stored(c),
      id = before.operationId;
    if (!id) throw new Error('Missing operation');
    s.advance();
    await s.ops.run(id);
    const review = await s.ops.review(c.actor, c.clinicId, id);
    await s.ops.reconcile(c.actor, c.clinicId, id, {
      password,
      outcome: 'APPLIED',
      evidenceReference: 'INC-' + randomUUID(),
      requestsSettled: true,
      expectedConnectionRevision: review.connectionRevision,
      expectedLeaseId: review.leaseId,
    });
    const after = await stored(c);
    release();
    await pending;
    expect((await stored(c)).revision).toBe(after.revision);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
  });
  it('exposes authenticated redacted review and strict password-confirmed HTTP resolution', async () => {
    const s = setup(),
      c = await uncertain(s);
    const app = createFirebaseApplication({
      access,
      whatsAppConnection: s.connections,
      whatsAppOperations: s.ops,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const base = `/api/v1/platform/clinics/${c.clinicId}/whatsapp/operations/${c.id}`;
    expect((await request(app).get(base)).status).toBe(401);
    const review = await request(app)
      .get(base)
      .set('authorization', `Bearer ${c.token}`);
    expect(review.status).toBe(200);
    expect(JSON.stringify(review.body)).not.toMatch(
      /Ciphertext|passwordHash|wabaId|"actor"/,
    );
    expect(
      (
        await request(app)
          .post(base + '/reconcile')
          .set('authorization', `Bearer ${c.token}`)
          .send({ ...c.data, ready: true })
      ).status,
    ).toBe(400);
    const result = await request(app)
      .post(base + '/reconcile')
      .set('authorization', `Bearer ${c.token}`)
      .send(c.data);
    expect(result.status).toBe(200);
    expect(
      whatsappOperationReviewSchema.parse(result.body).operation.status,
    ).toBe('SUCCEEDED');
  });
});
