import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { ConditionalTransaction } from '@clinic/firestore';
import {
  doctorSchema,
  serviceSchema,
  planFeatureKeyValues,
} from '@clinic/contracts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebaseClinicSettingsService } from '../src/clinic/clinic-settings.service.js';
import { FirebaseCatalogService } from '../src/catalog/catalog.service.js';
import { nativeServiceSchema } from '../src/catalog/catalog-records.js';
import { replaceSpecializationDirectory } from '../src/catalog/specialization-directory.service.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `catalog-${randomUUID()}`,
);
const db = getFirestore(firebase),
  auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const settings = new FirebaseClinicSettingsService(db, access);
const entitlements = new FirebaseEntitlementService(db);
const fixedNow = new Date('2026-10-19T08:00:00.000Z');
const catalog = new FirebaseCatalogService(
  db,
  access,
  entitlements,
  () => fixedNow,
);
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
    timezone: 'UTC',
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
    defaultLeadTimeMinutes: 0,
    reminder24HourEnabled: true,
    reminder2HourEnabled: false,
    openingHours: [],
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

const newDoctor = (
  c: Awaited<ReturnType<typeof fixture>>,
  extra: Record<string, unknown> = {},
) =>
  catalog.createDoctor(c.actor, c.clinicId, {
    name: 'Synthetic doctor',
    ...extra,
  });
const newService = (
  c: Awaited<ReturnType<typeof fixture>>,
  extra: Record<string, unknown> = {},
) =>
  catalog.createService(c.actor, c.clinicId, {
    name: 'Synthetic service',
    durationMinutes: 30,
    ...extra,
  });
const planIds: string[] = [];
afterAll(async () => {
  vi.restoreAllMocks();
  for (const id of clinics) {
    await db.recursiveDelete(db.doc('clinics/' + id));
    await db.doc('clinicSubscriptions/' + id).delete();
  }
  for (const id of planIds) await db.doc('plans/' + id).delete();
  for (const uid of uids) {
    await auth.deleteUser(uid);
    await db.doc('users/' + uid).delete();
  }
  for (const sid of sids) await db.doc('authSessions/' + sid).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('native doctor/service catalog', () => {
  it('creates real configuration, derives readiness and reads canonical clinic currency', async () => {
    const c = await fixture();
    const service = await newService(c, { feeMinor: 5000 });
    const doctor = await newDoctor(c, {
      serviceIds: [service.id],
      consultationFeeMinor: 9000,
    });
    expect(doctorSchema.parse(doctor).setupIssues[0]?.code).toBe(
      'CLINIC_HOURS_MISSING',
    );
    await settings.replaceHours(c.actor, c.clinicId, {
      openingHours: [
        { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
      ],
    });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).bookingReady,
    ).toBe(true);
    expect(
      serviceSchema.parse((await catalog.listServices(c.actor, c.clinicId))[0])
        .bookingReady,
    ).toBe(true);
    await settings.update(c.actor, c.clinicId, { currency: 'USD' });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).currency,
    ).toBe('USD');
    expect((await catalog.listServices(c.actor, c.clinicId))[0]?.currency).toBe(
      'USD',
    );
    const stored = (
      await db.doc('clinics/' + c.clinicId + '/doctors/' + doctor.id).get()
    ).data();
    expect(stored?.currency).toBeUndefined();
    expect(stored?.consultationFeeMinor).toBe(9000);
    const audit = (
      await db
        .collection(`clinics/${c.clinicId}/auditLogs`)
        .where('action', '==', 'DOCTOR_CREATED')
        .get()
    ).docs[0];
    expect(audit?.data().after).toMatchObject({
      clinicId: c.clinicId,
      assignmentEdges: [{ counterpartId: service.id }],
    });
    expect(audit?.data().after).not.toHaveProperty('services');
  });

  it('preserves a single effective relationship when either side replaces assignments and overrides', async () => {
    const c = await fixture(),
      service = await newService(c),
      doctor = await newDoctor(c);
    await catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
      services: [
        {
          serviceId: service.id,
          feeOverrideMinor: 1234,
          durationOverrideMinutes: 45,
        },
      ],
    });
    expect(
      (await catalog.listServices(c.actor, c.clinicId))[0]?.doctors[0],
    ).toMatchObject({
      id: doctor.id,
      feeOverrideMinor: 1234,
      durationOverrideMinutes: 45,
    });
    await catalog.replaceServiceDoctors(c.actor, c.clinicId, service.id, {
      doctors: [],
    });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).services,
    ).toEqual([]);
    await catalog.replaceServiceDoctors(c.actor, c.clinicId, service.id, {
      doctors: [{ doctorId: doctor.id, feeOverrideMinor: 0 }],
    });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).services[0]
        ?.feeOverrideMinor,
    ).toBe(0);
    await catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
      services: [],
    });
    expect(
      (await catalog.listServices(c.actor, c.clinicId))[0]?.doctors,
    ).toEqual([]);
  });

  it('linearizes concurrent cross-side replacements to the newest complete snapshot', async () => {
    const c = await fixture(),
      service = await newService(c),
      doctor = await newDoctor(c);
    await Promise.all([
      catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
        services: [{ serviceId: service.id, feeOverrideMinor: 11 }],
      }),
      catalog.replaceServiceDoctors(c.actor, c.clinicId, service.id, {
        doctors: [{ doctorId: doctor.id, feeOverrideMinor: 22 }],
      }),
    ]);
    const d = (
      await db.doc('clinics/' + c.clinicId + '/doctors/' + doctor.id).get()
    ).data();
    const s = (
      await db.doc('clinics/' + c.clinicId + '/services/' + service.id).get()
    ).data();
    const expected =
      Number(d?.assignmentRevision) > Number(s?.assignmentRevision) ? 11 : 22;
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).services[0]
        ?.feeOverrideMinor,
    ).toBe(expected);
    expect(
      (await catalog.listServices(c.actor, c.clinicId))[0]?.doctors[0]
        ?.feeOverrideMinor,
    ).toBe(expected);
  });

  it('enforces case-insensitive service uniqueness under contention and preserves inactive names', async () => {
    const c = await fixture();
    const result = await Promise.allSettled([
      newService(c, { name: 'Consultation' }),
      newService(c, { name: 'CONSULTATION' }),
    ]);
    expect(result.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(result.find((row) => row.status === 'rejected')).toMatchObject({
      reason: { code: 'RESOURCE_CONFLICT' },
    });
    const service = (await catalog.listServices(c.actor, c.clinicId))[0];
    if (!service) throw new Error('TEST_SERVICE_MISSING');
    await catalog.updateService(c.actor, c.clinicId, service.id, {
      isActive: false,
    });
    await expect(newService(c, { name: 'consultation' })).rejects.toMatchObject(
      { code: 'RESOURCE_CONFLICT' },
    );
    expect((await catalog.listServices(c.actor, c.clinicId))[0]?.isActive).toBe(
      false,
    );
  });

  it('rejects foreign IDs, unauthorized contexts, invalid input and duplicate assignments', async () => {
    const a = await fixture(),
      b = await fixture(),
      staff = await fixture('RECEPTIONIST');
    const doctor = await newDoctor(a),
      foreign = await newService(b);
    await expect(
      catalog.getDoctor(a.actor, b.clinicId, doctor.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      catalog.updateDoctor(b.actor, b.clinicId, doctor.id, {
        name: 'No access',
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(
      catalog.replaceDoctorServices(a.actor, a.clinicId, doctor.id, {
        services: [{ serviceId: foreign.id }],
      }),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(newDoctor(staff)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(newDoctor(a, { clinicId: b.clinicId })).rejects.toMatchObject({
      code: 'INVALID_CATALOG_INPUT',
    });
    await expect(newDoctor(a, { name: '' })).rejects.toMatchObject({
      code: 'INVALID_CATALOG_INPUT',
    });
    await expect(
      newDoctor(b, { serviceIds: [foreign.id, foreign.id] }),
    ).rejects.toMatchObject({ code: 'INVALID_CATALOG_INPUT' });
    expect(
      (await catalog.getDoctor(a.actor, a.clinicId, doctor.id)).services,
    ).toEqual([]);
  });

  it('requires both assignment permissions and schedule permission when supplied', async () => {
    const c = await fixture(),
      doctor = await newDoctor(c),
      service = await newService(c);
    const member = db.doc('clinics/' + c.clinicId + '/members/' + c.uid);
    await member.update({
      role: 'RECEPTIONIST',
      overrides: [
        { permissionKey: 'DOCTOR_WRITE', allowed: true },
        { permissionKey: 'SERVICE_WRITE', allowed: false },
        { permissionKey: 'SCHEDULE_WRITE', allowed: false },
      ],
    });
    await expect(
      newDoctor(c, { scheduleMode: 'CUSTOM' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(newDoctor(c, { serviceIds: [] })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      catalog.replaceServiceDoctors(c.actor, c.clinicId, service.id, {
        doctors: [{ doctorId: doctor.id }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await newDoctor(c)).name).toBe('Synthetic doctor');
  });

  it('protects plan doctor admission and reactivation with current aggregate counts', async () => {
    const c = await fixture(),
      planId = randomUUID();
    planIds.push(planId);
    await db.doc('plans/' + planId).create({
      id: planId,
      name: 'Synthetic quota plan',
      code: 'SYNTHETIC_' + planId.replaceAll('-', '_').toUpperCase(),
      description: null,
      priceMinor: 100,
      currency: 'INR',
      billingPeriod: 'MONTHLY',
      doctorLimit: 1,
      receptionistLimit: 5,
      isActive: true,
      features: [...planFeatureKeyValues],
      assignmentCount: 1,
      deletedAt: null,
      createdAt: at(),
      updatedAt: at(),
    });
    await db.doc('clinicSubscriptions/' + c.clinicId).create({
      id: randomUUID(),
      clinicId: c.clinicId,
      planId,
      agreedPriceMinor: 100,
      currency: 'INR',
      startsAt: future(-1),
      endsAt: future(12),
      status: 'ACTIVE',
      doctorLimitOverride: null,
      receptionistLimitOverride: null,
      createdAt: at(),
      updatedAt: at(),
    });
    const results = await Promise.allSettled([newDoctor(c), newDoctor(c)]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((row) => row.status === 'rejected')).toMatchObject({
      reason: { code: 'PLAN_DOCTOR_LIMIT_REACHED' },
    });
    const doctor = (await catalog.listDoctors(c.actor, c.clinicId))[0];
    if (!doctor) throw new Error('TEST_DOCTOR_MISSING');
    await catalog.updateDoctor(c.actor, c.clinicId, doctor.id, {
      isActive: false,
    });
    await newDoctor(c);
    await expect(
      catalog.updateDoctor(c.actor, c.clinicId, doctor.id, { isActive: true }),
    ).rejects.toMatchObject({ code: 'PLAN_DOCTOR_LIMIT_REACHED' });
  });

  it('blocks booking-mode changes for future holds and preserves no-op updates', async () => {
    const c = await fixture(),
      doctor = await newDoctor(c),
      appointmentId = randomUUID();
    const appointment = db.doc(
      'clinics/' + c.clinicId + '/appointments/' + appointmentId,
    );
    await appointment.create({
      doctorId: doctor.id,
      status: 'HELD',
      startAt: '2026-10-20T09:00:00.000Z',
    });
    expect(
      (
        await catalog.bookingMode(c.actor, c.clinicId, doctor.id, {
          bookingMode: 'TIME_SLOT',
        })
      ).bookingMode,
    ).toBe('TIME_SLOT');
    await expect(
      catalog.bookingMode(c.actor, c.clinicId, doctor.id, {
        bookingMode: 'TOKEN_QUEUE',
      }),
    ).rejects.toMatchObject({ code: 'DOCTOR_BOOKING_MODE_CHANGE_BLOCKED' });
    await appointment.update({ status: 'CANCELLED' });
    expect(
      (
        await catalog.bookingMode(c.actor, c.clinicId, doctor.id, {
          bookingMode: 'TOKEN_QUEUE',
        })
      ).bookingMode,
    ).toBe('TOKEN_QUEUE');
  });

  it('uses actual duration, lead times, custom hours, breaks and closed-date exceptions for readiness', async () => {
    const c = await fixture(),
      service = await newService(c, { durationMinutes: 120 });
    const doctor = await newDoctor(c, {
      serviceIds: [service.id],
      bookingHorizonDays: 1,
      scheduleMode: 'CUSTOM',
    });
    expect(doctor.setupIssues[0]?.code).toBe('CUSTOM_HOURS_MISSING');
    const ref = db.doc('clinics/' + c.clinicId + '/doctors/' + doctor.id);
    const range = {
      id: randomUUID(),
      weekday: 1,
      isActive: true,
      startLocalTime: '09:00',
      endLocalTime: '10:00',
    };
    await ref.update({ weeklySchedules: [range] });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).setupIssues[0]
        ?.code,
    ).toBe('NO_BOOKABLE_SLOT');
    await catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
      services: [{ serviceId: service.id, durationOverrideMinutes: 30 }],
    });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).bookingReady,
    ).toBe(true);
    await ref.update({
      breaks: [
        {
          id: randomUUID(),
          weekday: 1,
          startLocalTime: '09:00',
          endLocalTime: '10:00',
        },
      ],
    });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).bookingReady,
    ).toBe(false);
    await ref.update({ breaks: [] });
    const exceptionId = randomUUID();
    await db
      .doc('clinics/' + c.clinicId + '/scheduleExceptions/' + exceptionId)
      .create({
        id: exceptionId,
        clinicId: c.clinicId,
        doctorId: doctor.id,
        localDate: '2026-10-19',
        type: 'CLOSED',
        customStartLocalTime: null,
        customEndLocalTime: null,
        reason: null,
      });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).bookingReady,
    ).toBe(false);
    await catalog.updateDoctor(c.actor, c.clinicId, doctor.id, {
      isActive: false,
    });
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).setupIssues[0]
        ?.code,
    ).toBe('DOCTOR_INACTIVE');
  });

  it('supports all 500 assignment references and atomic removal without a 450-write truncation', async () => {
    const c = await fixture(),
      doctor = await newDoctor(c),
      ids = Array.from({ length: 500 }, () => randomUUID());
    // Explicit test-only catalog, never used by production handlers as a seed source.
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = db.batch();
      for (const id of ids.slice(offset, offset + 200))
        batch.create(
          db.doc('clinics/' + c.clinicId + '/services/' + id),
          nativeServiceSchema.parse({
            id,
            clinicId: c.clinicId,
            name: 'Synthetic ' + id,
            description: null,
            durationMinutes: 30,
            feeMinor: null,
            isActive: true,
            deletedAt: null,
            createdAt: at(),
            updatedAt: at(),
            assignmentRevision: 0,
            assignmentEdges: [],
          }),
        );
      await batch.commit();
    }
    const result = doctorSchema.parse(
      await catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
        services: ids.map((serviceId) => ({ serviceId })),
      }),
    );
    expect(result.services).toHaveLength(500);
    const empty = doctorSchema.parse(
      await catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
        services: [],
      }),
    );
    expect(empty.services).toEqual([]);
    expect(
      (await catalog.listServices(c.actor, c.clinicId)).every(
        (row) => row.doctors.length === 0,
      ),
    ).toBe(true);
  });

  it('gated snapshots require a written gate and abort if any catalog field changes before commit', async () => {
    const c = await fixture(),
      service = await newService(c);
    const gate = db.doc('clinics/' + c.clinicId),
      query = db.collection(gate.path + '/services');
    const tx = new ConditionalTransaction(db);
    await expect(tx.gatedSnapshot(query, gate)).rejects.toThrow(
      'QUERY_GATE_NOT_READ',
    );
    await tx.get(gate);
    await tx.gatedSnapshot(query, gate);
    tx.create(db.doc(gate.path + '/auditLogs/' + randomUUID()), {
      action: 'INVALID',
    });
    await expect(tx.commit()).rejects.toThrow('QUERY_GATE_NOT_WRITTEN');
    const conflict = new ConditionalTransaction(db);
    await conflict.get(gate);
    await conflict.gatedSnapshot(query, gate);
    const effect = db.doc(gate.path + '/auditLogs/' + randomUUID());
    conflict.create(effect, { action: 'MUST_NOT_COMMIT' });
    conflict.update(gate, { catalogRevision: 2 });
    await catalog.updateService(c.actor, c.clinicId, service.id, {
      durationMinutes: 45,
    });
    await expect(conflict.commit()).rejects.toThrow();
    expect((await effect.get()).exists).toBe(false);
  });

  it('does not commit after current session revocation and preserves doctor login/history on deactivation', async () => {
    const c = await fixture(),
      doctor = await newDoctor(c);
    const userId = randomUUID();
    await db
      .doc('clinics/' + c.clinicId + '/doctors/' + doctor.id)
      .update({ userId });
    await catalog.updateDoctor(c.actor, c.clinicId, doctor.id, {
      isActive: false,
    });
    expect(
      (
        await db.doc('clinics/' + c.clinicId + '/doctors/' + doctor.id).get()
      ).data(),
    ).toMatchObject({ userId, deletedAt: null, isActive: false });
    const original = access.clinic.bind(access);
    let revoked = false;
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementation(async (...args) => {
        const scope = await original(...args);
        if (!revoked) {
          revoked = true;
          await db.doc('authSessions/' + c.sid).update({ revokedAt: at() });
        }
        return scope;
      });
    try {
      await expect(newService(c)).rejects.toMatchObject({
        code: 'TENANT_MISMATCH',
      });
    } finally {
      spy.mockRestore();
    }
    expect(
      (await db.collection('clinics/' + c.clinicId + '/services').get()).empty,
    ).toBe(true);
  });

  it('uses explicitly configured specializations, validates other/custom and fences reference changes', async () => {
    const c = await fixture(),
      ref = db.doc('referenceData/specializations');
    const previous = await ref.get(),
      operator = `synthetic-${randomUUID()}`;
    const id = randomUUID(),
      inactive = randomUUID();
    const items = [
      {
        id,
        name: 'Configured specialty',
        category: 'Configured category',
        aliases: [],
        isActive: true,
      },
      {
        id: inactive,
        name: 'Inactive specialty',
        category: 'Configured category',
        aliases: [],
        isActive: false,
      },
      {
        id: 'other',
        name: 'Other',
        category: 'Configured category',
        aliases: [],
        isActive: true,
      },
    ];
    try {
      await replaceSpecializationDirectory(db, { items }, operator);
      await expect(
        replaceSpecializationDirectory(
          db,
          {
            items: Array.from({ length: 20 }, (_, index) => ({
              id: `oversized-${String(index)}`,
              name: 'Configured',
              category: 'Configured',
              isActive: true,
              aliases: Array.from({ length: 100 }, () => 'a'.repeat(160)),
            })),
          },
          operator,
        ),
      ).rejects.toThrow('REFERENCE_DIRECTORY_TOO_LARGE');
      expect(
        (await catalog.specializations(c.actor, c.clinicId))
          .map((row) => row.id)
          .sort(),
      ).toEqual([id, 'other'].sort());
      expect(
        (await newDoctor(c, { specializationId: id })).specialization,
      ).toBe('Configured specialty');
      await expect(
        newDoctor(c, { specializationId: inactive }),
      ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
      await expect(
        newDoctor(c, { specializationId: 'other' }),
      ).rejects.toMatchObject({ code: 'INVALID_CATALOG_INPUT' });
      const doctor = await newDoctor(c, {
        specializationId: 'other',
        specializationCustom: 'Configured custom label',
      });
      expect(doctor.specialization).toBe('Configured custom label');
      await expect(
        catalog.updateDoctor(c.actor, c.clinicId, doctor.id, {
          specializationCustom: null,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_CATALOG_INPUT' });
      const tx = new ConditionalTransaction(db);
      await tx.get(ref);
      const effect = db.doc(`clinics/${c.clinicId}/auditLogs/${randomUUID()}`);
      tx.create(effect, { action: 'MUST_NOT_COMMIT' });
      await replaceSpecializationDirectory(db, { items: [] }, operator);
      await expect(tx.commit()).rejects.toThrow();
      expect((await effect.get()).exists).toBe(false);
    } finally {
      if (previous.exists) await ref.set(previous.data() ?? {});
      else await ref.delete();
      for (const doc of (
        await db
          .collection('referenceAuditLogs')
          .where('operator', '==', operator)
          .get()
      ).docs)
        await doc.ref.delete();
    }
  });

  it('rejects corrupt embedded tenant references without exposing foreign catalog data', async () => {
    const c = await fixture(),
      foreign = await fixture(),
      doctor = await newDoctor(c);
    const ref = db.doc(`clinics/${c.clinicId}/doctors/${doctor.id}`);
    await ref.update({ clinicId: foreign.clinicId });
    await expect(
      catalog.listDoctors(c.actor, c.clinicId),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await ref.update({ clinicId: c.clinicId });
    const exceptionId = randomUUID();
    await db
      .doc(`clinics/${c.clinicId}/scheduleExceptions/${exceptionId}`)
      .create({
        id: exceptionId,
        clinicId: foreign.clinicId,
        doctorId: doctor.id,
        localDate: '2026-10-19',
        type: 'CLOSED',
        customStartLocalTime: null,
        customEndLocalTime: null,
        reason: null,
      });
    await expect(
      catalog.getDoctor(c.actor, c.clinicId, doctor.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
  });

  it('exposes the retained authenticated catalog HTTP contracts with empty fresh state', async () => {
    const c = await fixture();
    const app = createFirebaseApplication({
      access,
      catalog,
      sessions: new AuthSessionService(db, provider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: async () => {
        await db.doc('_health/readiness').get();
      },
    });
    expect((await request(app).get('/api/v1/doctors')).status).toBe(401);
    const authHeader = {
      Authorization: 'Bearer ' + c.token,
      'X-Clinic-Id': c.clinicId,
    };
    expect(
      (await request(app).get('/api/v1/doctors').set(authHeader)).body,
    ).toEqual([]);
    const serviceResponse = await request(app)
      .post('/api/v1/services')
      .set(authHeader)
      .send({ name: 'HTTP service', durationMinutes: 20 });
    expect(serviceResponse.status).toBe(201);
    const service = serviceSchema.parse(serviceResponse.body);
    const doctorResponse = await request(app)
      .post('/api/v1/doctors')
      .set(authHeader)
      .send({ name: 'HTTP doctor', serviceIds: [service.id] });
    expect(doctorResponse.status).toBe(201);
    const doctor = doctorSchema.parse(doctorResponse.body);
    const removed = await request(app)
      .delete('/api/v1/doctors/' + doctor.id)
      .set(authHeader);
    expect(removed.status).toBe(200);
    expect(doctorSchema.parse(removed.body).isActive).toBe(false);
    expect(
      (await request(app).get('/api/v1/specializations').set(authHeader))
        .status,
    ).toBe(200);
  });
});
