import { randomBytes, randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { SecretBox } from '@clinic/security';
import { conditionalTransaction } from '@clinic/firestore';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import request from 'supertest';
import { PlatformClinicsService } from '../src/platform/platform-clinics.service.js';
import { ClinicOnboardingService } from '../src/platform/clinic-onboarding.service.js';
import { OwnerCredentialsService } from '../src/identity/owner-credentials.service.js';
import {
  CredentialMailService,
  type CredentialMailProvider,
} from '../src/identity/credential-mail.service.js';
import {
  FirebaseAccessService,
  type FirebaseActor,
} from '../src/identity/access.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import {
  AuthSessionService,
  identityKey,
} from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';
import { authResponseSchema, provisionedClinicSchema } from '@clinic/contracts';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `platform-clinics-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const box = new SecretBox(randomBytes(32).toString('hex'));
const credentials = new OwnerCredentialsService(db, box);
const access = new FirebaseAccessService(auth, db);
const onboarding = new ClinicOnboardingService(db, auth, credentials);
const service = new PlatformClinicsService(db, access, onboarding);
const provider = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const sessions = new AuthSessionService(db, provider);
const sent = new Map<string, Parameters<CredentialMailProvider['send']>[0]>();
const mail = new CredentialMailService(db, box, {
  send: (input) => {
    sent.set(input.idempotencyKey, input);
    return Promise.resolve();
  },
});
const slugs = new Set<string>();
const uid = randomUUID();
const sessionId = randomUUID();
let actor: FirebaseActor;
let token = '';
const input = () => {
  const slug = `clinic-${randomUUID()}`;
  slugs.add(slug);
  return {
    clinic: {
      name: `Clinic ${slug}`,
      slug,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    },
    owner: {
      name: 'Synthetic owner',
      email: `${randomUUID()}@example.invalid`,
    },
  };
};
beforeAll(async () => {
  await auth.createUser({ uid });
  await db.doc(`users/${uid}`).create({
    profile: {
      id: uid,
      email: `${uid}@example.invalid`,
      loginId: null,
      name: 'Synthetic administrator',
      mustChangePassword: false,
      platformRole: 'PLATFORM_OWNER',
    },
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: null,
    emailVerifiedAt: null,
    membershipClinics: [],
  });
  const at = new Date();
  await db.doc(`authSessions/${sessionId}`).create({
    uid,
    userId: uid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: at.toISOString(),
    lastUsedAt: at.toISOString(),
    expiresAt: new Date(at.getTime() + 86400000).toISOString(),
    revokedAt: null,
  });
  token = await provider.issue(uid, sessionId);
  actor = await access.authenticate(`Bearer ${token}`);
});
afterAll(async () => {
  for (const slug of slugs) {
    const ref = db.doc(`clinicSlugs/${slug}`);
    const claim = (await ref.get()).data();
    if (typeof claim?.clinicId !== 'string') continue;
    const clinicId = claim.clinicId;
    const clinic = (await db.doc(`clinics/${clinicId}`).get()).data();
    const owners = z.array(z.string()).parse(clinic?.ownerUids);
    for (const owner of owners) {
      for (const collection of [
        'authSessions',
        'ownerCredentialTokens',
        'credentialMail',
        'identityLookup',
      ]) {
        for (const doc of (
          await db.collection(collection).where('uid', '==', owner).get()
        ).docs)
          await doc.ref.delete();
      }
      await db.doc(`ownerCredentialGates/${owner}`).delete();
      await db.doc(`users/${owner}`).delete();
      try {
        await auth.deleteUser(owner);
      } catch (error: unknown) {
        if (!(
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'auth/user-not-found'
        ))
          throw error;
      }
    }
    await db.doc(`clinicOnboarding/${clinicId}`).delete();
    await db.recursiveDelete(db.doc(`clinics/${clinicId}`));
    await ref.delete();
  }
  await db.doc(`authSessions/${sessionId}`).delete();
  await db.doc(`users/${uid}`).delete();
  await auth.deleteUser(uid);
  await db.terminate();
  await deleteApp(firebase);
});
async function link(ownerUid: string) {
  const digest = z
    .string()
    .parse(
      (await db.doc(`ownerCredentialGates/${ownerUid}`).get()).data()
        ?.activation,
    );
  await mail.deliver(digest);
  const message = sent.get(`owner-${digest}`);
  if (!message) throw new Error('Missing synthetic invitation');
  return message;
}

describe('Firebase platform clinic provisioning and invitation recovery', () => {
  it('creates authoritative clinic/defaults, a pending owner and UID-only Firebase identity; activation enables scoped login', async () => {
    const data = input();
    const created = await service.provision(actor, data);
    expect(created).toMatchObject({
      activationEmailSent: false,
      activationEmailStatus: 'PENDING',
      ownerEmail: data.owner.email,
    });
    expect((await auth.getUser(created.ownerUserId)).email).toBeUndefined();
    expect(
      (await db.doc(`clinics/${created.clinicId}`).get()).data(),
    ).toMatchObject({
      timezone: data.clinic.timezone,
      currency: data.clinic.currency,
      entitlementMode: 'RESTRICTED',
      defaultBookingHorizonDays: 60,
      defaultLeadTimeMinutes: 60,
    });
    await expect(
      sessions.login({
        identifier: data.owner.email,
        password: 'Synthetic-password-12345',
      }),
    ).rejects.toMatchObject({ status: 401 });
    const invitation = await link(created.ownerUserId);
    await credentials.confirm(
      'activation',
      invitation.token,
      'Synthetic-password-12345',
    );
    const login = await sessions.login({
      identifier: data.owner.email,
      password: 'Synthetic-password-12345',
    });
    const owner = await access.authenticate(
      `Bearer ${login.public.accessToken}`,
    );
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, owner, created.clinicId, ['CLINIC_READ']),
      ),
    ).resolves.toMatchObject({ role: 'OWNER' });
    await expect(service.list(owner)).rejects.toMatchObject({ status: 403 });
    const other = await service.provision(actor, input());
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, owner, other.clinicId, ['CLINIC_READ']),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(service.resend(owner, other.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    const rows = await service.list(actor);
    expect(rows.find((row) => row.id === created.clinicId)).toMatchObject({
      ownerStatus: 'ACTIVE',
      ownerCount: 1,
    });
  });
  it('prevents duplicate slugs and email claims under independent concurrent requests', async () => {
    const first = input();
    const second = input();
    second.clinic.slug = first.clinic.slug;
    const result = await Promise.allSettled([
      service.provision(actor, first),
      service.provision(actor, second),
    ]);
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = result.find((r) => r.status === 'rejected');
    if (rejected?.status !== 'rejected')
      throw new Error('Expected uniqueness conflict');
    expect(rejected.reason).toMatchObject({
      code: 'PLATFORM_CLINIC_OR_OWNER_CONFLICT',
    });
    const third = input();
    const fourth = input();
    fourth.owner.email = third.owner.email;
    const emails = await Promise.allSettled([
      service.provision(actor, third),
      service.provision(actor, fourth),
    ]);
    expect(emails.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(emails.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
  it('preserves clinic and pending owner on provider outage, then resend resumes the same identity', async () => {
    const failing = new ClinicOnboardingService(
      db,
      {
        getUser: () => Promise.reject(new Error('provider-private-secret')),
      } as unknown as Auth,
      credentials,
    );
    const broken = new PlatformClinicsService(db, access, failing);
    const data = input();
    const created = await broken.provision(actor, data);
    expect(created.activationEmailStatus).toBe('FAILED');
    expect(
      (await db.doc(`users/${created.ownerUserId}`).get()).data()?.status,
    ).toBe('PENDING_VERIFICATION');
    const job = (
      await db.doc(`clinicOnboarding/${created.clinicId}`).get()
    ).data();
    expect(JSON.stringify(job)).not.toContain('provider-private-secret');
    expect((await service.resend(actor, created.clinicId)).status).toBe(
      'PENDING',
    );
    expect((await auth.getUser(created.ownerUserId)).uid).toBe(
      created.ownerUserId,
    );
    expect(
      (await db.doc(`clinicSlugs/${data.clinic.slug}`).get()).data()?.clinicId,
    ).toBe(created.clinicId);
    await link(created.ownerUserId);
    await auth.updateUser(created.ownerUserId, { disabled: true });
    expect((await service.resend(actor, created.clinicId)).status).toBe(
      'FAILED',
    );
  });
  it('email correction claims uniqueness, invalidates old links and cannot alter an active owner', async () => {
    const data = input();
    const created = await service.provision(actor, data);
    const original = await link(created.ownerUserId);
    const replacement = `${randomUUID()}@example.invalid`;
    expect(
      (
        await service.correctEmail(actor, created.clinicId, {
          email: replacement,
        })
      ).ownerEmail,
    ).toBe(replacement);
    expect(
      (
        await db
          .doc(`identityLookup/${identityKey('email', data.owner.email)}`)
          .get()
      ).exists,
    ).toBe(false);
    await expect(
      credentials.confirm(
        'activation',
        original.token,
        'Synthetic-password-12345',
      ),
    ).rejects.toMatchObject({ code: 'OWNER_ACTIVATION_INVALID' });
    const corrected = await link(created.ownerUserId);
    expect(corrected.email).toBe(replacement);
    await credentials.confirm(
      'activation',
      corrected.token,
      'Synthetic-password-12345',
    );
    await expect(
      sessions.login({
        identifier: replacement,
        password: 'Synthetic-password-12345',
      }),
    ).resolves.toBeDefined();
    await expect(
      service.correctEmail(actor, created.clinicId, {
        email: data.owner.email,
      }),
    ).rejects.toMatchObject({ code: 'OWNER_INVITATION_NOT_AVAILABLE' });
    const sibling = await service.provision(actor, input());
    await expect(
      service.correctEmail(actor, sibling.clinicId, { email: replacement }),
    ).rejects.toMatchObject({ code: 'OWNER_EMAIL_ALREADY_IN_USE' });
  });
  it('a Platform Owner revoked between authorization and commit cannot provision a clinic', async () => {
    let reached: () => void = () => undefined;
    let release: () => void = () => undefined;
    const authorized = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = access.requirePlatformOwner.bind(access);
    let first = true;
    const spy = vi
      .spyOn(access, 'requirePlatformOwner')
      .mockImplementation(async (current, reader) => {
        await original(current, reader);
        if (first && reader) {
          first = false;
          reached();
          await resume;
        }
      });
    const data = input();
    const action = service.provision(actor, data);
    try {
      await authorized;
      await db.doc(`users/${uid}`).update({ 'profile.platformRole': null });
      release();
      await expect(action).rejects.toMatchObject({ status: 401 });
      expect(
        (await db.doc(`clinicSlugs/${data.clinic.slug}`).get()).exists,
      ).toBe(false);
    } finally {
      release();
      spy.mockRestore();
      await db
        .doc(`users/${uid}`)
        .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
    }
  });
  it('HTTP contracts retain create/resend statuses, strict validation and current clinic suspension', async () => {
    const app = createFirebaseApplication({
      access,
      sessions,
      platformClinics: service,
      ownerCredentials: credentials,
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const data = input();
    const response = await request(app)
      .post('/api/v1/platform/clinics')
      .set('Authorization', `Bearer ${token}`)
      .send(data);
    expect(response.status).toBe(201);
    const created = provisionedClinicSchema.parse(response.body);
    expect(
      (
        await request(app)
          .post(
            `/api/v1/platform/clinics/${created.clinicId}/owner-invitation/resend`,
          )
          .set('Authorization', `Bearer ${token}`)
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/v1/platform/clinics')
          .set('Authorization', `Bearer ${token}`)
          .send({ ...input(), clinicId: randomUUID() })
      ).status,
    ).toBe(400);
    const correctedEmail = `${randomUUID()}@example.invalid`;
    const corrected = await request(app)
      .patch(`/api/v1/platform/clinics/${created.clinicId}/owner-invitation`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: correctedEmail });
    expect(corrected.status).toBe(200);
    data.owner.email = correctedEmail;
    const listed = await request(app)
      .get('/api/v1/platform/clinics')
      .set('Authorization', `Bearer ${token}`);
    expect(listed.status).toBe(200);
    expect(listed.text).not.toContain('passwordHash');
    const invitation = await link(created.ownerUserId);
    await credentials.confirm(
      'activation',
      invitation.token,
      'Synthetic-password-12345',
    );
    const login = await request(app).post('/api/v1/auth/login').send({
      identifier: data.owner.email,
      password: 'Synthetic-password-12345',
    });
    const ownerToken = authResponseSchema.parse(login.body).accessToken;
    expect(
      (
        await request(app)
          .get('/api/v1/platform/clinics')
          .set('Authorization', `Bearer ${ownerToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/platform/clinics/${created.clinicId}/status`)
          .set('Authorization', `Bearer ${token}`)
          .send({ status: 'SUSPENDED' })
      ).status,
    ).toBe(200);
    const owner = await access.authenticate(`Bearer ${ownerToken}`);
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, owner, created.clinicId, ['CLINIC_READ']),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('recovers expired onboarding leases once across workers and bounds provider failures', async () => {
    const failingWorker = new ClinicOnboardingService(
      db,
      {
        getUser: () => Promise.reject(new Error('Synthetic outage')),
      } as unknown as Auth,
      credentials,
    );
    const broken = new PlatformClinicsService(db, access, failingWorker);
    const created = await broken.provision(actor, input());
    const ref = db.doc(`clinicOnboarding/${created.clinicId}`);
    const past = new Date(Date.now() - 1).toISOString();
    await ref.update({
      status: 'RUNNING',
      leaseId: randomUUID(),
      leaseUntil: past,
      nextAttemptAt: past,
    });
    await Promise.all([
      onboarding.run(created.clinicId),
      new ClinicOnboardingService(db, auth, credentials).run(created.clinicId),
    ]);
    expect((await ref.get()).data()).toMatchObject({
      status: 'READY',
      attempts: 2,
    });
    expect(
      (
        await db
          .collection('ownerCredentialTokens')
          .where('uid', '==', created.ownerUserId)
          .get()
      ).size,
    ).toBe(1);
    const exhausted = await broken.provision(actor, input());
    const failedRef = db.doc(`clinicOnboarding/${exhausted.clinicId}`);
    for (let i = 0; i < 4; i++) {
      await failedRef.update({ nextAttemptAt: past });
      await failingWorker.run(exhausted.clinicId);
    }
    expect((await failedRef.get()).data()).toMatchObject({
      status: 'FAILED',
      attempts: 5,
    });
    await service.resend(actor, exhausted.clinicId);
    expect((await failedRef.get()).data()?.status).toBe('READY');
    await failedRef.update({ uid: 'invalid/uid' });
    await onboarding.run(exhausted.clinicId);
    expect((await failedRef.get()).data()).toMatchObject({
      status: 'FAILED',
      failureCode: 'ONBOARDING_JOB_INVALID',
    });
    expect(
      (await service.list(actor)).find((row) => row.id === exhausted.clinicId)
        ?.invitationStatus,
    ).toBe('FAILED');
  });
  it('activation racing email correction has one winner and deleted clinics cannot be reactivated', async () => {
    const created = await service.provision(actor, input());
    const invitation = await link(created.ownerUserId);
    const results = await Promise.allSettled([
      credentials.confirm(
        'activation',
        invitation.token,
        'Synthetic-password-12345',
      ),
      service.correctEmail(actor, created.clinicId, {
        email: `${randomUUID()}@example.invalid`,
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    await db
      .doc(`clinics/${created.clinicId}`)
      .update({ deletedAt: new Date().toISOString() });
    await expect(
      service.updateStatus(actor, created.clinicId, { status: 'ACTIVE' }),
    ).rejects.toMatchObject({ code: 'CLINIC_DELETED' });
    expect(
      (await service.list(actor)).some((row) => row.id === created.clinicId),
    ).toBe(false);
  });
});
