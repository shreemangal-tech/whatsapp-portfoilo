import { randomBytes, randomUUID } from 'node:crypto';
import { authResponseSchema } from '@clinic/contracts';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { Argon2PasswordHasher, SecretBox } from '@clinic/security';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import request from 'supertest';
import { OwnerCredentialsService } from '../src/identity/owner-credentials.service.js';
import {
  CredentialMailService,
  type CredentialMailProvider,
} from '../src/identity/credential-mail.service.js';
import {
  AuthSessionService,
  identityKey,
  secretHash,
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
  `credentials-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const box = new SecretBox(randomBytes(32).toString('hex'));
const hasher = new Argon2PasswordHasher();
let now = Date.now();
const clock = () => new Date(now);
const credentials = new OwnerCredentialsService(db, box, hasher, clock);
const sent = new Map<string, Parameters<CredentialMailProvider['send']>[0]>();
let attempts = 0;
let crashAfterAccept = false;
const delivery = new CredentialMailService(
  db,
  box,
  {
    send: (input) => {
      attempts++;
      sent.set(input.idempotencyKey, input);
      return crashAfterAccept
        ? Promise.reject(new Error('provider-private-token'))
        : Promise.resolve();
    },
  },
  clock,
);
const sessions = new AuthSessionService(
  db,
  new FirebaseAuthTokenProvider(auth, 'demo-key', '127.0.0.1:9299'),
);
const access = new FirebaseAccessService(auth, db);
const fixtures: { uid: string; clinicId: string; email: string }[] = [];
const password = 'Synthetic-owner-password-12345';
async function fixture(pending = false, owner = true) {
  const uid = randomUUID();
  const clinicId = randomUUID();
  const email = `${uid}@example.invalid`;
  fixtures.push({ uid, clinicId, email });
  await auth.createUser({ uid, email });
  await db.doc(`users/${uid}`).create({
    profile: {
      id: uid,
      email,
      loginId: null,
      name: 'Synthetic owner',
      mustChangePassword: false,
      platformRole: null,
    },
    status: pending ? 'PENDING_VERIFICATION' : 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: pending ? null : await hasher.hash(password),
    emailVerifiedAt: pending ? null : clock().toISOString(),
    membershipClinics: [clinicId],
  });
  await db.doc(`identityLookup/${identityKey('email', email)}`).create({ uid });
  await db
    .doc(`clinics/${clinicId}`)
    .create({ status: 'ACTIVE', deletedAt: null });
  await db.doc(`clinics/${clinicId}/members/${uid}`).create({
    id: randomUUID(),
    userId: uid,
    role: owner ? 'OWNER' : 'RECEPTIONIST',
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  return { uid, clinicId, email };
}
async function issue(
  f: { uid: string; email: string },
  purpose: 'activation' | 'reset',
) {
  await credentials.request(purpose, f.email);
  const gate = (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data();
  const digest = z.string().parse(gate?.[purpose]);
  await delivery.deliver(digest);
  const message = sent.get(`owner-${digest}`);
  if (!message) throw new Error('Missing synthetic delivery');
  return { digest, token: message.token };
}
afterAll(async () => {
  for (const f of fixtures) {
    for (const collection of [
      'authSessions',
      'ownerCredentialTokens',
      'credentialMail',
    ]) {
      const docs = await db
        .collection(collection)
        .where('uid', '==', f.uid)
        .get();
      for (const doc of docs.docs) await doc.ref.delete();
    }
    await db.doc(`ownerCredentialGates/${f.uid}`).delete();
    await db.recursiveDelete(db.doc(`clinics/${f.clinicId}`));
    await db.doc(`users/${f.uid}`).delete();
    await db.doc(`identityLookup/${identityKey('email', f.email)}`).delete();
    await auth.deleteUser(f.uid);
  }
  await db.terminate();
  await deleteApp(firebase);
});

describe('Firebase owner activation/reset and encrypted durable email', () => {
  it('revalidates email ownership before confirmation and mail delivery', async () => {
    for (const purpose of ['activation', 'reset'] as const) {
      const f = await fixture(purpose === 'activation');
      const link = await issue(f, purpose);
      const before = (await db.doc(`users/${f.uid}`).get()).data();
      await db
        .doc(`identityLookup/${identityKey('email', f.email)}`)
        .update({ uid: randomUUID() });
      await expect(
        credentials.confirm(purpose, link.token, password),
      ).rejects.toMatchObject({ status: 409 });
      expect((await db.doc(`users/${f.uid}`).get()).data()).toEqual(before);
      expect(
        (await db.doc(`ownerCredentialTokens/${link.digest}`).get()).data()
          ?.usedAt,
      ).toBeNull();

      await db
        .doc(`identityLookup/${identityKey('email', f.email)}`)
        .update({ uid: f.uid });
      if (purpose === 'activation') now += 60_001;
      await credentials.request(purpose, f.email);
      const digest = z
        .string()
        .parse(
          (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data()?.[
            purpose
          ],
        );
      await db.doc(`identityLookup/${identityKey('email', f.email)}`).delete();
      const sentBefore = attempts;
      await delivery.deliver(digest);
      expect(attempts).toBe(sentBefore);
      expect(
        (await db.doc(`credentialMail/${digest}`).get()).data(),
      ).toMatchObject({ status: 'SUPERSEDED', ciphertext: null });
    }
  });

  it('HTTP password recovery invalidates old devices and supports new login, refresh, me and logout', async () => {
    const f = await fixture();
    const old = await sessions.login({ identifier: f.email, password });
    const app = createFirebaseApplication({
      access,
      sessions,
      ownerCredentials: credentials,
      rateLimiter: new AuthRateLimiter(
        db,
        () =>
          7_000_000_000_000 + Number.parseInt(f.uid.slice(0, 6), 16) * 60_000,
      ),
      allowedOrigins: ['https://clinic.example.invalid'],
      secureCookies: true,
      readiness: () => Promise.resolve(),
    });
    expect(
      (
        await request(app)
          .post('/api/v1/auth/forgot-password')
          .send({ email: f.email })
      ).status,
    ).toBe(202);
    const digest = z
      .string()
      .parse(
        (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data()?.reset,
      );
    await delivery.deliver(digest);
    const token = sent.get(`owner-${digest}`)?.token;
    expect(token).toBeDefined();
    const replacement = 'HTTP-recovery-password-123456';
    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: replacement });
    expect(reset.status).toBe(200);
    expect(JSON.stringify(reset.body)).not.toContain(token ?? 'missing-token');
    expect(
      (
        await request(app)
          .post('/api/v1/auth/reset-password')
          .send({ token, password: replacement })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${old.public.accessToken}`)
      ).status,
    ).toBe(401);
    await expect(sessions.refresh(old.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: f.email, password: replacement });
    expect(login.status).toBe(200);
    const cookie = (response: typeof login) =>
      ((response.headers['set-cookie'] as unknown as string[])[0] ?? '').split(
        ';',
      )[0] ?? '';
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie(login));
    expect(refreshed.status).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set(
            'Authorization',
            `Bearer ${authResponseSchema.parse(refreshed.body).accessToken}`,
          )
      ).body,
    ).toMatchObject({ id: f.uid });
    expect(
      (
        await request(app)
          .post('/api/v1/auth/logout')
          .set('Cookie', cookie(refreshed))
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', cookie(refreshed))
      ).status,
    ).toBe(401);
  });

  it('encrypts link secrets, binds ciphertext to its record and clears payload after delivery', async () => {
    const f = await fixture(true);
    await credentials.request('activation', f.email);
    const digest = z
      .string()
      .parse(
        (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data()
          ?.activation,
      );
    const rawJob = (await db.doc(`credentialMail/${digest}`).get()).data();
    const ciphertext = z.string().parse(rawJob?.ciphertext);
    const payload = z
      .object({ token: z.string() })
      .parse(JSON.parse(box.open(ciphertext, digest)) as unknown);
    expect(secretHash(payload.token)).toBe(digest);
    expect(JSON.stringify(rawJob)).not.toContain(payload.token);
    expect(() => box.open(ciphertext, randomUUID())).toThrow(
      'ENCRYPTED_RECORD_INVALID',
    );
    await delivery.deliver(digest);
    await delivery.deliver(digest);
    expect(
      (await db.doc(`credentialMail/${digest}`).get()).data(),
    ).toMatchObject({ status: 'SENT', ciphertext: null, attempts: 1 });
  });
  it('activation is one-use under concurrency and makes a pending owner able to login', async () => {
    const f = await fixture(true);
    const link = await issue(f, 'activation');
    const results = await Promise.allSettled([
      credentials.confirm('activation', link.token, password),
      credentials.confirm('activation', link.token, password),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const login = await sessions.login({ identifier: f.email, password });
    expect(login.public.user.id).toBe(f.uid);
    const audits = await db.collection(`clinics/${f.clinicId}/auditLogs`).get();
    expect(JSON.stringify(audits.docs.map((doc) => doc.data()))).not.toContain(
      link.token,
    );
  });
  it('generic responses hide unknown/ineligible emails and activation cooldown suppresses duplicates', async () => {
    const f = await fixture(true);
    const known = await credentials.request('activation', f.email);
    expect(
      await credentials.request(
        'activation',
        `${randomUUID()}@example.invalid`,
      ),
    ).toEqual(known);
    await credentials.request('activation', f.email);
    expect(
      (
        await db
          .collection('ownerCredentialTokens')
          .where('uid', '==', f.uid)
          .get()
      ).size,
    ).toBe(1);
    const staff = await fixture(false, false);
    expect(await credentials.request('reset', staff.email)).toEqual(
      await credentials.request('reset', `${randomUUID()}@example.invalid`),
    );
    expect(
      (
        await db
          .collection('ownerCredentialTokens')
          .where('uid', '==', staff.uid)
          .get()
      ).empty,
    ).toBe(true);
    const misbound = await fixture();
    await db
      .doc(`clinics/${misbound.clinicId}/members/${misbound.uid}`)
      .update({ userId: randomUUID() });
    await credentials.request('reset', misbound.email);
    expect(
      (
        await db
          .collection('ownerCredentialTokens')
          .where('uid', '==', misbound.uid)
          .get()
      ).empty,
    ).toBe(true);
  });
  it('reset invalidates old links, all access/refresh sessions and the previous password', async () => {
    const f = await fixture();
    const login = await sessions.login({ identifier: f.email, password });
    const first = await issue(f, 'reset');
    const second = await issue(f, 'reset');
    await expect(
      credentials.confirm('reset', first.token, password),
    ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
    const replacement = 'Replacement-owner-password-98765';
    await credentials.confirm('reset', second.token, replacement);
    await expect(
      credentials.confirm('reset', second.token, replacement),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      access.authenticate(`Bearer ${login.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(sessions.refresh(login.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      sessions.login({ identifier: f.email, password }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      sessions.login({ identifier: f.email, password: replacement }),
    ).resolves.toBeDefined();
  });
  it('expired links, removed owner permissions and changed emails cannot reset credentials', async () => {
    const f = await fixture();
    const link = await issue(f, 'reset');
    await db
      .doc(`ownerCredentialTokens/${link.digest}`)
      .update({ expiresAt: new Date(now - 1).toISOString() });
    await expect(
      credentials.confirm('reset', link.token, password),
    ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
    const current = await issue(f, 'reset');
    await db
      .doc(`clinics/${f.clinicId}/members/${f.uid}`)
      .update({ status: 'INACTIVE' });
    await expect(
      credentials.confirm('reset', current.token, password),
    ).rejects.toMatchObject({ status: 409 });
    await db
      .doc(`clinics/${f.clinicId}/members/${f.uid}`)
      .update({ status: 'ACTIVE' });
    await db
      .doc(`users/${f.uid}`)
      .update({ 'profile.email': `${randomUUID()}@example.invalid` });
    await expect(
      credentials.confirm('reset', current.token, password),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('expired send leases retry with stable provider idempotency; stale jobs never send', async () => {
    const f = await fixture();
    crashAfterAccept = true;
    const link = await issue(f, 'reset');
    const before = attempts;
    crashAfterAccept = false;
    now += 120_000;
    await delivery.drain();
    expect(attempts).toBeGreaterThan(before);
    expect(
      (await db.doc(`credentialMail/${link.digest}`).get()).data()?.status,
    ).toBe('SENT');
    await credentials.request('reset', f.email);
    const stale = z
      .string()
      .parse(
        (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data()?.reset,
      );
    await credentials.request('reset', f.email);
    const count = attempts;
    await delivery.deliver(stale);
    expect(attempts).toBe(count);
    expect((await db.doc(`credentialMail/${stale}`).get()).data()?.status).toBe(
      'SUPERSEDED',
    );
  });
  it('retains 202 generic API responses, validates DTOs and supports confirm-to-login', async () => {
    const f = await fixture(true);
    const limiterClock = Date.now() + randomBytes(3).readUIntBE(0, 3) * 60_000;
    const app = createFirebaseApplication({
      access,
      sessions,
      ownerCredentials: credentials,
      rateLimiter: new AuthRateLimiter(db, () => limiterClock),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const response = await request(app)
      .post('/api/v1/auth/owner/activate/request')
      .send({ email: f.email });
    expect(response.status).toBe(202);
    const link = await issue(f, 'activation');
    expect(
      (
        await request(app)
          .post('/api/v1/auth/owner/activate/confirm')
          .send({ token: link.token, password })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ identifier: f.email, password })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/forgot-password')
          .send({ email: f.email, uid: f.uid })
      ).status,
    ).toBe(400);
  });
  it('recovers an expired send lease once across workers and bounds persistent failures', async () => {
    const f = await fixture();
    await credentials.request('reset', f.email);
    const digest = z
      .string()
      .parse(
        (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data()?.reset,
      );
    const ref = db.doc(`credentialMail/${digest}`);
    await ref.update({
      status: 'SENDING',
      attempts: 1,
      leaseId: randomUUID(),
      leaseUntil: new Date(now - 1).toISOString(),
      nextAttemptAt: new Date(now - 1).toISOString(),
    });
    const keys: string[] = [];
    const provider: CredentialMailProvider = {
      send: (input) => {
        keys.push(input.idempotencyKey);
        return Promise.resolve();
      },
    };
    const workers = [
      new CredentialMailService(db, box, provider, clock),
      new CredentialMailService(db, box, provider, clock),
    ];
    await Promise.all(workers.map((worker) => worker.deliver(digest)));
    expect(keys).toEqual([`owner-${digest}`]);
    await credentials.request('reset', f.email);
    const failing = z
      .string()
      .parse(
        (await db.doc(`ownerCredentialGates/${f.uid}`).get()).data()?.reset,
      );
    const badWorker = new CredentialMailService(
      db,
      box,
      {
        send: () =>
          Promise.reject(new Error('must-not-store-this-provider-secret')),
      },
      clock,
    );
    for (let i = 0; i < 5; i++) {
      await badWorker.deliver(failing);
      now += (30 * 2 ** (i + 1) + 1) * 1_000;
    }
    const record = (await db.doc(`credentialMail/${failing}`).get()).data();
    expect(record).toMatchObject({
      status: 'FAILED',
      attempts: 5,
      ciphertext: null,
      failureCode: 'MAIL_DELIVERY_FAILED',
    });
    expect(JSON.stringify(record)).not.toContain(
      'must-not-store-this-provider-secret',
    );
    const removed = await fixture();
    await credentials.request('reset', removed.email);
    const pending = z
      .string()
      .parse(
        (await db.doc(`ownerCredentialGates/${removed.uid}`).get()).data()
          ?.reset,
      );
    await db
      .doc(`clinics/${removed.clinicId}/members/${removed.uid}`)
      .update({ status: 'INACTIVE' });
    const sentBefore = attempts;
    await delivery.deliver(pending);
    expect(attempts).toBe(sentBefore);
    expect(
      (await db.doc(`credentialMail/${pending}`).get()).data()?.status,
    ).toBe('SUPERSEDED');
    const malformed = secretHash(randomUUID());
    await db.doc(`credentialMail/${malformed}`).create({
      uid: removed.uid,
      status: 'PENDING',
      ciphertext: 'corrupt-private-data',
    });
    await delivery.deliver(malformed);
    expect(
      (await db.doc(`credentialMail/${malformed}`).get()).data(),
    ).toMatchObject({
      status: 'FAILED',
      failureCode: 'MAIL_JOB_INVALID',
      ciphertext: null,
    });
  });
});
