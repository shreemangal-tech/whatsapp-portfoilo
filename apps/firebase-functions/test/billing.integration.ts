import { randomBytes, randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { SecretBox } from '@clinic/security';
import { planFeatureKeyValues, clinicContextSchema } from '@clinic/contracts';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import {
  FirebaseAccessService,
  type FirebaseActor,
} from '../src/identity/access.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { OwnerCredentialsService } from '../src/identity/owner-credentials.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { PlatformClinicsService } from '../src/platform/platform-clinics.service.js';
import { ClinicOnboardingService } from '../src/platform/clinic-onboarding.service.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebasePlanService } from '../src/billing/plan.service.js';
import { FirebaseSubscriptionService } from '../src/billing/subscription.service.js';
import { EntitlementReconciliationService } from '../src/billing/entitlement-reconciliation.service.js';
import { FirebaseTenancyService } from '../src/identity/tenancy.service.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `billing-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const entitlements = new FirebaseEntitlementService(db);
const plans = new FirebasePlanService(db, access);
const subscriptions = new FirebaseSubscriptionService(db, access);
const tenancy = new FirebaseTenancyService(db, access, entitlements);
const reconciliation = new EntitlementReconciliationService(db, entitlements);
const box = new SecretBox(randomBytes(32).toString('hex'));
const credentials = new OwnerCredentialsService(db, box);
const clinics = new PlatformClinicsService(
  db,
  access,
  new ClinicOnboardingService(db, auth, credentials),
);
const provider = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const sessions = new AuthSessionService(db, provider);
const uid = randomUUID();
const sid = randomUUID();
let actor: FirebaseActor;
let adminToken = '';
const clinicIds: string[] = [];
const planIds: string[] = [];
const now = Date.now();
const period = () => ({
  startsAt: new Date(now - 60_000).toISOString(),
  endsAt: new Date(now + 86_400_000).toISOString(),
});
beforeAll(async () => {
  await auth.createUser({ uid });
  await db.doc(`users/${uid}`).create({
    profile: {
      id: uid,
      email: `${uid}@example.invalid`,
      loginId: null,
      name: 'Synthetic billing administrator',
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
  await db.doc(`authSessions/${sid}`).create({
    uid,
    userId: uid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    revokedAt: null,
  });
  adminToken = await provider.issue(uid, sid);
  actor = await access.authenticate(`Bearer ${adminToken}`);
});
async function clinic() {
  const data = {
    clinic: {
      name: `Clinic ${randomUUID()}`,
      slug: `clinic-${randomUUID()}`,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    },
    owner: {
      name: 'Synthetic owner',
      email: `${randomUUID()}@example.invalid`,
    },
  };
  const created = await clinics.provision(actor, data);
  clinicIds.push(created.clinicId);
  const digest = z
    .string()
    .parse(
      (await db.doc(`ownerCredentialGates/${created.ownerUserId}`).get()).data()
        ?.activation,
    );
  const ciphertext = z
    .string()
    .parse((await db.doc(`credentialMail/${digest}`).get()).data()?.ciphertext);
  const token = z
    .object({ token: z.string() })
    .parse(JSON.parse(box.open(ciphertext, digest)) as unknown).token;
  await credentials.confirm(
    'activation',
    token,
    'Synthetic-billing-password-12345',
  );
  const login = await sessions.login({
    identifier: data.owner.email,
    password: 'Synthetic-billing-password-12345',
  });
  return {
    ...created,
    actor: await access.authenticate(`Bearer ${login.public.accessToken}`),
    token: login.public.accessToken,
  };
}
async function plan(features = [...planFeatureKeyValues], limit = 1) {
  const result = await plans.create(actor, {
    name: `Plan ${randomUUID()}`,
    code: `PLAN_${randomUUID().replaceAll('-', '_')}`,
    priceMinor: 100,
    currency: 'INR',
    doctorLimit: limit,
    receptionistLimit: limit,
    features,
  });
  planIds.push(result.id);
  return result;
}
afterAll(async () => {
  for (const id of clinicIds) {
    const record = (await db.doc(`clinics/${id}`).get()).data();
    for (const owner of z.array(z.string()).parse(record?.ownerUids)) {
      for (const collection of [
        'identityLookup',
        'authSessions',
        'credentialMail',
        'ownerCredentialTokens',
      ])
        for (const doc of (
          await db.collection(collection).where('uid', '==', owner).get()
        ).docs)
          await doc.ref.delete();
      await db.doc(`ownerCredentialGates/${owner}`).delete();
      await db.doc(`users/${owner}`).delete();
      await auth.deleteUser(owner);
    }
    const sub = (await db.doc(`clinicSubscriptions/${id}`).get()).data();
    if (typeof sub?.id === 'string')
      for (const doc of (
        await db
          .collection('platformAuditLogs')
          .where('entityId', '==', sub.id)
          .get()
      ).docs)
        await doc.ref.delete();
    await db.doc(`clinicSubscriptions/${id}`).delete();
    await db.doc(`entitlementReconciliations/${id}`).delete();
    await db.doc(`clinicOnboarding/${id}`).delete();
    if (typeof record?.slug === 'string')
      await db.doc(`clinicSlugs/${record.slug}`).delete();
    await db.recursiveDelete(db.doc(`clinics/${id}`));
  }
  for (const id of planIds) {
    const record = (await db.doc(`plans/${id}`).get()).data();
    if (typeof record?.code === 'string')
      await db.doc(`planCodes/${record.code}`).delete();
    for (const doc of (
      await db.collection('platformAuditLogs').where('entityId', '==', id).get()
    ).docs)
      await doc.ref.delete();
    await db.doc(`plans/${id}`).delete();
  }
  await db.doc(`authSessions/${sid}`).delete();
  await db.doc(`users/${uid}`).delete();
  await auth.deleteUser(uid);
  await db.terminate();
  await deleteApp(firebase);
});

describe('Native billing policy, tenancy and transactional commercial boundaries', () => {
  it('new clinics remain unassigned, headers cannot create membership, and Platform Owners retain scoped selection', async () => {
    const c = await clinic();
    const other = await clinic();
    const context = await tenancy.context(c.actor, c.clinicId);
    expect(context.entitlement).toMatchObject({
      source: 'UNASSIGNED',
      features: [],
    });
    expect(
      (await tenancy.memberships(c.actor)).map((m) => m.clinic.id),
    ).toEqual([c.clinicId]);
    await expect(
      tenancy.context(c.actor, other.clinicId),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(tenancy.context(c.actor, undefined)).rejects.toMatchObject({
      code: 'CLINIC_CONTEXT_REQUIRED',
    });
    expect((await tenancy.context(actor, other.clinicId)).role).toBe('OWNER');
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, c.actor, c.clinicId, ['APPOINTMENT_READ']),
      ),
    ).rejects.toMatchObject({
      code: 'CLINIC_SUBSCRIPTION_INACTIVE',
      details: { status: 'UNASSIGNED' },
    });
    await expect(plans.list(c.actor)).rejects.toMatchObject({ status: 403 });
  });
  it('validates feature dependencies, normalizes codes and prevents concurrent duplicate plan codes', async () => {
    await expect(
      plans.create(actor, {
        name: 'Invalid dependency plan',
        code: 'INVALID_TEST',
        priceMinor: 0,
        currency: 'INR',
        doctorLimit: 1,
        receptionistLimit: 1,
        features: ['appointments'],
      }),
    ).rejects.toMatchObject({ code: 'PLAN_FEATURE_DEPENDENCIES_MISSING' });
    const initial = await plan();
    expect(initial.code).toBe(initial.code.toUpperCase());
    const duplicate = await Promise.allSettled([
      plans.update(actor, initial.id, { name: 'Changed' }),
      plans.create(actor, { ...initial, code: initial.code.toLowerCase() }),
    ]);
    // A create body may not smuggle server fields even when its code is valid.
    expect(duplicate[0].status).toBe('fulfilled');
    expect(duplicate[1].status).toBe('rejected');
    const candidate = {
      name: 'Concurrent plan',
      code: `RACE_${randomUUID().replaceAll('-', '_')}`,
      priceMinor: 0,
      currency: 'INR',
      doctorLimit: 1,
      receptionistLimit: 1,
      features: [],
    };
    const race = await Promise.allSettled([
      plans.create(actor, candidate),
      plans.create(actor, candidate),
    ]);
    for (const result of race)
      if (result.status === 'fulfilled') planIds.push(result.value.id);
    expect(race.filter((result) => result.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(race.filter((result) => result.status === 'rejected')).toHaveLength(
      1,
    );
    await expect(
      plans.create(actor, {
        name: 'Collision',
        code: initial.code.toLowerCase(),
        priceMinor: 0,
        currency: 'INR',
        doctorLimit: 1,
        receptionistLimit: 1,
        features: [],
      }),
    ).rejects.toMatchObject({ code: 'PLAN_CODE_CONFLICT' });
  });
  it('assigns a plan exactly once, prevents assigned edits and retains grants when its commercial version is archived', async () => {
    const c = await clinic();
    const p = await plan();
    const results = await Promise.allSettled([
      subscriptions.create(actor, c.clinicId, { planId: p.id, ...period() }),
      subscriptions.create(actor, c.clinicId, { planId: p.id, ...period() }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await db.doc(`plans/${p.id}`).get()).data()?.assignmentCount).toBe(
      1,
    );
    await expect(
      plans.update(actor, p.id, { priceMinor: 999 }),
    ).rejects.toMatchObject({
      code: 'PLAN_IMMUTABLE',
      details: { reason: 'ASSIGNED' },
    });
    await plans.archive(actor, p.id);
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, c.actor, c.clinicId, ['APPOINTMENT_READ']),
      ),
    ).resolves.toMatchObject({ role: 'OWNER' });
    const other = await clinic();
    await expect(
      subscriptions.create(actor, other.clinicId, {
        planId: p.id,
        ...period(),
      }),
    ).rejects.toMatchObject({ code: 'PLAN_NOT_ACTIVE' });
  });
  it('subscription lifecycle and missing feature grants deny operations without silently adding dependencies', async () => {
    const c = await clinic();
    const p = await plan(['patients']);
    await subscriptions.create(actor, c.clinicId, {
      planId: p.id,
      ...period(),
    });
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, c.actor, c.clinicId, ['APPOINTMENT_READ']),
      ),
    ).rejects.toMatchObject({
      code: 'PLAN_FEATURE_NOT_AVAILABLE',
      details: { feature: 'appointments' },
    });
    await subscriptions.update(actor, c.clinicId, { status: 'SUSPENDED' });
    await expect(
      conditionalTransaction(db, (tx) =>
        access.clinic(tx, c.actor, c.clinicId, ['PATIENT_READ']),
      ),
    ).rejects.toMatchObject({ details: { status: 'SUSPENDED' } });
    await subscriptions.update(actor, c.clinicId, {
      status: 'ACTIVE',
      startsAt: new Date(now + 3_600_000).toISOString(),
      endsAt: new Date(now + 7_200_000).toISOString(),
    });
    await expect(
      conditionalTransaction(db, (tx) =>
        entitlements.assertFeatures(tx, c.clinicId, ['patients']),
      ),
    ).rejects.toMatchObject({ details: { status: 'NOT_STARTED' } });
    await subscriptions.update(actor, c.clinicId, {
      startsAt: period().startsAt,
      endsAt: new Date(now - 1).toISOString(),
    });
    await expect(
      conditionalTransaction(db, (tx) =>
        entitlements.assertFeatures(tx, c.clinicId, ['patients']),
      ),
    ).rejects.toMatchObject({ details: { status: 'EXPIRED' } });
  });
  it('aggregate seat limits admit only one concurrent writer and missing gate updates fail closed', async () => {
    const c = await clinic();
    const p = await plan();
    await subscriptions.create(actor, c.clinicId, {
      planId: p.id,
      ...period(),
    });
    await expect(
      conditionalTransaction(db, (tx) =>
        tx.count(
          db.collection(`clinics/${c.clinicId}/members`),
          db.doc(`clinics/${c.clinicId}`),
        ),
      ),
    ).rejects.toThrow('QUERY_GATE_NOT_READ');
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        conditionalTransaction(db, async (tx) => {
          const capacity = await entitlements.capacity(
            tx,
            c.clinicId,
            'receptionist',
          );
          tx.create(db.doc(`clinics/${c.clinicId}/members/${randomUUID()}`), {
            id: randomUUID(),
            userId: randomUUID(),
            role: 'RECEPTIONIST',
            status: 'ACTIVE',
            overrides: [],
            doctorId: null,
          });
          tx.update(capacity.clinicRef, { _seatFence: randomUUID() });
        }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results)
      if (r.status === 'rejected')
        expect(r.reason).toMatchObject({
          code: 'PLAN_RECEPTIONIST_LIMIT_REACHED',
        });
    await expect(
      conditionalTransaction(db, async (tx) => {
        await entitlements.capacity(tx, c.clinicId, 'doctor');
        tx.create(db.doc(`clinics/${c.clinicId}/doctors/${randomUUID()}`), {
          isActive: true,
        });
      }),
    ).rejects.toThrow('QUERY_GATE_NOT_WRITTEN');
    const before = await subscriptions.get(actor, c.clinicId);
    expect(before.activeReceptionistCount).toBe(1);
    await expect(
      subscriptions.update(actor, c.clinicId, { receptionistLimitOverride: 0 }),
    ).rejects.toMatchObject({
      code: 'SUBSCRIPTION_STAFF_LIMIT_BELOW_ACTIVE_COUNT',
    });
  });
  it('counts large real collections without the transaction read limit and preserves explicit plan reassignment', async () => {
    const c = await clinic();
    const p = await plan([...planFeatureKeyValues], 1000);
    const batch = db.batch();
    for (let i = 0; i < 460; i++)
      batch.create(db.doc(`clinics/${c.clinicId}/doctors/${randomUUID()}`), {
        isActive: true,
      });
    await batch.commit();
    await subscriptions.create(actor, c.clinicId, {
      planId: p.id,
      ...period(),
    });
    expect((await subscriptions.get(actor, c.clinicId)).activeDoctorCount).toBe(
      460,
    );
    const next = await plan([...planFeatureKeyValues], 1000);
    await subscriptions.update(actor, c.clinicId, { planId: next.id });
    expect((await db.doc(`plans/${p.id}`).get()).data()?.assignmentCount).toBe(
      0,
    );
    expect(
      (await db.doc(`plans/${next.id}`).get()).data()?.assignmentCount,
    ).toBe(1);
    await expect(
      plans.update(actor, p.id, { name: 'Replaced unassigned version' }),
    ).resolves.toBeDefined();
  });
  it('downgrades reconcile only bot automation and scheduled reminders, retaining manual and committed messages', async () => {
    const c = await clinic();
    const p = await plan();
    await subscriptions.create(actor, c.clinicId, {
      planId: p.id,
      ...period(),
    });
    const root = `clinics/${c.clinicId}`;
    const batch = db.batch();
    for (let i = 0; i < 55; i++)
      batch.create(db.doc(`${root}/messages/${randomUUID()}`), {
        direction: 'OUTBOUND',
        senderType: 'BOT',
        status: 'QUEUED',
        providerMessageId: null,
      });
    const manual = db.doc(`${root}/messages/${randomUUID()}`),
      committed = db.doc(`${root}/messages/${randomUUID()}`),
      confirmation = db.doc(`${root}/messages/${randomUUID()}`),
      reminder = db.doc(`${root}/reminders/${randomUUID()}`);
    batch.create(manual, {
      direction: 'OUTBOUND',
      senderType: 'USER',
      status: 'QUEUED',
      providerMessageId: null,
    });
    batch.create(committed, {
      direction: 'OUTBOUND',
      senderType: 'BOT',
      status: 'SENT',
      providerMessageId: 'synthetic-provider-id',
    });
    batch.create(reminder, { status: 'SCHEDULED' });
    batch.create(confirmation, {
      direction: 'OUTBOUND',
      senderType: 'SYSTEM',
      status: 'QUEUED',
      providerMessageId: null,
    });
    await batch.commit();
    await subscriptions.update(actor, c.clinicId, { status: 'CANCELLED' });
    await Promise.all([
      reconciliation.run(c.clinicId),
      reconciliation.run(c.clinicId),
    ]);
    await reconciliation.run(c.clinicId);
    expect(
      (
        await db
          .collection(`${root}/messages`)
          .where('status', '==', 'FAILED')
          .get()
      ).size,
    ).toBe(55);
    expect((await manual.get()).data()?.status).toBe('QUEUED');
    expect((await committed.get()).data()?.status).toBe('SENT');
    expect((await confirmation.get()).data()?.status).toBe('QUEUED');
    expect((await reminder.get()).data()?.status).toBe('CANCELLED');
    expect(
      (await db.doc(`entitlementReconciliations/${c.clinicId}`).get()).data(),
    ).toMatchObject({ status: 'DONE', processedCount: 56 });
  });
  it('an entitlement changed after authorization fences an in-flight operational mutation', async () => {
    const c = await clinic();
    const p = await plan();
    await subscriptions.create(actor, c.clinicId, {
      planId: p.id,
      ...period(),
    });
    let reached: () => void = () => undefined;
    let release: () => void = () => undefined;
    const observed = new Promise<void>((r) => {
      reached = r;
    });
    const resume = new Promise<void>((r) => {
      release = r;
    });
    let first = true;
    const original = entitlements.get.bind(entitlements);
    const spy = vi
      .spyOn(entitlements, 'get')
      .mockImplementation(async (reader, id) => {
        const value = await original(reader, id);
        if (first) {
          first = false;
          reached();
          await resume;
        }
        return value;
      });
    const output = db.doc(`clinics/${c.clinicId}/patients/${randomUUID()}`);
    const action = conditionalTransaction(db, async (tx) => {
      await entitlements.assertFeatures(tx, c.clinicId, ['patients']);
      tx.create(output, { synthetic: true });
    });
    try {
      await observed;
      await subscriptions.update(actor, c.clinicId, { status: 'SUSPENDED' });
      release();
      await expect(action).rejects.toMatchObject({
        code: 'CLINIC_SUBSCRIPTION_INACTIVE',
      });
      expect((await output.get()).exists).toBe(false);
    } finally {
      release();
      spy.mockRestore();
    }
  });
  it('a concurrent subscription upgrade prevents a stale reconciliation from cancelling work', async () => {
    const c = await clinic();
    const p = await plan();
    await subscriptions.create(actor, c.clinicId, {
      planId: p.id,
      ...period(),
    });
    const message = db.doc(`clinics/${c.clinicId}/messages/${randomUUID()}`);
    await message.create({
      direction: 'OUTBOUND',
      senderType: 'BOT',
      status: 'QUEUED',
      providerMessageId: null,
    });
    await subscriptions.update(actor, c.clinicId, { status: 'SUSPENDED' });
    let reached: () => void = () => undefined;
    let release: () => void = () => undefined;
    let first = true;
    const observed = new Promise<void>((r) => {
      reached = r;
    });
    const resume = new Promise<void>((r) => {
      release = r;
    });
    const original = entitlements.get.bind(entitlements);
    const spy = vi
      .spyOn(entitlements, 'get')
      .mockImplementation(async (reader, id) => {
        const value = await original(reader, id);
        if (first) {
          first = false;
          reached();
          await resume;
        }
        return value;
      });
    const action = reconciliation.run(c.clinicId);
    try {
      await observed;
      await subscriptions.update(actor, c.clinicId, { status: 'ACTIVE' });
      release();
      await action;
      expect((await message.get()).data()?.status).toBe('QUEUED');
    } finally {
      release();
      spy.mockRestore();
    }
  });
  it('HTTP contracts return subscription metadata and strict, authenticated clinic context', async () => {
    const c = await clinic();
    const p = await plan();
    const app = createFirebaseApplication({
      access,
      sessions,
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      readiness: () => Promise.resolve(),
      billing: { access, plans, subscriptions, tenancy },
    });
    const assigned = await request(app)
      .post(`/api/v1/platform/clinics/${c.clinicId}/subscription`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planId: p.id, ...period() });
    expect(assigned.status).toBe(201);
    const context = await request(app)
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${c.token}`)
      .set('X-Clinic-Id', c.clinicId);
    expect(context.status).toBe(200);
    expect(clinicContextSchema.parse(context.body).entitlement.plan?.id).toBe(
      p.id,
    );
    const denied = await request(app)
      .patch(`/api/v1/platform/plans/${p.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ priceMinor: 99 });
    expect(denied.status).toBe(409);
    expect(denied.body as unknown).toMatchObject({
      code: 'PLAN_IMMUTABLE',
      reason: 'ASSIGNED',
    });
    expect(
      (
        await request(app)
          .get('/api/v1/platform/subscriptions')
          .set('Authorization', `Bearer ${c.token}`)
      ).status,
    ).toBe(403);
  });
});
