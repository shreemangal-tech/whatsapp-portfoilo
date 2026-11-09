import { authResponseSchema } from '@clinic/contracts';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { Argon2PasswordHasher } from '@clinic/security';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  AuthSessionService,
  identityKey,
} from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `sessions-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const provider = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const sessions = new AuthSessionService(db, provider);
const access = new FirebaseAccessService(auth, db);
const hasher = new Argon2PasswordHasher();
const fixtures: { uid: string; clinicId: string; identifier: string }[] = [];
const password = 'Synthetic-password-12345';
async function fixture(
  options: {
    owner?: boolean;
    unverified?: boolean;
    forced?: boolean;
    email?: boolean;
  } = {},
) {
  const uid = randomUUID();
  const clinicId = randomUUID();
  const identifier = options.email ? `${uid}@example.invalid` : `staff-${uid}`;
  fixtures.push({ uid, clinicId, identifier });
  await auth.createUser({ uid });
  await db.doc(`users/${uid}`).set({
    profile: {
      id: uid,
      name: 'Synthetic staff',
      email: options.email ? identifier : null,
      loginId: options.email ? null : identifier,
      mustChangePassword: options.forced ?? false,
      platformRole: null,
    },
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: await hasher.hash(password),
    emailVerifiedAt: options.unverified ? null : new Date().toISOString(),
    membershipClinics: [clinicId],
  });
  await db
    .doc(
      `identityLookup/${identityKey(options.email ? 'email' : 'loginId', identifier)}`,
    )
    .create({ uid });
  await db
    .doc(`clinics/${clinicId}`)
    .create({ status: 'ACTIVE', deletedAt: null });
  await db.doc(`clinics/${clinicId}/members/${uid}`).create({
    id: randomUUID(),
    userId: uid,
    role: options.owner ? 'OWNER' : 'RECEPTIONIST',
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  return {
    uid,
    clinicId,
    identifier,
    login: () => sessions.login({ identifier, password }),
  };
}
afterAll(async () => {
  for (const f of fixtures) {
    await auth.deleteUser(f.uid);
    const owned = await db
      .collection('authSessions')
      .where('uid', '==', f.uid)
      .get();
    for (const doc of owned.docs) await doc.ref.delete();
    await db.recursiveDelete(db.doc(`clinics/${f.clinicId}`));
    await db.doc(`users/${f.uid}`).delete();
    for (const kind of ['email', 'loginId'] as const)
      await db
        .doc(`identityLookup/${identityKey(kind, f.identifier)}`)
        .delete();
  }
  await db.terminate();
  await deleteApp(firebase);
});

describe('Native authentication sessions against real isolated emulators', () => {
  it('rejects a stale login claim and a profile change racing token issuance', async () => {
    const stale = await fixture();
    await db.doc(`users/${stale.uid}`).update({
      'profile.loginId': `replacement-${randomUUID()}`,
    });
    await expect(stale.login()).rejects.toMatchObject({ status: 401 });
    expect(
      (await db.collection('authSessions').where('uid', '==', stale.uid).get())
        .empty,
    ).toBe(true);

    const raced = await fixture();
    const racingSessions = new AuthSessionService(db, {
      issue: async (uid, sid) => {
        await db.doc(`users/${uid}`).update({
          'profile.loginId': `replacement-${randomUUID()}`,
        });
        return provider.issue(uid, sid);
      },
    });
    await expect(
      racingSessions.login({ identifier: raced.identifier, password }),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (await db.collection('authSessions').where('uid', '==', raced.uid).get())
        .empty,
    ).toBe(true);
  });

  it('HTTP forced-password change gates account access, rejects foreign sessions and keeps only the current device', async () => {
    const f = await fixture({ forced: true });
    const foreign = await fixture();
    const first = await f.login();
    const second = await f.login();
    const other = await foreign.login();
    const actor = await access.authenticate(
      `Bearer ${first.public.accessToken}`,
    );
    const otherActor = await access.authenticate(
      `Bearer ${other.public.accessToken}`,
    );
    await expect(
      sessions.changeRequiredPassword(
        f.uid,
        otherActor.sessionId,
        'Replacement-password-123456',
      ),
    ).rejects.toMatchObject({ status: 401 });
    const app = createFirebaseApplication({
      access,
      sessions,
      rateLimiter: new AuthRateLimiter(
        db,
        () =>
          7_000_000_000_000 + Number.parseInt(f.uid.slice(0, 6), 16) * 60_000,
      ),
      allowedOrigins: ['https://clinic.example.invalid'],
      secureCookies: true,
      readiness: () => Promise.resolve(),
    });
    const bearer = `Bearer ${first.public.accessToken}`;
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', bearer))
        .status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/change-password')
          .set('Authorization', bearer)
          .send({ password, uid: foreign.uid })
      ).status,
    ).toBe(400);
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', bearer)
      .send({ password: 'Replacement-password-123456' });
    expect(changed.status).toBe(200);
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', bearer))
        .body,
    ).toMatchObject({ id: f.uid, mustChangePassword: false });
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${second.public.accessToken}`)
      ).status,
    ).toBe(401);
    await expect(sessions.refresh(first.refreshToken)).resolves.toBeDefined();
    await expect(sessions.refresh(second.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      access.authenticate(`Bearer ${other.public.accessToken}`),
    ).resolves.toMatchObject({ uid: foreign.uid });
    expect(actor.uid).toBe(f.uid);
  });

  it('supports staff login ID without inventing email; email login is case insensitive; audits omit credentials', async () => {
    const staff = await fixture();
    const login = await staff.login();
    expect(login.public.user.email).toBeNull();
    expect(login.public.expiresInSeconds).toBe(900);
    expect(
      (await access.authenticate(`Bearer ${login.public.accessToken}`)).uid,
    ).toBe(staff.uid);
    const owner = await fixture({ owner: true, email: true });
    await expect(
      sessions.login({ identifier: owner.identifier.toUpperCase(), password }),
    ).resolves.toBeDefined();
    const audit = await db
      .collection(`clinics/${staff.clinicId}/auditLogs`)
      .get();
    expect(audit.size).toBe(1);
    const serialized = JSON.stringify(audit.docs.map((doc) => doc.data()));
    expect(serialized).not.toContain(password);
    expect(serialized).not.toContain(login.refreshToken);
    expect(serialized).not.toContain(login.public.accessToken);
  });
  it('rejects unknown credentials, unverified owners and inactive membership without creating sessions', async () => {
    await expect(
      sessions.login({ identifier: randomUUID(), password }),
    ).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    const owner = await fixture({ owner: true, unverified: true });
    await expect(owner.login()).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
    const staff = await fixture();
    await db
      .doc(`clinics/${staff.clinicId}/members/${staff.uid}`)
      .update({ status: 'INACTIVE' });
    await expect(staff.login()).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
    expect(
      (await db.collection('authSessions').where('uid', '==', owner.uid).get())
        .empty,
    ).toBe(true);
  });
  it('rotates refresh exactly once under concurrent calls; old cookie cannot refresh', async () => {
    const f = await fixture();
    const login = await f.login();
    const results = await Promise.allSettled([
      sessions.refresh(login.refreshToken),
      sessions.refresh(login.refreshToken),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    await expect(sessions.refresh(login.refreshToken)).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
    const success = results.find((r) => r.status === 'fulfilled');
    if (success?.status !== 'fulfilled')
      throw new Error('Missing successful refresh');
    expect(success.value.expiresAt).toEqual(login.expiresAt);
    await expect(
      sessions.refresh(success.value.refreshToken),
    ).resolves.toBeDefined();
  });
  it('provider failure preserves refresh and reassigned login identifiers cannot create a session', async () => {
    const f = await fixture();
    const login = await f.login();
    const unavailable = new AuthSessionService(db, {
      issue: () => Promise.reject(new Error('Synthetic provider failure')),
    });
    await expect(unavailable.refresh(login.refreshToken)).rejects.toThrow(
      'Synthetic provider failure',
    );
    await expect(sessions.refresh(login.refreshToken)).resolves.toBeDefined();
    const raced = new AuthSessionService(db, {
      issue: async (uid, sid) => {
        await db
          .doc(`identityLookup/${identityKey('loginId', f.identifier)}`)
          .update({ uid: randomUUID() });
        return provider.issue(uid, sid);
      },
    });
    const before = (
      await db.collection('authSessions').where('uid', '==', f.uid).get()
    ).size;
    await expect(
      raced.login({ identifier: f.identifier, password }),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (await db.collection('authSessions').where('uid', '==', f.uid).get())
        .size,
    ).toBe(before);
  });
  it('logout revokes one device, including a cookie just rotated by refresh', async () => {
    const f = await fixture();
    const first = await f.login();
    const second = await f.login();
    const rotated = await sessions.refresh(first.refreshToken);
    await sessions.logout(first.refreshToken);
    await expect(
      access.authenticate(`Bearer ${first.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(sessions.refresh(rotated.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      access.authenticate(`Bearer ${second.public.accessToken}`),
    ).resolves.toMatchObject({ uid: f.uid });
    await expect(sessions.logout('invalid')).resolves.toBeUndefined();
  });
  it('required password change retains current device, revokes other devices and rejects old password', async () => {
    const f = await fixture({ forced: true });
    const first = await f.login();
    const second = await f.login();
    const actor = await access.authenticate(
      `Bearer ${first.public.accessToken}`,
    );
    await expect(
      sessions.changeRequiredPassword(f.uid, actor.sessionId, password),
    ).rejects.toMatchObject({ code: 'PASSWORD_MUST_DIFFER' });
    await sessions.changeRequiredPassword(
      f.uid,
      actor.sessionId,
      'New-synthetic-password-98765',
    );
    await expect(
      access.authenticate(`Bearer ${first.public.accessToken}`),
    ).resolves.toMatchObject({ user: { mustChangePassword: false } });
    await expect(
      access.authenticate(`Bearer ${second.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(sessions.refresh(second.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    await expect(f.login()).rejects.toMatchObject({ status: 401 });
    await expect(
      sessions.login({
        identifier: f.identifier,
        password: 'New-synthetic-password-98765',
      }),
    ).resolves.toBeDefined();
  });
  it('expired sessions and membership deactivation revoke access and refresh', async () => {
    const f = await fixture();
    const first = await f.login();
    const actor = await access.authenticate(
      `Bearer ${first.public.accessToken}`,
    );
    await db
      .doc(`authSessions/${actor.sessionId}`)
      .update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    await expect(
      access.authenticate(`Bearer ${first.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(sessions.refresh(first.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    const second = await f.login();
    await db
      .doc(`clinics/${f.clinicId}/members/${f.uid}`)
      .update({ status: 'INACTIVE' });
    await expect(
      access.authenticate(`Bearer ${second.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(sessions.refresh(second.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
  });
  it('requires session-bound tokens, rejects UID mismatch and enforces the 15-minute application TTL', async () => {
    const f = await fixture();
    const login = await f.login();
    const decoded = await auth.verifyIdToken(login.public.accessToken, true);
    const verifier = (claims: typeof decoded) =>
      new FirebaseAccessService(
        { verifyIdToken: () => Promise.resolve(claims) } as unknown as Auth,
        db,
      );
    await expect(
      verifier({ ...decoded, appSessionId: undefined }).authenticate(
        `Bearer ${login.public.accessToken}`,
      ),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      verifier({
        ...decoded,
        iat: Math.floor(Date.now() / 1000) - 901,
      }).authenticate(`Bearer ${login.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    const actor = await access.authenticate(
      `Bearer ${login.public.accessToken}`,
    );
    await db
      .doc(`authSessions/${actor.sessionId}`)
      .update({ uid: randomUUID() });
    await expect(
      access.authenticate(`Bearer ${login.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    await db.doc(`authSessions/${actor.sessionId}`).update({ uid: f.uid });
    await auth.updateUser(f.uid, { disabled: true });
    await expect(
      access.authenticate(`Bearer ${login.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
  });
  it('API cookies are secure and strict, DTOs validated and foreign origins denied', async () => {
    const f = await fixture();
    const app = createFirebaseApplication({
      access,
      sessions,
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: ['https://clinic.example.invalid'],
      secureCookies: true,
      readiness: () => Promise.resolve(),
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: f.identifier, password });
    expect(login.status).toBe(200);
    const cookies = login.headers['set-cookie'] as unknown as string[];
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('Secure');
    expect(cookies[0]).toContain('SameSite=Strict');
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', (cookies[0] ?? '').split(';')[0] ?? '');
    expect(refresh.status).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .set('Origin', 'https://evil.example.invalid')
          .send({ identifier: f.identifier, password })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ identifier: f.identifier, password, clinicId: f.clinicId })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/logout')
          .set(
            'Cookie',
            (
              (refresh.headers['set-cookie'] as unknown as string[])[0] ?? ''
            ).split(';')[0] ?? '',
          )
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set(
            'Authorization',
            `Bearer ${authResponseSchema.parse(login.body).accessToken}`,
          )
      ).status,
    ).toBe(401);
  });
  it('durable throttling allows precisely five requests across independent limiter instances', async () => {
    const route = `test-${randomUUID()}`;
    const first = new AuthRateLimiter(db);
    const second = new AuthRateLimiter(db);
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        (i % 2 ? first : second).consume(route, 'synthetic-test-address'),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject({ status: 429 });
  });
});
