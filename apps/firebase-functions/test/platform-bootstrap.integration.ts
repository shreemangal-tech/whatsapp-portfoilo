import { userRecordSchema } from '../src/identity/identity-record.js';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest';
import { PlatformBootstrapService } from '../src/identity/platform-bootstrap.service.js';
import {
  AuthSessionService,
  identityKey,
} from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import request from 'supertest';
import { z } from 'zod';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `bootstrap-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const secret = randomBytes(32).toString('base64url');
const service = new PlatformBootstrapService(db, auth, secret);
const limiterClock = Date.now() + randomBytes(3).readUIntBE(0, 3) * 60_000;
const fingerprints = new Map<string, string>();
const input = () => {
  const value = {
    email: `${randomUUID()}@example.invalid`,
    name: 'Synthetic Platform Owner',
    password: 'Synthetic-bootstrap-password-12345',
  };
  fingerprints.set(
    createHmac('sha256', secret).update(JSON.stringify(value)).digest('hex'),
    value.email,
  );
  return value;
};
beforeAll(async () => {
  if ((await db.doc('system/platformBootstrap').get()).exists)
    throw new Error('BOOTSTRAP_TEST_REQUIRES_UNUSED_DEMO_PROJECT');
});
afterEach(async () => {
  const ref = db.doc('system/platformBootstrap');
  const setup = (await ref.get()).data();
  if (
    !setup ||
    typeof setup.fingerprint !== 'string' ||
    typeof setup.uid !== 'string'
  )
    return;
  const email = fingerprints.get(setup.fingerprint);
  if (!email) return;
  const uid = setup.uid;
  const sessions = await db
    .collection('authSessions')
    .where('uid', '==', uid)
    .get();
  for (const doc of sessions.docs) await doc.ref.delete();
  const audits = await db
    .collection('platformAuditLogs')
    .where('entityId', '==', uid)
    .get();
  for (const doc of audits.docs) await doc.ref.delete();
  try {
    await auth.deleteUser(uid);
  } catch (error: unknown) {
    if (!(
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'auth/user-not-found'
    ))
      throw error;
  }
  await db.doc(`users/${uid}`).delete();
  await db.doc(`identityLookup/${identityKey('email', email)}`).delete();
  await ref.delete();
});
afterAll(async () => {
  await db.terminate();
  await deleteApp(firebase);
});

describe('Fresh Firebase Platform Owner bootstrap', () => {
  it('retains bootstrap HTTP status and response contract followed by a real login', async () => {
    const owner = input();
    const sessionService = new AuthSessionService(
      db,
      new FirebaseAuthTokenProvider(auth, 'demo-key', '127.0.0.1:9299'),
    );
    const app = createFirebaseApplication({
      access: new FirebaseAccessService(auth, db),
      sessions: sessionService,
      bootstrap: service,
      rateLimiter: new AuthRateLimiter(db, () => limiterClock),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const created = await request(app)
      .post('/api/v1/platform/bootstrap')
      .set('x-platform-bootstrap-token', secret)
      .send(owner);
    expect(created.status).toBe(201);
    const result = z.object({ userId: z.uuid() }).strict().parse(created.body);
    const login = await sessionService.login({
      identifier: owner.email,
      password: owner.password,
    });
    expect(login.public.user.id).toBe(result.userId);
    expect(login.public.user.platformRole).toBe('PLATFORM_OWNER');
  });
  it('is disabled without a strong configured secret and validates input before writes', async () => {
    await expect(
      new PlatformBootstrapService(db, auth, undefined).bootstrap(
        undefined,
        input(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(service.bootstrap('incorrect', input())).rejects.toMatchObject(
      { status: 403 },
    );
    await expect(
      service.bootstrap(secret, { ...input(), platformRole: 'PLATFORM_OWNER' }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await db.doc('system/platformBootstrap').get()).exists).toBe(false);
  });
  it('creates one real identity and server-owned platform profile, allowing login without a clinic', async () => {
    const owner = input();
    const created = await service.bootstrap(secret, owner);
    expect((await auth.getUser(created.userId)).email).toBe(owner.email);
    const sessions = new AuthSessionService(
      db,
      new FirebaseAuthTokenProvider(auth, 'demo-key', '127.0.0.1:9299'),
    );
    const login = await sessions.login({
      identifier: owner.email,
      password: owner.password,
    });
    const access = new FirebaseAccessService(auth, db);
    const actor = await access.authenticate(
      `Bearer ${login.public.accessToken}`,
    );
    await expect(access.requirePlatformOwner(actor)).resolves.toBeUndefined();
    await expect(service.bootstrap(secret, owner)).rejects.toMatchObject({
      code: 'PLATFORM_ALREADY_BOOTSTRAPPED',
    });
    const setup = (await db.doc('system/platformBootstrap').get()).data();
    expect(JSON.stringify(setup)).not.toContain(owner.password);
    expect(JSON.stringify(setup)).not.toContain(secret);
  });
  it('concurrent distinct bootstrap requests cannot create two owners', async () => {
    const results = await Promise.allSettled([
      service.bootstrap(secret, input()),
      service.bootstrap(secret, input()),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    const setup = (await db.doc('system/platformBootstrap').get()).data();
    expect(setup?.status).toBe('ACTIVE');
  });
  it('provider failure leaves an inaccessible pending identity and the same input resumes safely', async () => {
    const owner = input();
    const unavailable = new PlatformBootstrapService(
      db,
      {
        getUser: () => Promise.reject(new Error('Synthetic outage')),
      } as unknown as Auth,
      secret,
    );
    await expect(unavailable.bootstrap(secret, owner)).rejects.toMatchObject({
      status: 503,
    });
    const setup = (await db.doc('system/platformBootstrap').get()).data();
    expect(setup?.status).toBe('PENDING');
    const users = await db
      .collection('users')
      .where('profile.email', '==', owner.email)
      .get();
    expect(
      users.docs.map((doc) => userRecordSchema.parse(doc.data()).status),
    ).toEqual(['PENDING_VERIFICATION']);
    const created = await service.bootstrap(secret, owner);
    expect(created.userId).toBe(setup?.uid);
    expect((await db.doc(`users/${created.userId}`).get()).data()?.status).toBe(
      'ACTIVE',
    );
  });
});
