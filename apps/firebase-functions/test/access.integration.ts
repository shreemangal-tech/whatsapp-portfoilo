import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createFirebaseApplication } from '../src/app.js';
import {
  FirebaseAccessService,
  type FirebaseActor,
} from '../src/identity/access.service.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `native-access-${randomUUID()}`,
);
const db = getFirestore(firebase);
const auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const sessions = new AuthSessionService(
  db,
  new FirebaseAuthTokenProvider(auth, 'demo-key', '127.0.0.1:9299'),
);
const app = createFirebaseApplication({
  access,
  sessions,
  rateLimiter: new AuthRateLimiter(db),
  allowedOrigins: ['http://localhost:3000'],
  secureCookies: false,
  readiness: async () => {
    await db.doc('_health/readiness').get();
  },
});
const uid = randomUUID();
const clinicId = randomUUID();
const sibling = randomUUID();
const membershipId = randomUUID();
const sessionId = randomUUID();
let token: string;
let actor: FirebaseActor;

beforeAll(async () => {
  const email = `${uid}@example.invalid`;
  await auth.createUser({
    uid,
    email,
    password: 'Synthetic-access-password-123',
  });
  token = await new FirebaseAuthTokenProvider(
    auth,
    'demo-key',
    '127.0.0.1:9299',
  ).issue(uid, sessionId);
  await db.doc(`users/${uid}`).set({
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: null,
    emailVerifiedAt: new Date().toISOString(),
    membershipClinics: [clinicId],
    profile: {
      id: uid,
      email,
      loginId: null,
      name: 'Synthetic test user',
      mustChangePassword: false,
      platformRole: null,
    },
  });
  for (const id of [clinicId, sibling])
    await db.doc(`clinics/${id}`).set({
      status: 'ACTIVE',
      deletedAt: null,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      entitlementMode: 'LEGACY_FULL_ACCESS',
    });
  await db.doc(`clinics/${clinicId}/members/${uid}`).set({
    id: membershipId,
    userId: uid,
    role: 'OWNER',
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  await db.doc(`authSessions/${sessionId}`).set({
    uid,
    userId: uid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    revokedAt: null,
  });
  actor = await access.authenticate(`Bearer ${token}`);
});
afterAll(async () => {
  await auth.deleteUser(uid);
  await db.doc(`authSessions/${sessionId}`).delete();
  // Only randomly named synthetic fixture documents created by this suite.
  await db.doc(`clinics/${clinicId}/members/${uid}`).delete();
  await db.doc(`clinics/${clinicId}`).delete();
  await db.doc(`clinics/${sibling}`).delete();
  await db.doc(`users/${uid}`).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('Firebase-native server identity and tenancy', () => {
  it('returns the retained user contract without secret fields; forged tokens denied', async () => {
    const response = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(actor.user);
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', 'Bearer forged.token')
      ).status,
    ).toBe(401);
    expect((await request(app).get('/health/ready')).status).toBe(200);
  });
  it('clinic headers never grant membership and privilege claims never grant platform ownership', async () => {
    const allowed = await db.runTransaction((tx) =>
      access.clinic(tx, actor, clinicId, ['TEAM_MANAGE']),
    );
    expect(allowed.membershipId).toBe(membershipId);
    await expect(
      db.runTransaction((tx) =>
        access.clinic(tx, actor, sibling, ['CLINIC_READ']),
      ),
    ).rejects.toThrow();
    await auth.setCustomUserClaims(uid, { platformRole: 'PLATFORM_OWNER' });
    await expect(access.requirePlatformOwner(actor)).rejects.toThrow();
  });
  it('current role, permission, user and clinic changes invalidate stale authorization', async () => {
    const member = db.doc(`clinics/${clinicId}/members/${uid}`);
    await member.update({ role: 'RECEPTIONIST' });
    await expect(
      db.runTransaction((tx) =>
        access.clinic(tx, actor, clinicId, ['TEAM_MANAGE']),
      ),
    ).rejects.toThrow();
    await expect(
      db.runTransaction((tx) =>
        access.clinic(tx, actor, clinicId, ['APPOINTMENT_WRITE']),
      ),
    ).resolves.toMatchObject({ role: 'RECEPTIONIST' });
    await member.update({
      overrides: [{ permissionKey: 'APPOINTMENT_WRITE', allowed: false }],
    });
    await expect(
      db.runTransaction((tx) =>
        access.clinic(tx, actor, clinicId, ['APPOINTMENT_WRITE']),
      ),
    ).rejects.toThrow();
    await member.update({ role: 'OWNER', overrides: [] });
    await db.doc(`clinics/${clinicId}`).update({ status: 'SUSPENDED' });
    await expect(
      db.runTransaction((tx) =>
        access.clinic(tx, actor, clinicId, ['CLINIC_READ']),
      ),
    ).rejects.toThrow();
    await db.doc(`clinics/${clinicId}`).update({ status: 'ACTIVE' });
    await db.doc(`users/${uid}`).update({ validAfterSeconds: actor.issuedAt });
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${token}`)
      ).status,
    ).toBe(401);
  });
});
