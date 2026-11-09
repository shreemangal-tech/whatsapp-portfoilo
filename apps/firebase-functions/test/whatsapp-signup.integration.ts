import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { embeddedSignupSessionSchema } from '@clinic/contracts';
import { Argon2PasswordHasher } from '@clinic/security';
import {
  type MessagingProvider,
  MessagingProviderError,
} from '@clinic/whatsapp';
import { FirebaseEmbeddedSignupService } from '../src/whatsapp/signup.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseWhatsAppOperationsService } from '../src/whatsapp/operations.service.js';
import { WhatsAppCredentialVault } from '../src/whatsapp/credential-vault.js';
import {
  signupConfigHash,
  signupDigest,
  signupRecordSchema,
} from '../src/whatsapp/signup-records.js';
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
  at,
  type Fixture,
} from './helpers/whatsapp-fixture.js';

const config = {
  appId: '123456789',
  configId: '987654321',
  graphApiVersion: 'v23.0',
  redirectUri: 'https://example.invalid/provider',
  appSecret: 'synthetic-signup-app-secret',
};
function setup() {
  let clock = Date.now();
  const now = () => new Date(clock),
    token = 'synthetic-exchanged-token-' + randomUUID();
  const provider = {
    exchangeEmbeddedSignupCode: vi
      .fn<MessagingProvider['exchangeEmbeddedSignupCode']>()
      .mockResolvedValue(token),
    validateConnection: vi
      .fn<MessagingProvider['validateConnection']>()
      .mockResolvedValue({
        businessAccountName: 'Synthetic Meta business',
        displayPhoneNumber: '+14155550111',
      }),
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
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    provider,
    now,
  );
  const operations = new FirebaseWhatsAppOperationsService(
    db,
    access,
    connections,
    vault,
    provider,
    now,
    signupConfigHash(config),
  );
  const signup = new FirebaseEmbeddedSignupService(
    db,
    access,
    connections,
    operations,
    vault,
    provider,
    config,
    now,
  );
  return {
    now,
    token,
    provider,
    connections,
    operations,
    signup,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
type Setup = ReturnType<typeof setup>;
async function owner() {
  const c = await fixture();
  await db
    .doc(`users/${c.uid}`)
    .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  return { ...c, actor: await access.authenticate(`Bearer ${c.token}`) };
}
async function start(
  s: Setup,
  c: Fixture,
  extra: Record<string, unknown> = {},
) {
  const session = await s.signup.create(c.actor, c.clinicId),
    assets = input(extra);
  const claim = (
    await db.doc(`whatsappSignupStates/${signupDigest(session.state)}`).get()
  ).data();
  const id: unknown = claim?.signupId;
  if (typeof id !== 'string') throw new Error('Missing signup');
  return {
    id,
    session,
    data: {
      state: session.state,
      code: 'synthetic-code-' + randomUUID(),
      wabaId: assets.wabaId,
      phoneNumberId: assets.phoneNumberId,
    },
  };
}
async function row(id: string) {
  return signupRecordSchema.parse(
    (await db.doc(`whatsappSignupSessions/${id}`).get()).data(),
  );
}
async function capture(
  s: Setup,
  c: Fixture,
  f: Awaited<ReturnType<typeof start>>,
) {
  await expect(
    s.signup.complete(c.actor, c.clinicId, f.data),
  ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_PENDING' });
}
async function drive(s: Setup, id: string) {
  for (let i = 0; i < 8; i++) {
    await s.signup.run(id);
    const current = await row(id);
    if (['SUCCEEDED', 'FAILED', 'EXCHANGE_UNCERTAIN'].includes(current.status))
      return current;
    s.advance(
      Math.max(
        31000,
        Date.parse(current.nextAttemptAt) - s.now().getTime() + 1,
      ),
    );
  }
  throw new Error('Signup did not settle');
}

describe('native Embedded Signup workflow', () => {
  it('reconciled uncertain registration releases failed signup binding without continuing subscription', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    const password = 'Synthetic-signup-reconciliation-password';
    await db.doc(`users/${c.uid}`).update({
      passwordHash: await new Argon2PasswordHasher().hash(password),
    });
    s.provider.registerPhoneNumber.mockRejectedValueOnce(
      new Error('synthetic unknown registration outcome'),
    );
    await capture(s, c, f);
    await drive(s, f.id);
    const connection = await stored(c),
      id = connection.operationId;
    if (!id) throw new Error('Missing quarantined registration');
    expect(connection.signupSessionId).toBe(f.id);
    s.advance(120001);
    const review = await s.operations.review(c.actor, c.clinicId, id);
    await s.operations.reconcile(c.actor, c.clinicId, id, {
      password,
      outcome: 'APPLIED',
      evidenceReference: 'INC-' + randomUUID(),
      requestsSettled: true,
      expectedConnectionRevision: review.connectionRevision,
      expectedLeaseId: review.leaseId,
    });
    await s.signup.run(f.id);
    expect((await row(f.id)).status).toBe('FAILED');
    const after = await stored(c);
    expect(after.signupSessionId).toBeNull();
    expect(after.operationId).toBeNull();
    expect(after.phoneRegistrationStatus).toBe('REGISTERED');
    expect(after.providerReviewRequired).toBe(true);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    expect(s.provider.subscribeBusinessAccount).not.toHaveBeenCalled();
  });
  it('reconnects a disabled same-phone connection after its erased credential key was retired', async () => {
    const s = setup(),
      c = await owner(),
      data = input();
    await s.connections.save(c.actor, c.clinicId, data);
    await s.operations.disconnect(c.actor, c.clinicId);
    const newerVault = new WhatsAppCredentialVault(2, 'b'.repeat(64));
    const connections = new FirebaseWhatsAppConnectionService(
      db,
      access,
      newerVault,
      s.provider,
      s.now,
    );
    const operations = new FirebaseWhatsAppOperationsService(
      db,
      access,
      connections,
      newerVault,
      s.provider,
      s.now,
      signupConfigHash(config),
    );
    const signup = new FirebaseEmbeddedSignupService(
      db,
      access,
      connections,
      operations,
      newerVault,
      s.provider,
      config,
      s.now,
    );
    const restored = { ...s, connections, operations, signup },
      f = await start(restored, c, {
        wabaId: data.wabaId,
        phoneNumberId: data.phoneNumberId,
      });
    await capture(restored, c, f);
    expect((await drive(restored, f.id)).status).toBe('SUCCEEDED');
    expect(await stored(c)).toMatchObject({
      tokenKeyVersion: 2,
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
    });
  });
  it('readiness stays suppressed between confirmed subscription and parent completion', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await db
      .doc('whatsappPlatformState/META')
      .set({ appId: config.appId, callbackVerifiedAt: at() });
    try {
      await capture(s, c, f);
      await s.signup.run(f.id);
      await s.signup.run(f.id);
      await s.operations.forSignup(c.actor, c.clinicId, 'SUBSCRIBE', f.id);
      expect(await s.connections.get(c.actor, c.clinicId)).toMatchObject({
        ready: false,
        readinessReasons: ['EMBEDDED_SIGNUP_IN_PROGRESS'],
      });
      await s.signup.run(f.id);
      expect((await s.connections.get(c.actor, c.clinicId)).ready).toBe(true);
    } finally {
      await db.doc('whatsappPlatformState/META').delete();
    }
  });
  it('captures one-use authorization, stages real assets, registers/subscribes and replays only completed results', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    const captured = await row(f.id);
    expect(captured.status).toBe('TOKEN_STORED');
    expect(captured.credentials?.accessTokenCiphertext).toMatch(/^v1\./);
    expect(JSON.stringify(captured)).not.toContain(s.token);
    expect(JSON.stringify(captured)).not.toContain(f.data.code);
    expect(JSON.stringify(captured)).not.toContain(f.session.state);
    expect((await drive(s, f.id)).status).toBe('SUCCEEDED');
    const result = await s.signup.complete(c.actor, c.clinicId, f.data);
    expect(result).toMatchObject({
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
      ready: false,
      callbackVerifiedAt: null,
    });
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    expect(s.provider.subscribeBusinessAccount).toHaveBeenCalledTimes(1);
    expect((await row(f.id)).credentials).toBeNull();
    expect((await stored(c)).signupSessionId).toBeNull();
  });
  it('independent concurrent callbacks exchange a code once and reject changed request digests', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    const con2 = new FirebaseWhatsAppConnectionService(
      secondDb,
      secondAccess,
      vault,
      s.provider,
      s.now,
    );
    const ops2 = new FirebaseWhatsAppOperationsService(
      secondDb,
      secondAccess,
      con2,
      vault,
      s.provider,
      s.now,
      signupConfigHash(config),
    );
    const other = new FirebaseEmbeddedSignupService(
      secondDb,
      secondAccess,
      con2,
      ops2,
      vault,
      s.provider,
      config,
      s.now,
    );
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        (i % 2 ? other : s.signup).complete(c.actor, c.clinicId, f.data),
      ),
    );
    for (const result of results) {
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject({
          code: 'EMBEDDED_SIGNUP_PENDING',
        });
    }
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
    await expect(
      s.signup.complete(c.actor, c.clinicId, {
        ...f.data,
        code: 'different-synthetic-code',
      }),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    await expect(
      s.signup.complete(c.actor, c.clinicId, {
        ...f.data,
        phoneNumberId: '123456789',
      }),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
  });
  it('expired/open/superseded states cannot exchange and another login session cannot use the state', async () => {
    const s = setup(),
      c = await owner(),
      old = await start(s, c),
      fresh = await start(s, c);
    await expect(
      s.signup.complete(c.actor, c.clinicId, old.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    s.advance(600001);
    await expect(
      s.signup.complete(c.actor, c.clinicId, fresh.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    expect(s.provider.exchangeEmbeddedSignupCode).not.toHaveBeenCalled();
    const newer = await start(s, c);
    await db
      .doc(`whatsappSignupSessions/${newer.id}`)
      .update({ 'actor.sessionId': randomUUID() });
    await expect(
      s.signup.complete(c.actor, c.clinicId, newer.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
  });
  it('Platform Owner, current plan, clinic status and strict-input boundaries precede provider calls', async () => {
    const s = setup(),
      c = await fixture();
    await expect(s.signup.create(c.actor, c.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    const p = await owner();
    await expect(
      s.signup.create(p.actor, p.clinicId, { userId: p.uid }),
    ).rejects.toMatchObject({ status: 400 });
    await db
      .doc(`clinics/${p.clinicId}`)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(s.signup.create(p.actor, p.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    await db
      .doc(`clinics/${p.clinicId}`)
      .update({ entitlementMode: 'LEGACY_FULL_ACCESS', status: 'SUSPENDED' });
    await expect(s.signup.create(p.actor, p.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    expect(s.provider.exchangeEmbeddedSignupCode).not.toHaveBeenCalled();
  });
  it('state is bound to its owner/clinic while progress DTOs omit all secrets and claims', async () => {
    const s = setup(),
      a = await owner(),
      b = await owner(),
      f = await start(s, a);
    await expect(
      s.signup.complete(b.actor, a.clinicId, f.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    await expect(
      s.signup.complete(a.actor, b.clinicId, f.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    await expect(
      s.signup.status(a.actor, b.clinicId, f.id),
    ).rejects.toMatchObject({ status: 404 });
    const status = JSON.stringify(
      await s.signup.status(a.actor, a.clinicId, f.id),
    );
    for (const field of [
      'stateHash',
      'configHash',
      'actor',
      'credentials',
      'requestHash',
    ])
      expect(status).not.toContain(field);
  });
  it('precommit privilege revocation leaves no session, state claim or audit', async () => {
    const s = setup(),
      c = await owner(),
      original = access.requirePlatformOwner.bind(access);
    const spy = vi
      .spyOn(access, 'requirePlatformOwner')
      .mockImplementationOnce(async (...args) => {
        await original(...args);
        await db.doc(`users/${c.uid}`).update({ 'profile.platformRole': null });
      });
    try {
      await expect(s.signup.create(c.actor, c.clinicId)).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      spy.mockRestore();
    }
    expect(
      (
        await db
          .collection('whatsappSignupSessions')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(0);
    expect(
      (await db.collection(`clinics/${c.clinicId}/auditLogs`).get()).size,
    ).toBe(0);
  });
  it('unknown exchange outcomes consume the attempt and never replay a one-use code', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    s.provider.exchangeEmbeddedSignupCode.mockRejectedValue(
      new Error('private-oauth-code'),
    );
    await expect(
      s.signup.complete(c.actor, c.clinicId, f.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_EXCHANGE_FAILED' });
    await s.signup.run(f.id);
    await expect(
      s.signup.complete(c.actor, c.clinicId, f.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    expect((await row(f.id)).status).toBe('EXCHANGE_UNCERTAIN');
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
    await expect(s.signup.create(c.actor, c.clinicId)).resolves.toBeDefined();
  });
  it('late exchange results cannot stage a connection after fresh signup supersedes them', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    let resolve: ((token: string) => void) | undefined;
    s.provider.exchangeEmbeddedSignupCode.mockImplementation(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const pending = s.signup.complete(c.actor, c.clinicId, f.data);
    const observed = expect(pending).rejects.toMatchObject({
      code: 'EMBEDDED_SIGNUP_SESSION_INVALID',
    });
    await vi.waitFor(() => {
      expect(resolve).toBeDefined();
    });
    s.advance(120001);
    await s.signup.run(f.id);
    await start(s, c);
    if (!resolve) throw new Error('Missing callback');
    resolve(s.token);
    await observed;
    expect((await row(f.id)).status).toBe('SUPERSEDED');
    expect(s.provider.validateConnection).not.toHaveBeenCalled();
  });
  it('a late original exchange response can be captured safely while it still owns the gate', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    let resolve: ((token: string) => void) | undefined;
    s.provider.exchangeEmbeddedSignupCode.mockImplementation(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const pending = s.signup.complete(c.actor, c.clinicId, f.data),
      observed = expect(pending).rejects.toMatchObject({
        code: 'EMBEDDED_SIGNUP_PENDING',
      });
    await vi.waitFor(() => {
      expect(resolve).toBeDefined();
    });
    s.advance(120001);
    await s.signup.run(f.id);
    if (!resolve) throw new Error('Missing callback');
    resolve(s.token);
    await observed;
    expect((await drive(s, f.id)).status).toBe('SUCCEEDED');
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
  });
  it('captured tokens recover after the popup state expiry without exchanging the code again', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    s.advance(600001);
    expect((await drive(s, f.id)).status).toBe('SUCCEEDED');
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
  });
  it('lost platform privilege after capture erases transient tokens without registering or staging', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    await db.doc(`users/${c.uid}`).update({ 'profile.platformRole': null });
    await s.signup.run(f.id);
    expect(await row(f.id)).toMatchObject({
      status: 'FAILED',
      credentials: null,
    });
    expect(s.provider.validateConnection).not.toHaveBeenCalled();
    expect(s.provider.registerPhoneNumber).not.toHaveBeenCalled();
    expect(
      (await db.doc(`clinics/${c.clinicId}/whatsappConnections/main`).get())
        .exists,
    ).toBe(false);
  });
  it('manual changes during validation supersede the attempt without overwriting the replacement', async () => {
    const s = setup(),
      c = await owner(),
      old = input();
    await s.connections.save(c.actor, c.clinicId, old);
    const f = await start(s, c),
      next = input();
    await capture(s, c, f);
    s.provider.validateConnection.mockImplementation(async () => {
      await s.connections.save(c.actor, c.clinicId, next);
      return {};
    });
    await s.signup.run(f.id);
    expect((await row(f.id)).status).toBe('FAILED');
    expect((await stored(c)).phoneNumberId).toBe(next.phoneNumberId);
    expect(s.provider.registerPhoneNumber).not.toHaveBeenCalled();
  });
  it('active workflow binding blocks manual saves, validation, rotation and disconnect between child steps', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    await s.signup.run(f.id);
    for (const run of [
      () => s.connections.save(c.actor, c.clinicId, input()),
      () => s.connections.validate(c.actor, c.clinicId),
      () => s.connections.rotate(c.actor, c.clinicId),
    ])
      await expect(run()).rejects.toMatchObject({
        code: 'EMBEDDED_SIGNUP_IN_PROGRESS',
      });
    await expect(
      s.operations.disconnect(c.actor, c.clinicId),
    ).rejects.toMatchObject({ code: 'WHATSAPP_ACCOUNT_BUSY' });
    expect((await stored(c)).signupSessionId).toBe(f.id);
  });
  it('registration reuses the existing same-phone PIN and preserves truthful missing display data', async () => {
    const s = setup(),
      c = await owner(),
      data = input();
    await s.connections.save(c.actor, c.clinicId, data);
    const old = await stored(c),
      credentials = vault.open(c.clinicId, old.id, old);
    await edit(c, {
      ...vault.seal(c.clinicId, old.id, {
        ...credentials,
        registrationPin: '654321',
      }),
    });
    const f = await start(s, c, {
      wabaId: data.wabaId,
      phoneNumberId: data.phoneNumberId,
    });
    await capture(s, c, f);
    expect((await drive(s, f.id)).status).toBe('SUCCEEDED');
    expect(s.provider.registerPhoneNumber.mock.calls[0]?.[0].pin).toBe(
      '654321',
    );
    const other = await owner(),
      empty = await start(s, other);
    s.provider.validateConnection.mockResolvedValue({});
    await capture(s, other, empty);
    await s.signup.run(empty.id);
    expect((await stored(other)).displayPhoneNumber).toBeNull();
  });
  it('known registration rejection fails the parent and releases binding; uncertain mutation keeps locks', async () => {
    for (const failure of [
      new MessagingProviderError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'private',
        false,
        { httpStatus: 401, sendOutcome: 'KNOWN_REJECTED' },
      ),
      new Error('private-network-timeout'),
    ]) {
      const s = setup(),
        c = await owner(),
        f = await start(s, c);
      await capture(s, c, f);
      await s.signup.run(f.id);
      s.provider.registerPhoneNumber.mockRejectedValue(failure);
      await s.signup.run(f.id);
      expect((await row(f.id)).status).toBe('FAILED');
      const connection = await stored(c);
      if (failure instanceof MessagingProviderError)
        expect(connection.signupSessionId).toBeNull();
      else {
        expect(connection.signupSessionId).toBe(f.id);
        expect(connection.operationId).not.toBeNull();
      }
      expect(s.provider.subscribeBusinessAccount).not.toHaveBeenCalled();
    }
  });
  it('config changes prevent captured tokens and staged children from running under another Meta configuration', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    const changed = new FirebaseEmbeddedSignupService(
      db,
      access,
      s.connections,
      s.operations,
      vault,
      s.provider,
      { ...config, configId: '111111' },
      s.now,
    );
    await changed.run(f.id);
    expect((await row(f.id)).status).toBe('FAILED');
    expect(s.provider.validateConnection).not.toHaveBeenCalled();
  });
  it('read-only validation retries are bounded and token capture never repeats', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    s.provider.validateConnection.mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'private',
        true,
        { httpStatus: 429, retryAfterSeconds: 120 },
      ),
    );
    expect((await drive(s, f.id)).status).toBe('FAILED');
    expect(s.provider.validateConnection).toHaveBeenCalledTimes(5);
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
    expect((await row(f.id)).credentials).toBeNull();
  });
  it('duplicate background drivers cannot create duplicate registration/subscription effects', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    for (let i = 0; i < 4; i++) {
      await Promise.all(Array.from({ length: 8 }, () => s.signup.run(f.id)));
      s.advance(31000);
    }
    expect((await row(f.id)).status).toBe('SUCCEEDED');
    expect(s.provider.registerPhoneNumber).toHaveBeenCalledTimes(1);
    expect(s.provider.subscribeBusinessAccount).toHaveBeenCalledTimes(1);
  });
  it('completed callbacks cannot resurrect changed connection revisions', async () => {
    const s = setup(),
      c = await owner(),
      f = await start(s, c);
    await capture(s, c, f);
    await drive(s, f.id);
    await s.connections.save(c.actor, c.clinicId, input());
    await expect(
      s.signup.complete(c.actor, c.clinicId, f.data),
    ).rejects.toMatchObject({ code: 'EMBEDDED_SIGNUP_SESSION_INVALID' });
    expect(s.provider.exchangeEmbeddedSignupCode).toHaveBeenCalledTimes(1);
  });
  it('HTTP signup routes enforce roles, pending progress and provider-disabled startup', async () => {
    const s = setup(),
      c = await owner(),
      regular = await fixture();
    const disabled = new FirebaseEmbeddedSignupService(
      db,
      access,
      s.connections,
      s.operations,
      vault,
      null,
      null,
    );
    const app = createFirebaseApplication({
      access,
      whatsAppSignup: s.signup,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const base = `/api/v1/platform/clinics/${c.clinicId}/whatsapp`,
      headers = { authorization: `Bearer ${c.token}` };
    expect(
      (
        await request(app)
          .post(base + '/signup-session')
          .send({})
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(base + '/signup-session')
          .set('authorization', `Bearer ${regular.token}`)
          .send({})
      ).status,
    ).toBe(403);
    const begun = await request(app)
      .post(base + '/signup-session')
      .set(headers)
      .send({});
    expect(begun.status).toBe(201);
    const state = embeddedSignupSessionSchema.parse(begun.body).state;
    const assets = input();
    const completed = await request(app)
      .post(base + '/complete-signup')
      .set(headers)
      .send({
        state,
        code: 'synthetic-http-code',
        wabaId: assets.wabaId,
        phoneNumberId: assets.phoneNumberId,
      });
    expect(completed.status).toBe(503);
    expect(completed.body).toMatchObject({
      code: 'EMBEDDED_SIGNUP_PENDING',
      retryable: true,
    });
    const signupId = z
      .object({ signupId: z.uuid() })
      .parse(completed.body).signupId;
    expect(
      (
        await request(app)
          .get(base + '/signup/' + signupId)
          .set(headers)
      ).status,
    ).toBe(200);
    await expect(disabled.create(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'EMBEDDED_SIGNUP_NOT_CONFIGURED',
    });
  });
});
