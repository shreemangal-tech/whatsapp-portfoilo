import { randomBytes, randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { SecretBox } from '@clinic/security';
import {
  planFeatureKeyValues,
  teamMemberSchema,
  authResponseSchema,
} from '@clinic/contracts';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import request from 'supertest';
import {
  FirebaseAccessService,
  type FirebaseActor,
} from '../src/identity/access.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { FirebaseUidIdentityProvider } from '../src/identity/firebase-identity-provider.js';
import { StaffIdentityService } from '../src/identity/staff-identity.service.js';
import {
  AuthSessionService,
  identityKey,
} from '../src/identity/auth-session.service.js';
import { OwnerCredentialsService } from '../src/identity/owner-credentials.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebasePlanService } from '../src/billing/plan.service.js';
import { FirebaseSubscriptionService } from '../src/billing/subscription.service.js';
import { PlatformClinicsService } from '../src/platform/platform-clinics.service.js';
import { ClinicOnboardingService } from '../src/platform/clinic-onboarding.service.js';
import { FirebaseTeamService } from '../src/team/team.service.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `team-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const entitlements = new FirebaseEntitlementService(db);
const identities = new StaffIdentityService(
  db,
  new FirebaseUidIdentityProvider(auth),
);
const team = new FirebaseTeamService(db, access, entitlements, identities);
const box = new SecretBox(randomBytes(32).toString('hex'));
const credentials = new OwnerCredentialsService(db, box);
const clinics = new PlatformClinicsService(
  db,
  access,
  new ClinicOnboardingService(db, auth, credentials),
);
const plans = new FirebasePlanService(db, access);
const subscriptions = new FirebaseSubscriptionService(db, access);
const provider = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const sessions = new AuthSessionService(db, provider);
const rootUid = randomUUID();
const rootSid = randomUUID();
let admin: FirebaseActor;
const clinicIds: string[] = [];
const planIds: string[] = [];
const temporary = 'Temporary-staff-password-12345';
const privatePassword = 'Private-staff-password-98765';
beforeAll(async () => {
  await auth.createUser({ uid: rootUid });
  await db
    .doc(`identityLookup/${identityKey('email', `${rootUid}@example.invalid`)}`)
    .create({ uid: rootUid });
  await db.doc(`users/${rootUid}`).create({
    profile: {
      id: rootUid,
      email: `${rootUid}@example.invalid`,
      loginId: null,
      name: 'Synthetic staff administrator',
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
  const at = new Date().toISOString();
  await db.doc(`authSessions/${rootSid}`).create({
    uid: rootUid,
    userId: rootUid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: at,
    lastUsedAt: at,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    revokedAt: null,
  });
  admin = await access.authenticate(
    `Bearer ${await provider.issue(rootUid, rootSid)}`,
  );
});
async function clinic(limit = 20) {
  const email = `${randomUUID()}@example.invalid`;
  const c = await clinics.provision(admin, {
    clinic: {
      name: `Clinic ${randomUUID()}`,
      slug: `clinic-${randomUUID()}`,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    },
    owner: { name: 'Synthetic owner', email },
  });
  clinicIds.push(c.clinicId);
  const digest = z
    .string()
    .parse(
      (await db.doc(`ownerCredentialGates/${c.ownerUserId}`).get()).data()
        ?.activation,
    );
  const encrypted = z
    .string()
    .parse((await db.doc(`credentialMail/${digest}`).get()).data()?.ciphertext);
  const link = z
    .object({ token: z.string() })
    .parse(JSON.parse(box.open(encrypted, digest)) as unknown);
  await credentials.confirm('activation', link.token, privatePassword);
  const login = await sessions.login({
    identifier: email,
    password: privatePassword,
  });
  const p = await plans.create(admin, {
    name: `Staff plan ${randomUUID()}`,
    code: `STAFF_${randomUUID().replaceAll('-', '_')}`,
    priceMinor: 100,
    currency: 'INR',
    doctorLimit: 20,
    receptionistLimit: limit,
    features: [...planFeatureKeyValues],
  });
  planIds.push(p.id);
  await subscriptions.create(admin, c.clinicId, {
    planId: p.id,
    startsAt: new Date(Date.now() - 60000).toISOString(),
    endsAt: new Date(Date.now() + 86400000).toISOString(),
  });
  return {
    ...c,
    actor: await access.authenticate(`Bearer ${login.public.accessToken}`),
    token: login.public.accessToken,
    planId: p.id,
  };
}
const input = () => ({
  role: 'RECEPTIONIST',
  email: `${randomUUID()}@example.invalid`,
  name: 'Synthetic receptionist',
  initialPassword: temporary,
});
async function signed(identifier: string, password: string) {
  const login = await sessions.login({ identifier, password });
  return {
    ...login,
    actor: await access.authenticate(`Bearer ${login.public.accessToken}`),
  };
}
async function doctor(clinicId: string, active = true) {
  const id = randomUUID();
  await db.doc(`clinics/${clinicId}/doctors/${id}`).create({
    id,
    name: 'Synthetic Doctor',
    isActive: active,
    userId: null,
    deletedAt: null,
  });
  return id;
}
afterAll(async () => {
  const users = new Set<string>([rootUid]);
  for (const id of clinicIds) {
    for (const doc of (await db.collection(`clinics/${id}/members`).get()).docs)
      users.add(doc.id);
    const clinicDoc = (await db.doc(`clinics/${id}`).get()).data();
    if (typeof clinicDoc?.slug === 'string')
      await db.doc(`clinicSlugs/${clinicDoc.slug}`).delete();
    await db.doc(`clinicSubscriptions/${id}`).delete();
    await db.doc(`entitlementReconciliations/${id}`).delete();
    await db.doc(`clinicOnboarding/${id}`).delete();
    await db.recursiveDelete(db.doc(`clinics/${id}`));
  }
  for (const uid of users) {
    for (const collection of [
      'identityLookup',
      'authSessions',
      'ownerCredentialTokens',
      'credentialMail',
    ])
      for (const doc of (
        await db.collection(collection).where('uid', '==', uid).get()
      ).docs)
        await doc.ref.delete();
    await db.doc(`users/${uid}`).delete();
    await db.doc(`staffIdentityJobs/${uid}`).delete();
    await db.doc(`ownerCredentialGates/${uid}`).delete();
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
  }
  for (const id of planIds) {
    const p = (await db.doc(`plans/${id}`).get()).data();
    if (typeof p?.code === 'string')
      await db.doc(`planCodes/${p.code}`).delete();
    await db.doc(`plans/${id}`).delete();
  }
  for (const doc of (
    await db
      .collection('platformAuditLogs')
      .where('actorUserId', '==', rootUid)
      .get()
  ).docs)
    await doc.ref.delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('Firebase Team credentials, isolation and doctor linkage', () => {
  it('creates a real staff identity with restricted temporary login, then permits a private password', async () => {
    const c = await clinic();
    const data = input();
    const member = await team.create(c.actor, c.clinicId, data);
    expect(member).toMatchObject({
      mustChangePassword: true,
      initialPasswordApplied: true,
      status: 'ACTIVE',
    });
    expect((await auth.getUser(member.userId)).email).toBeUndefined();
    const login = await signed(data.email, temporary);
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, login.actor, c.clinicId, ['CLINIC_READ']),
      ),
    ).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    await sessions.changeRequiredPassword(
      login.actor.uid,
      login.actor.sessionId,
      privatePassword,
    );
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, login.actor, c.clinicId, ['APPOINTMENT_READ']),
      ),
    ).resolves.toMatchObject({ role: 'RECEPTIONIST' });
    const audits = await db.collection(`clinics/${c.clinicId}/auditLogs`).get();
    expect(JSON.stringify(audits.docs.map((d) => d.data()))).not.toContain(
      temporary,
    );
  });
  it('uses atomic seat checks and preserves revocation/reactivation without duplicate accounts', async () => {
    const c = await clinic(1);
    const a = input(),
      b = input();
    const results = await Promise.allSettled([
      team.create(c.actor, c.clinicId, a),
      team.create(c.actor, c.clinicId, b),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results)
      if (r.status === 'rejected')
        expect(r.reason).toMatchObject({
          code: 'PLAN_RECEPTIONIST_LIMIT_REACHED',
        });
    const success = results.find((r) => r.status === 'fulfilled');
    if (success?.status !== 'fulfilled') throw new Error('Missing staff');
    const member = success.value;
    const login = await signed(z.string().parse(member.email), temporary);
    await sessions.changeRequiredPassword(
      login.actor.uid,
      login.actor.sessionId,
      privatePassword,
    );
    await team.update(c.actor, c.clinicId, member.id, { status: 'DISABLED' });
    await expect(
      access.authenticate(`Bearer ${login.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    const next = await team.create(c.actor, c.clinicId, input());
    await expect(
      team.update(c.actor, c.clinicId, member.id, { status: 'ACTIVE' }),
    ).rejects.toMatchObject({ code: 'PLAN_RECEPTIONIST_LIMIT_REACHED' });
    await team.update(c.actor, c.clinicId, next.id, { status: 'DISABLED' });
    expect(
      (await team.update(c.actor, c.clinicId, member.id, { status: 'ACTIVE' }))
        .id,
    ).toBe(member.id);
  });
  it('shared email reuse cannot overwrite credentials and one clinic cannot reset a shared user', async () => {
    const a = await clinic(),
      b = await clinic();
    const data = input();
    const first = await team.create(a.actor, a.clinicId, data);
    const login = await signed(data.email, temporary);
    await sessions.changeRequiredPassword(
      login.actor.uid,
      login.actor.sessionId,
      privatePassword,
    );
    const shared = await team.create(b.actor, b.clinicId, {
      ...data,
      name: 'Must not overwrite',
      initialPassword: 'Must-not-replace-password-123',
    });
    expect(shared).toMatchObject({
      userId: first.userId,
      name: data.name,
      initialPasswordApplied: false,
      mustChangePassword: false,
    });
    await expect(signed(data.email, privatePassword)).resolves.toBeDefined();
    await expect(
      team.resetPassword(b.actor, b.clinicId, shared.id, {
        temporaryPassword: temporary,
      }),
    ).rejects.toMatchObject({ code: 'STAFF_PASSWORD_RESET_NOT_ALLOWED' });
    await expect(
      team.update(a.actor, a.clinicId, shared.id, { status: 'DISABLED' }),
    ).rejects.toMatchObject({ code: 'TEAM_MEMBER_NOT_FOUND' });
    await team.update(a.actor, a.clinicId, first.id, { status: 'DISABLED' });
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, login.actor, b.clinicId, ['CLINIC_READ']),
      ),
    ).resolves.toBeDefined();
    const platform = await team.create(b.actor, b.clinicId, {
      ...input(),
      email: `${rootUid}@example.invalid`,
    });
    await expect(
      team.resetPassword(b.actor, b.clinicId, platform.id, {
        temporaryPassword: temporary,
      }),
    ).rejects.toMatchObject({ code: 'STAFF_PASSWORD_RESET_NOT_ALLOWED' });
  });
  it('reset invalidates every old device, enforces the change step and protects owner memberships', async () => {
    const c = await clinic();
    const data = input();
    const member = await team.create(c.actor, c.clinicId, data);
    const first = await signed(data.email, temporary);
    await sessions.changeRequiredPassword(
      first.actor.uid,
      first.actor.sessionId,
      privatePassword,
    );
    const second = await signed(data.email, privatePassword);
    const replacement = 'New-temporary-password-98765';
    await team.resetPassword(c.actor, c.clinicId, member.id, {
      temporaryPassword: replacement,
    });
    await expect(sessions.refresh(first.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      access.authenticate(`Bearer ${second.public.accessToken}`),
    ).rejects.toMatchObject({ status: 401 });
    const changed = await signed(data.email, replacement);
    expect(changed.public.user.mustChangePassword).toBe(true);
    const owner = (await team.list(c.actor, c.clinicId)).find(
      (m) => m.role === 'OWNER',
    );
    if (!owner) throw new Error('Missing owner');
    await expect(
      team.resetPassword(c.actor, c.clinicId, owner.id, {
        temporaryPassword: temporary,
      }),
    ).rejects.toMatchObject({ code: 'TEAM_OWNER_PROTECTED' });
    await team.update(c.actor, c.clinicId, member.id, { status: 'DISABLED' });
    await expect(
      team.resetPassword(c.actor, c.clinicId, member.id, {
        temporaryPassword: temporary,
      }),
    ).resolves.toBeDefined();
  });
  it('only owner permission management can alter grants, and plan limits do not become extra permissions', async () => {
    const c = await clinic();
    const data = input();
    const member = await team.create(c.actor, c.clinicId, data);
    const login = await signed(data.email, temporary);
    await sessions.changeRequiredPassword(
      login.actor.uid,
      login.actor.sessionId,
      privatePassword,
    );
    await expect(
      team.replacePermissions(login.actor, c.clinicId, member.id, {
        permissions: ['CLINIC_READ'],
      }),
    ).rejects.toMatchObject({ status: 403 });
    const grants = await team.replacePermissions(
      c.actor,
      c.clinicId,
      member.id,
      { permissions: ['CLINIC_READ', 'TEAM_MANAGE'] },
    );
    expect(grants.effectivePermissions).toEqual(
      expect.arrayContaining(['TEAM_MANAGE']),
    );
    await expect(team.list(login.actor, c.clinicId)).resolves.toBeDefined();
    await expect(
      team.permissions(login.actor, c.clinicId, member.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      team.replacePermissions(c.actor, c.clinicId, member.id, {
        permissions: ['STAFF_PERMISSIONS_MANAGE'],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await team.replacePermissions(c.actor, c.clinicId, member.id, {
      permissions: ['CLINIC_READ'],
    });
    await expect(team.list(login.actor, c.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    await subscriptions.update(admin, c.clinicId, { status: 'SUSPENDED' });
    await expect(team.list(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'CLINIC_SUBSCRIPTION_INACTIVE',
    });
  });
  it('doctor login binds one active local profile atomically and retains history when access is disabled', async () => {
    const c = await clinic();
    const id = await doctor(c.clinicId);
    const base = { role: 'DOCTOR', doctorId: id, initialPassword: temporary };
    const results = await Promise.allSettled([
      team.create(c.actor, c.clinicId, {
        ...base,
        loginId: `doctor.${randomUUID()}@clinic`,
      }),
      team.create(c.actor, c.clinicId, {
        ...base,
        loginId: `doctor.${randomUUID()}@clinic`,
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const success = results.find((r) => r.status === 'fulfilled');
    if (success?.status !== 'fulfilled') throw new Error('Missing Doctor');
    const member = success.value;
    const login = await signed(z.string().parse(member.loginId), temporary);
    await sessions.changeRequiredPassword(
      login.actor.uid,
      login.actor.sessionId,
      privatePassword,
    );
    expect(
      (
        await conditionalTransaction(db, (tx) =>
          access.doctor(tx, login.actor, c.clinicId, ['doctor_availability']),
        )
      ).doctorId,
    ).toBe(id);
    await expect(
      team.update(c.actor, c.clinicId, member.id, { role: 'RECEPTIONIST' }),
    ).rejects.toMatchObject({ code: 'DOCTOR_ROLE_CHANGE_NOT_ALLOWED' });
    await team.update(c.actor, c.clinicId, member.id, { status: 'DISABLED' });
    expect(
      (await db.doc(`clinics/${c.clinicId}/doctors/${id}`).get()).data(),
    ).toMatchObject({ userId: member.userId, isActive: true });
    await team.update(c.actor, c.clinicId, member.id, { status: 'ACTIVE' });
    await db
      .doc(`clinics/${c.clinicId}/doctors/${id}`)
      .update({ isActive: false });
    await expect(
      conditionalTransaction(db, (tx) =>
        access.doctor(tx, login.actor, c.clinicId),
      ),
    ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
  });
  it('foreign/inactive Doctor profiles and duplicate login IDs cannot create a second identity', async () => {
    const a = await clinic(),
      b = await clinic();
    const foreign = await doctor(b.clinicId);
    const inactive = await doctor(a.clinicId, false);
    const base = {
      role: 'DOCTOR',
      loginId: `doctor.${randomUUID()}@clinic`,
      initialPassword: temporary,
    };
    await expect(
      team.create(a.actor, a.clinicId, { ...base, doctorId: foreign }),
    ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_NOT_FOUND' });
    await expect(
      team.create(a.actor, a.clinicId, { ...base, doctorId: inactive }),
    ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_INACTIVE' });
    const one = await doctor(a.clinicId),
      two = await doctor(a.clinicId);
    await team.create(a.actor, a.clinicId, { ...base, doctorId: one });
    await expect(
      team.create(a.actor, a.clinicId, { ...base, doctorId: two }),
    ).rejects.toMatchObject({ code: 'STAFF_LOGIN_ID_CONFLICT' });
    await expect(
      team.create(a.actor, a.clinicId, { ...input(), role: 'ADMIN' }),
    ).rejects.toMatchObject({ code: 'CLINIC_ADMIN_ROLE_RETIRED' });
  });
  it('provider outage leaves recoverable saved staff, with bounded retries and no leaked provider errors', async () => {
    const c = await clinic();
    const data = input();
    const failedIdentities = new StaffIdentityService(db, {
      ensure: () => Promise.reject(new Error('private-provider-secret')),
    });
    const broken = new FirebaseTeamService(
      db,
      access,
      entitlements,
      failedIdentities,
    );
    await expect(
      broken.create(c.actor, c.clinicId, data),
    ).rejects.toMatchObject({
      code: 'AUTH_PROVIDER_UNAVAILABLE',
      details: { retryable: true },
    });
    const saved = (await team.list(c.actor, c.clinicId)).find(
      (m) => m.email === data.email,
    );
    if (!saved) throw new Error('Missing saved staff');
    const ref = db.doc(`staffIdentityJobs/${saved.userId}`);
    for (let i = 0; i < 4; i++) {
      await ref.update({
        nextAttemptAt: new Date(Date.now() - 1).toISOString(),
      });
      await failedIdentities.run(saved.userId);
    }
    expect((await ref.get()).data()).toMatchObject({
      status: 'FAILED',
      attempts: 5,
    });
    expect(JSON.stringify((await ref.get()).data())).not.toContain(
      'private-provider-secret',
    );
    await team.resetPassword(c.actor, c.clinicId, saved.id, {
      temporaryPassword: temporary,
    });
    expect((await auth.getUser(saved.userId)).uid).toBe(saved.userId);
    expect(
      (await team.list(c.actor, c.clinicId)).filter(
        (m) => m.email === data.email,
      ),
    ).toHaveLength(1);
  });
  it('a revoked manager cannot commit staff creation after the transactional permission check', async () => {
    const c = await clinic();
    const data = input();
    let reached: () => void = () => undefined,
      release: () => void = () => undefined;
    const observed = new Promise<void>((r) => {
        reached = r;
      }),
      resume = new Promise<void>((r) => {
        release = r;
      });
    let calls = 0;
    const original = access.clinic.bind(access);
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementation(async (tx, current, id, required) => {
        const value = await original(tx, current, id, required);
        if (++calls === 2) {
          reached();
          await resume;
        }
        return value;
      });
    const action = team.create(c.actor, c.clinicId, data);
    try {
      await observed;
      await db
        .doc(`clinics/${c.clinicId}/members/${c.ownerUserId}`)
        .update({ status: 'DISABLED' });
      release();
      await expect(action).rejects.toMatchObject({ status: 403 });
      expect(
        (
          await db
            .doc(`identityLookup/${identityKey('email', data.email)}`)
            .get()
        ).exists,
      ).toBe(false);
    } finally {
      release();
      spy.mockRestore();
      await db
        .doc(`clinics/${c.clinicId}/members/${c.ownerUserId}`)
        .update({ status: 'ACTIVE' });
    }
  });
  it('expired identity leases recover once across independent workers and through the sweep', async () => {
    const c = await clinic();
    const data = input();
    const brokenIdentity = new StaffIdentityService(db, {
      ensure: () => Promise.reject(new Error('Synthetic outage')),
    });
    await expect(
      new FirebaseTeamService(db, access, entitlements, brokenIdentity).create(
        c.actor,
        c.clinicId,
        data,
      ),
    ).rejects.toMatchObject({ status: 503 });
    const saved = (await team.list(c.actor, c.clinicId)).find(
      (m) => m.email === data.email,
    );
    if (!saved) throw new Error('Missing staff');
    const ref = db.doc(`staffIdentityJobs/${saved.userId}`);
    await ref.update({
      status: 'RUNNING',
      leaseId: randomUUID(),
      leaseUntil: new Date(Date.now() - 1).toISOString(),
      nextAttemptAt: new Date(Date.now() - 1).toISOString(),
    });
    let calls = 0;
    const real = new FirebaseUidIdentityProvider(auth);
    const counted = {
      ensure: async (uid: string) => {
        calls++;
        await real.ensure(uid);
      },
    };
    await Promise.all([
      new StaffIdentityService(db, counted).run(saved.userId),
      new StaffIdentityService(db, counted).run(saved.userId),
    ]);
    expect(calls).toBe(1);
    expect((await ref.get()).data()?.status).toBe('READY');
    await ref.update({
      status: 'PENDING',
      nextAttemptAt: new Date(Date.now() - 1).toISOString(),
    });
    await identities.drain();
    expect((await ref.get()).data()?.status).toBe('READY');
  });
  it('HTTP team contracts enforce strict bodies, one-time password setup, permissions and deactivation', async () => {
    const c = await clinic();
    const app = createFirebaseApplication({
      access,
      sessions,
      team,
      rateLimiter: new AuthRateLimiter(
        db,
        () => Date.now() + randomBytes(3).readUIntBE(0, 3) * 60000,
      ),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const data = input();
    const create = await request(app)
      .post('/api/v1/team')
      .set('Authorization', `Bearer ${c.token}`)
      .set('X-Clinic-Id', c.clinicId)
      .send(data);
    expect(create.status).toBe(201);
    const member = teamMemberSchema.parse(create.body);
    expect(
      (
        await request(app)
          .get('/api/v1/team')
          .set('Authorization', `Bearer ${c.token}`)
      ).status,
    ).toBe(400);
    const initial = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: data.email, password: temporary });
    const staffToken = authResponseSchema.parse(initial.body).accessToken;
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${staffToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/change-password')
          .set('Authorization', `Bearer ${staffToken}`)
          .send({ password: privatePassword })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/team/${member.id}/permissions`)
          .set('Authorization', `Bearer ${c.token}`)
          .set('X-Clinic-Id', c.clinicId)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .put(`/api/v1/team/${member.id}/permissions`)
          .set('Authorization', `Bearer ${c.token}`)
          .set('X-Clinic-Id', c.clinicId)
          .send({ permissions: ['CLINIC_READ'] })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/team')
          .set('Authorization', `Bearer ${c.token}`)
          .set('X-Clinic-Id', c.clinicId)
          .send({ ...input(), clinicId: c.clinicId })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .delete(`/api/v1/team/${member.id}`)
          .set('Authorization', `Bearer ${c.token}`)
          .set('X-Clinic-Id', c.clinicId)
      ).status,
    ).toBe(200);
  });
});
