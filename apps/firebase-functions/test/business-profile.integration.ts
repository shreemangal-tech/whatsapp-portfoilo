import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

import { businessProfileSchema } from '@clinic/contracts';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { FirebaseBusinessProfileService } from '../src/business/business-profile.service.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');

const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `business-profile-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const service = new FirebaseBusinessProfileService(db, access);
const issuer = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const clinicIds: string[] = [];
const userIds: string[] = [];
const sessionIds: string[] = [];
const now = () => new Date().toISOString();
const future = () => new Date(Date.now() + 3600000).toISOString();

async function fixture(role = 'OWNER') {
  const clinicId = randomUUID();
  const uid = randomUUID();
  const sid = randomUUID();
  clinicIds.push(clinicId);
  userIds.push(uid);
  sessionIds.push(sid);
  await auth.createUser({ uid });
  await db.doc(`users/${uid}`).create({
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: null,
    emailVerifiedAt: now(),
    membershipClinics: [clinicId],
    profile: {
      id: uid,
      email: `${uid}@example.invalid`,
      loginId: null,
      name: 'Test owner',
      mustChangePassword: false,
      platformRole: null,
    },
  });
  await db.doc(`authSessions/${sid}`).create({
    uid,
    userId: uid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: now(),
    lastUsedAt: now(),
    expiresAt: future(),
    revokedAt: null,
  });
  await db.doc(`clinics/${clinicId}`).create({
    id: clinicId,
    name: 'Test business',
    slug: `test-${clinicId}`,
    status: 'ACTIVE',
    deletedAt: null,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    entitlementMode: 'LEGACY_FULL_ACCESS',
    phone: null,
    email: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
    latitude: null,
    longitude: null,
    defaultBookingHorizonDays: 60,
    defaultLeadTimeMinutes: 60,
    reminder24HourEnabled: true,
    reminder2HourEnabled: false,
    createdAt: now(),
    updatedAt: now(),
  });
  await db.doc(`clinics/${clinicId}/members/${uid}`).create({
    id: randomUUID(),
    userId: uid,
    role,
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  const token = await issuer.issue(uid, sid);
  return {
    clinicId,
    uid,
    token,
    actor: await access.authenticate(`Bearer ${token}`),
  };
}

afterAll(async () => {
  vi.restoreAllMocks();
  for (const id of clinicIds) await db.recursiveDelete(db.doc(`clinics/${id}`));
  for (const id of userIds) {
    await auth.deleteUser(id);
    await db.doc(`users/${id}`).delete();
  }
  for (const id of sessionIds) await db.doc(`authSessions/${id}`).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('single-owner business profile', () => {
  it('defaults from authenticated owner and preserves unrelated tenant fields', async () => {
    const owner = await fixture();
    const initial = await service.get(owner.actor, owner.clinicId);
    expect(initial).toMatchObject({
      id: owner.clinicId,
      ownerName: 'Test owner',
      name: 'Test business',
      category: 'OTHER',
      description: '',
    });
    const updated = await service.update(owner.actor, owner.clinicId, {
      ownerName: 'A. Owner',
      category: 'EXECUTIVE',
      description: 'Private business meetings.',
      website: 'https://example.org',
    });
    expect(businessProfileSchema.parse(updated)).toMatchObject({
      ownerName: 'A. Owner',
      category: 'EXECUTIVE',
    });
    expect(await service.get(owner.actor, owner.clinicId)).toEqual(updated);
    const clinic = (await db.doc(`clinics/${owner.clinicId}`).get()).data();
    expect(clinic?.name).toBe('Test business');
    expect(clinic?.entitlementMode).toBe('LEGACY_FULL_ACCESS');
    const audit = await db
      .collection(`clinics/${owner.clinicId}/auditLogs`)
      .get();
    expect(audit.docs).toHaveLength(1);
    expect(audit.docs[0]?.data()).toMatchObject({
      action: 'BUSINESS_PROFILE_UPDATED',
      actorUserId: owner.uid,
    });
  });

  it('rejects invalid fields and never changes persisted profile', async () => {
    const owner = await fixture();
    for (const input of [
      {},
      { id: randomUUID() },
      { website: 'http://example.org' },
      { email: 'invalid' },
      { description: 'x'.repeat(1501) },
    ]) {
      await expect(
        service.update(owner.actor, owner.clinicId, input),
      ).rejects.toMatchObject({
        code: 'INVALID_BUSINESS_PROFILE',
      });
    }
    expect(
      (await db.doc(`clinics/${owner.clinicId}/settings/business`).get())
        .exists,
    ).toBe(false);
  });

  it('enforces tenant isolation, owner-only writes and revoked membership', async () => {
    const owner = await fixture();
    const foreign = await fixture();
    const staff = await fixture('RECEPTIONIST');
    await expect(
      service.get(owner.actor, foreign.clinicId),
    ).rejects.toMatchObject({
      code: 'TENANT_MISMATCH',
    });
    await expect(
      service.update(staff.actor, staff.clinicId, {
        name: 'Forbidden',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await db.doc(`clinics/${owner.clinicId}/members/${owner.uid}`).update({
      status: 'DISABLED',
    });
    await expect(
      service.update(owner.actor, owner.clinicId, {
        name: 'Must not persist',
      }),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
  });

  it('exposes only authenticated scoped HTTP routes', async () => {
    const owner = await fixture();
    const foreign = await fixture();
    const app = createFirebaseApplication({
      access,
      businessProfile: service,
      sessions: new AuthSessionService(db, issuer),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: async () => {
        await db.doc('_health/readiness').get();
      },
    });
    expect((await request(app).get('/api/v1/business/current')).status).toBe(
      401,
    );
    expect(
      (
        await request(app)
          .get('/api/v1/business/current')
          .set('Authorization', `Bearer ${owner.token}`)
          .set('X-Clinic-Id', foreign.clinicId)
      ).status,
    ).toBe(403);
    const result = await request(app)
      .patch('/api/v1/business/current')
      .set('Authorization', `Bearer ${owner.token}`)
      .set('X-Clinic-Id', owner.clinicId)
      .send({ name: 'Updated private business' });
    expect(result.status).toBe(200);
    expect(businessProfileSchema.parse(result.body).name).toBe(
      'Updated private business',
    );
  });
});
