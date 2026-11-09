import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { clinicProfileSchema } from '@clinic/contracts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebaseClinicSettingsService } from '../src/clinic/clinic-settings.service.js';
import {
  FirebaseReminderPolicyService,
  ReminderPolicyReconciliationService,
  reminderPolicyKey,
} from '../src/clinic/reminder-policy.service.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `settings-${randomUUID()}`,
);
const db = getFirestore(firebase),
  auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const settings = new FirebaseClinicSettingsService(db, access);
const entitlements = new FirebaseEntitlementService(db);
const policy = new FirebaseReminderPolicyService(db, entitlements);
const worker = new ReminderPolicyReconciliationService(db, policy);
const provider = new FirebaseAuthTokenProvider(
  auth,
  'demo-key',
  '127.0.0.1:9299',
);
const clinics: string[] = [],
  uids: string[] = [],
  sids: string[] = [];
const at = () => new Date().toISOString();
const future = (hours: number) =>
  new Date(Date.now() + hours * 3600000).toISOString();
async function fixture(role = 'OWNER') {
  const clinicId = randomUUID(),
    uid = randomUUID(),
    sid = randomUUID();
  clinics.push(clinicId);
  uids.push(uid);
  sids.push(sid);
  await auth.createUser({ uid });
  await db.doc(`users/${uid}`).create({
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: null,
    emailVerifiedAt: at(),
    membershipClinics: [clinicId],
    profile: {
      id: uid,
      email: `${uid}@example.invalid`,
      loginId: null,
      name: 'Synthetic settings user',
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
    createdAt: at(),
    lastUsedAt: at(),
    expiresAt: future(12),
    revokedAt: null,
  });
  await db.doc(`clinics/${clinicId}`).create({
    id: clinicId,
    name: 'Synthetic settings clinic',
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
    createdAt: at(),
    updatedAt: at(),
  });
  await db.doc(`clinics/${clinicId}/members/${uid}`).create({
    id: randomUUID(),
    userId: uid,
    role,
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  const token = await provider.issue(uid, sid);
  return {
    clinicId,
    uid,
    sid,
    token,
    actor: await access.authenticate(`Bearer ${token}`),
  };
}
async function appointment(
  clinicId: string,
  overrides: Record<string, unknown> = {},
) {
  const id = randomUUID();
  const ref = db.doc(`clinics/${clinicId}/appointments/${id}`);
  await conditionalTransaction(db, async (tx) => {
    const clinicRef = db.doc(`clinics/${clinicId}`);
    await tx.get(clinicRef);
    tx.create(ref, {
      id,
      clinicId,
      status: 'CONFIRMED',
      startAt: future(48),
      bookingMode: 'TIME_SLOT',
      tokenQueueSessionId: null,
      ...overrides,
    });
    tx.update(clinicRef, { _appointmentFence: randomUUID() });
  });
  return ref;
}
const sync = (clinicId: string, id: string) =>
  conditionalTransaction(db, (tx) => policy.sync(tx, clinicId, id));
const reminders = async (clinicId: string) =>
  (await db.collection(`clinics/${clinicId}/reminders`).get()).docs;
afterAll(async () => {
  vi.restoreAllMocks();
  for (const id of clinics) {
    await db.recursiveDelete(db.doc(`clinics/${id}`));
    await db.doc(`reminderPolicyJobs/${id}`).delete();
  }
  for (const uid of uids) {
    await auth.deleteUser(uid);
    await db.doc(`users/${uid}`).delete();
  }
  for (const sid of sids) await db.doc(`authSessions/${sid}`).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('native clinic settings and durable reminder policy', () => {
  it('round-trips real profile data, normalizes country and audits changes without overwriting unrelated fields', async () => {
    const c = await fixture();
    await db.doc(`clinics/${c.clinicId}`).update({ name: 'L'.repeat(160) });
    expect((await settings.get(c.actor, c.clinicId)).name).toHaveLength(160);
    expect((await settings.get(c.actor, c.clinicId)).openingHours).toEqual([]);
    const result = await settings.update(c.actor, c.clinicId, {
      name: 'Updated clinic',
      country: 'in',
      phone: '+911234567890',
      latitude: 12.9,
      longitude: 77.6,
      currency: 'USD',
      timezone: 'America/New_York',
      defaultBookingHorizonDays: 90,
      defaultLeadTimeMinutes: 0,
    });
    expect(clinicProfileSchema.parse(result)).toMatchObject({
      country: 'IN',
      currency: 'USD',
      defaultLeadTimeMinutes: 0,
    });
    expect(
      (await db.doc(`clinics/${c.clinicId}`).get()).data()?.entitlementMode,
    ).toBe('LEGACY_FULL_ACCESS');
    const audit = (await db.collection(`clinics/${c.clinicId}/auditLogs`).get())
      .docs;
    expect(audit).toHaveLength(1);
    expect(audit[0]?.data()).toMatchObject({
      actorUserId: c.uid,
      action: 'CLINIC_SETTINGS_UPDATED',
      before: { name: 'L'.repeat(160) },
      after: { country: 'IN' },
    });
    expect(
      (await db.doc(`reminderPolicyJobs/${c.clinicId}`).get()).exists,
    ).toBe(false);
  });

  it('replaces and sorts bounded opening hours; rejects overlap, unknown fields, invalid currency and timezone', async () => {
    const c = await fixture();
    const result = await settings.replaceHours(c.actor, c.clinicId, {
      openingHours: [
        { weekday: 4, startLocalTime: '13:00', endLocalTime: '18:00' },
        { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
      ],
    });
    expect(result.openingHours.map((x) => x.weekday)).toEqual([1, 4]);
    for (const body of [
      {},
      { currency: 'IND' },
      { timezone: 'Mars/Test' },
      { clinicId: c.clinicId },
      { latitude: 91 },
    ])
      await expect(
        settings.update(c.actor, c.clinicId, body),
      ).rejects.toMatchObject({ code: 'INVALID_CLINIC_SETTINGS' });
    await expect(
      settings.replaceHours(c.actor, c.clinicId, {
        openingHours: [
          { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
          { weekday: 1, startLocalTime: '11:00', endLocalTime: '14:00' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CLINIC_SETTINGS' });
    expect((await settings.get(c.actor, c.clinicId)).openingHours).toHaveLength(
      2,
    );
    expect(
      (await settings.replaceHours(c.actor, c.clinicId, { openingHours: [] }))
        .openingHours,
    ).toEqual([]);
  });

  it('enforces tenant membership, RBAC and revocation at the final commit', async () => {
    const c = await fixture(),
      other = await fixture(),
      staff = await fixture('RECEPTIONIST');
    await expect(settings.get(c.actor, other.clinicId)).rejects.toMatchObject({
      code: 'TENANT_MISMATCH',
    });
    await expect(
      settings.update(staff.actor, staff.clinicId, { name: 'Forbidden' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const original = access.clinic.bind(access);
    let revoked = false;
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementation(async (...args) => {
        const scope = await original(...args);
        if (!revoked && args[1].uid === c.uid) {
          revoked = true;
          await db
            .doc(`clinics/${c.clinicId}/members/${c.uid}`)
            .update({ status: 'DISABLED' });
        }
        return scope;
      });
    try {
      await expect(
        settings.update(c.actor, c.clinicId, { name: 'Must not commit' }),
      ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    } finally {
      spy.mockRestore();
    }
    expect((await db.doc(`clinics/${c.clinicId}`).get()).data()?.name).toBe(
      'Synthetic settings clinic',
    );
  });

  it('blocks timezone changes for future holds/confirmations, including a booking inserted during the transaction', async () => {
    const c = await fixture();
    const held = await appointment(c.clinicId, { status: 'HELD' });
    await expect(
      settings.update(c.actor, c.clinicId, { timezone: 'UTC' }),
    ).rejects.toMatchObject({ code: 'CLINIC_TIMEZONE_CHANGE_BLOCKED' });
    await held.update({ status: 'CANCELLED' });
    await appointment(c.clinicId, {
      status: 'CONFIRMED',
      startAt: future(-48),
    });
    expect(
      (await settings.update(c.actor, c.clinicId, { timezone: 'UTC' }))
        .timezone,
    ).toBe('UTC');
    const { ConditionalTransaction } = await import('@clinic/firestore');
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Call the captured method with the real transaction below.
    const original = ConditionalTransaction.prototype.count;
    let inserted = false;
    const spy = vi
      .spyOn(ConditionalTransaction.prototype, 'count')
      .mockImplementation(async function (
        this: ConditionalTransaction,
        ...args
      ) {
        const count = await original.apply(this, args);
        if (!inserted) {
          inserted = true;
          await appointment(c.clinicId);
        }
        return count;
      });
    try {
      await expect(
        settings.update(c.actor, c.clinicId, { timezone: 'Asia/Tokyo' }),
      ).rejects.toMatchObject({ code: 'CLINIC_TIMEZONE_CHANGE_BLOCKED' });
    } finally {
      spy.mockRestore();
    }
    expect((await settings.get(c.actor, c.clinicId)).timezone).toBe('UTC');
  });

  it('reconciles changed flags idempotently and preserves already sent reminders', async () => {
    const c = await fixture();
    const appt = await appointment(c.clinicId);
    await sync(c.clinicId, appt.id);
    const first = (await reminders(c.clinicId))[0];
    expect(first?.data()).toMatchObject({
      reminderType: '24_HOUR',
      status: 'SCHEDULED',
    });
    if (!first) throw new Error('TEST_REMINDER_MISSING');
    await first.ref.update({
      status: 'SENT',
      providerMessageId: 'synthetic-provider-message',
    });
    await settings.update(c.actor, c.clinicId, {
      reminder24HourEnabled: false,
      reminder2HourEnabled: true,
    });
    await worker.run(c.clinicId);
    await worker.run(c.clinicId);
    expect(
      (await reminders(c.clinicId))
        .map((doc) => String(doc.data().status))
        .sort(),
    ).toEqual(['SCHEDULED', 'SENT']);
    await settings.update(c.actor, c.clinicId, {
      reminder24HourEnabled: true,
      reminder2HourEnabled: false,
    });
    await worker.run(c.clinicId);
    expect((await first.ref.get()).data()).toMatchObject({
      status: 'SENT',
      providerMessageId: 'synthetic-provider-message',
    });
    expect(
      (await reminders(c.clinicId)).filter(
        (doc) => doc.data().status === 'SCHEDULED',
      ),
    ).toHaveLength(0);
    expect(
      (await db.doc(`reminderPolicyJobs/${c.clinicId}`).get()).data()?.status,
    ).toBe('DONE');
  });

  it('uses token queue session time and rejects a foreign queue session reference', async () => {
    const c = await fixture();
    await settings.update(c.actor, c.clinicId, { reminder2HourEnabled: true });
    const sessionId = randomUUID(),
      startsAt = future(72);
    const session = db.doc(
      `clinics/${c.clinicId}/tokenQueueSessions/${sessionId}`,
    );
    await session.create({ id: sessionId, clinicId: c.clinicId, startsAt });
    const appt = await appointment(c.clinicId, {
      bookingMode: 'TOKEN_QUEUE',
      tokenQueueSessionId: sessionId,
    });
    await sync(c.clinicId, appt.id);
    const rows = await reminders(c.clinicId);
    expect(rows).toHaveLength(2);
    expect(
      rows.find((doc) => doc.data().reminderType === '2_HOUR')?.data()
        .scheduledFor,
    ).toBe(new Date(Date.parse(startsAt) - 7200000).toISOString());
    await session.update({ clinicId: randomUUID() });
    await expect(sync(c.clinicId, appt.id)).rejects.toThrow(
      'REMINDER_TENANT_MISMATCH',
    );
    await session.update({ clinicId: c.clinicId });
  });

  it('cancels scheduled records for inactive plans/cancelled appointments and skips elapsed reminders', async () => {
    const c = await fixture();
    await settings.update(c.actor, c.clinicId, { reminder2HourEnabled: true });
    const appt = await appointment(c.clinicId, { startAt: future(3) });
    await sync(c.clinicId, appt.id);
    expect(
      (await reminders(c.clinicId)).map((doc) =>
        String(doc.data().reminderType),
      ),
    ).toEqual(['2_HOUR']);
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'RESTRICTED' });
    await sync(c.clinicId, appt.id);
    expect((await reminders(c.clinicId))[0]?.data().status).toBe('CANCELLED');
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'LEGACY_FULL_ACCESS' });
    await sync(c.clinicId, appt.id);
    await appt.update({ status: 'CANCELLED' });
    await sync(c.clinicId, appt.id);
    expect((await reminders(c.clinicId))[0]?.data().status).toBe('CANCELLED');
  });

  it('resumes bounded reconciliation and a superseding revision cannot lose appointments', async () => {
    const c = await fixture();
    for (let index = 0; index < 12; index++) await appointment(c.clinicId);
    await settings.update(c.actor, c.clinicId, { reminder2HourEnabled: true });
    await worker.run(c.clinicId);
    const ref = db.doc(`reminderPolicyJobs/${c.clinicId}`);
    expect((await ref.get()).data()).toMatchObject({
      status: 'PENDING',
      processedCount: 10,
    });
    const original = policy.sync.bind(policy);
    let changed = false;
    const spy = vi.spyOn(policy, 'sync').mockImplementation(async (...args) => {
      const result = await original(...args);
      if (!changed) {
        changed = true;
        await settings.update(c.actor, c.clinicId, {
          reminder24HourEnabled: false,
        });
      }
      return result;
    });
    try {
      await worker.run(c.clinicId);
    } finally {
      spy.mockRestore();
    }
    for (let index = 0; index < 3; index++) await worker.drain();
    expect((await ref.get()).data()).toMatchObject({
      status: 'DONE',
      processedCount: 12,
    });
    const rows = (await reminders(c.clinicId)).filter(
      (doc) => doc.data().status === 'SCHEDULED',
    );
    expect(rows).toHaveLength(12);
    expect(rows.every((doc) => doc.data().reminderType === '2_HOUR')).toBe(
      true,
    );
  });

  it('cancels large stale reminder backlogs in bounded passes and recreates deterministic desired keys', async () => {
    const c = await fixture(),
      appt = await appointment(c.clinicId);
    const batch = db.batch();
    for (let index = 0; index < 51; index++)
      batch.create(db.collection(`clinics/${c.clinicId}/reminders`).doc(), {
        clinicId: c.clinicId,
        appointmentId: appt.id,
        reminderType: '24_HOUR',
        scheduledFor: future(10 + index),
        status: 'SCHEDULED',
      });
    await batch.commit();
    expect(await sync(c.clinicId, appt.id)).toBe(false);
    expect(await sync(c.clinicId, appt.id)).toBe(true);
    const active = (await reminders(c.clinicId)).filter(
      (doc) => doc.data().status === 'SCHEDULED',
    );
    expect(active).toHaveLength(1);
    const row = active[0];
    expect(row?.id).toBe(
      reminderPolicyKey(appt.id, '24_HOUR', String(row?.data().scheduledFor)),
    );
  });

  it('cancels stale schedules after a concurrent appointment change without creating duplicates', async () => {
    const c = await fixture();
    const appt = await appointment(c.clinicId);
    await sync(c.clinicId, appt.id);
    const original = entitlements.get.bind(entitlements);
    let changed = false;
    const spy = vi
      .spyOn(entitlements, 'get')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (!changed) {
          changed = true;
          await appt.update({ status: 'CANCELLED' });
        }
        return result;
      });
    try {
      await sync(c.clinicId, appt.id);
    } finally {
      spy.mockRestore();
    }
    expect(
      (await reminders(c.clinicId)).filter(
        (doc) => doc.data().status === 'SCHEDULED',
      ),
    ).toHaveLength(0);
    await appt.update({ status: 'CONFIRMED', startAt: future(72) });
    await Promise.all([sync(c.clinicId, appt.id), sync(c.clinicId, appt.id)]);
    expect(
      (await reminders(c.clinicId)).filter(
        (doc) => doc.data().status === 'SCHEDULED',
      ),
    ).toHaveLength(1);
  });

  it('continues independent recovery jobs after a failure and resumes failed work without advancing its cursor', async () => {
    const broken = await fixture(),
      healthy = await fixture();
    await appointment(broken.clinicId);
    await appointment(healthy.clinicId);
    await settings.update(broken.actor, broken.clinicId, {
      reminder2HourEnabled: true,
    });
    await settings.update(healthy.actor, healthy.clinicId, {
      reminder2HourEnabled: true,
    });
    const original = policy.sync.bind(policy);
    const spy = vi.spyOn(policy, 'sync').mockImplementation(async (...args) => {
      if (args[1] === broken.clinicId)
        throw new Error('SYNTHETIC_RECOVERY_FAILURE');
      return original(...args);
    });
    try {
      await expect(worker.drain()).rejects.toThrow(
        'REMINDER_POLICY_RECOVERY_FAILED',
      );
    } finally {
      spy.mockRestore();
    }
    expect(
      (await db.doc(`reminderPolicyJobs/${healthy.clinicId}`).get()).data()
        ?.status,
    ).toBe('DONE');
    expect(
      (await db.doc(`reminderPolicyJobs/${broken.clinicId}`).get()).data(),
    ).toMatchObject({ status: 'PENDING', cursor: null });
    await worker.run(broken.clinicId);
    expect(
      (await db.doc(`reminderPolicyJobs/${broken.clinicId}`).get()).data()
        ?.status,
    ).toBe('DONE');
  });

  it('serves authenticated HTTP profile/hour contracts and rejects forged clinic selection', async () => {
    const c = await fixture(),
      foreign = await fixture();
    const app = createFirebaseApplication({
      access,
      clinicSettings: settings,
      sessions: new AuthSessionService(db, provider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: async () => {
        await db.doc('_health/readiness').get();
      },
    });
    expect((await request(app).get('/api/v1/clinics/current')).status).toBe(
      401,
    );
    expect(
      (
        await request(app)
          .get('/api/v1/clinics/current')
          .set('Authorization', `Bearer ${c.token}`)
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get('/api/v1/clinics/current')
          .set('Authorization', `Bearer ${c.token}`)
          .set('X-Clinic-Id', foreign.clinicId)
      ).status,
    ).toBe(403);
    const result = await request(app)
      .patch('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${c.token}`)
      .set('X-Clinic-Id', c.clinicId)
      .send({ city: 'Updated city' });
    expect(result.status).toBe(200);
    expect(clinicProfileSchema.parse(result.body).city).toBe('Updated city');
    const hours = await request(app)
      .put('/api/v1/clinics/current/opening-hours')
      .set('Authorization', `Bearer ${c.token}`)
      .set('X-Clinic-Id', c.clinicId)
      .send({ openingHours: [] });
    expect(hours.status).toBe(200);
  });
});
