import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  ConditionalTransaction,
  conditionalTransaction,
} from '@clinic/firestore';
import {
  doctorSchema,
  doctorScheduleSchema,
  availabilityResponseSchema,
  earliestAvailabilityResponseSchema,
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
import { FirebaseScheduleService } from '../src/scheduling/schedule.service.js';
import { FirebaseAvailabilityService } from '../src/scheduling/availability.service.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `scheduling-${randomUUID()}`,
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
const schedules = new FirebaseScheduleService(db, access, () => fixedNow);
const availability = new FirebaseAvailabilityService(
  db,
  access,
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

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function configured(c: Fixture, overrides: Record<string, unknown> = {}) {
  const service = await catalog.createService(c.actor, c.clinicId, {
    name: 'Synthetic scheduling service',
    durationMinutes: 30,
  });
  const doctor = await catalog.createDoctor(c.actor, c.clinicId, {
    name: 'Synthetic scheduling doctor',
    scheduleMode: 'CUSTOM',
    serviceIds: [service.id],
    ...overrides,
  });
  return { doctor, service };
}
const hour = (
  weekday = 1,
  startLocalTime = '09:00',
  endLocalTime = '11:00',
) => ({ weekday, startLocalTime, endLocalTime });
async function writeAppointment(
  c: Fixture,
  doctorId: string,
  startAt = '2026-10-19T09:00:00.000Z',
  endAt = '2026-10-19T09:30:00.000Z',
  status = 'CONFIRMED',
) {
  const id = randomUUID(),
    ref = db.doc(`clinics/${c.clinicId}/appointments/${id}`);
  await conditionalTransaction(db, async (tx) => {
    const gate = db.doc(`clinics/${c.clinicId}`);
    await tx.get(gate);
    tx.create(ref, {
      id,
      clinicId: c.clinicId,
      doctorId,
      startAt,
      endAt,
      status,
    });
    tx.update(gate, { _appointmentFence: randomUUID() });
  });
  return ref;
}
async function own(c: Fixture, doctorId: string) {
  await conditionalTransaction(db, async (tx) => {
    const gate = db.doc(`clinics/${c.clinicId}`),
      member = db.doc(`clinics/${c.clinicId}/members/${c.uid}`),
      doctor = db.doc(`clinics/${c.clinicId}/doctors/${doctorId}`);
    await tx.getAll(gate, member, doctor);
    tx.update(member, { role: 'DOCTOR', doctorId });
    tx.update(doctor, { userId: c.uid });
    tx.update(gate, { _linkFence: randomUUID() });
  });
}
afterAll(async () => {
  vi.restoreAllMocks();
  for (const id of clinics) await db.recursiveDelete(db.doc(`clinics/${id}`));
  for (const uid of uids) {
    await auth.deleteUser(uid);
    await db.doc(`users/${uid}`).delete();
  }
  for (const sid of sids) await db.doc(`authSessions/${sid}`).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('native schedules and availability', () => {
  it('atomically replaces sorted weekly hours/breaks and returns stored configuration with bounded audits', async () => {
    const c = await fixture(),
      { doctor } = await configured(c);
    const result = await schedules.replace(c.actor, c.clinicId, doctor.id, {
      scheduleMode: 'CUSTOM',
      weeklySchedules: [hour(3), hour(1)],
      breaks: [hour(3, '09:30', '10:00')],
    });
    expect(
      doctorScheduleSchema
        .parse(result)
        .weeklySchedules.map((row) => row.weekday),
    ).toEqual([1, 3]);
    expect(
      (await schedules.get(c.actor, c.clinicId, doctor.id)).breaks,
    ).toHaveLength(1);
    const rows = (
      await db
        .collection(`clinics/${c.clinicId}/auditLogs`)
        .where('action', '==', 'DOCTOR_SCHEDULE_UPDATED')
        .get()
    ).docs;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data().after).not.toHaveProperty('exceptions');
    expect(
      (await catalog.getDoctor(c.actor, c.clinicId, doctor.id)).bookingReady,
    ).toBe(true);
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [],
      breaks: [],
    });
    expect(
      (await schedules.get(c.actor, c.clinicId, doctor.id)).weeklySchedules,
    ).toEqual([]);
  });

  it('preserves omitted mode and requires Doctor-write permission whenever a mode is explicitly supplied', async () => {
    const c = await fixture(),
      { doctor } = await configured(c);
    await db.doc(`clinics/${c.clinicId}/members/${c.uid}`).update({
      role: 'RECEPTIONIST',
      overrides: [
        { permissionKey: 'SCHEDULE_WRITE', allowed: true },
        { permissionKey: 'SCHEDULE_READ', allowed: true },
        { permissionKey: 'DOCTOR_WRITE', allowed: false },
      ],
    });
    expect(
      (
        await schedules.replace(c.actor, c.clinicId, doctor.id, {
          weeklySchedules: [hour()],
          breaks: [],
        })
      ).scheduleMode,
    ).toBe('CUSTOM');
    await expect(
      schedules.replace(c.actor, c.clinicId, doctor.id, {
        scheduleMode: 'CUSTOM',
        weeklySchedules: [hour()],
        breaks: [],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      schedules.replace(c.actor, c.clinicId, doctor.id, {
        scheduleMode: 'INHERIT_CLINIC',
        weeklySchedules: [],
        breaks: [],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects overlapping/reversed hours, invalid breaks and client IDs without partially updating stored ranges', async () => {
    const c = await fixture(),
      { doctor } = await configured(c);
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour()],
      breaks: [],
    });
    for (const body of [
      { weeklySchedules: [hour(), hour(1, '10:00', '12:00')], breaks: [] },
      { weeklySchedules: [hour(1, '11:00', '09:00')], breaks: [] },
      { weeklySchedules: [hour()], breaks: [hour(1, '10:30', '11:30')] },
      { weeklySchedules: [hour()], breaks: [], doctorId: randomUUID() },
    ])
      await expect(
        schedules.replace(c.actor, c.clinicId, doctor.id, body),
      ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
    expect(
      (await schedules.get(c.actor, c.clinicId, doctor.id)).weeklySchedules,
    ).toHaveLength(1);
  });

  it('validates inherited breaks against current clinic hours and never invents a custom schedule', async () => {
    const c = await fixture(),
      { doctor } = await configured(c, { scheduleMode: 'INHERIT_CLINIC' });
    await settings.replaceHours(c.actor, c.clinicId, {
      openingHours: [hour()],
    });
    const result = await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [],
      breaks: [hour(1, '10:00', '10:30')],
    });
    expect(result.scheduleMode).toBe('INHERIT_CLINIC');
    expect(result.clinicOpeningHours).toHaveLength(1);
    await expect(
      schedules.replace(c.actor, c.clinicId, doctor.id, {
        weeklySchedules: [hour()],
        breaks: [],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
    await expect(
      schedules.replace(c.actor, c.clinicId, doctor.id, {
        weeklySchedules: [],
        breaks: [hour(1, '08:00', '09:00')],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
  });

  it('enforces exception uniqueness under contention and scopes deletion to the exact doctor and clinic', async () => {
    const c = await fixture(),
      other = await fixture(),
      { doctor } = await configured(c);
    const second = await catalog.createDoctor(c.actor, c.clinicId, {
      name: 'Second synthetic doctor',
    });
    const input = { localDate: '2026-10-19', type: 'CLOSED' };
    const results = await Promise.allSettled([
      schedules.createException(c.actor, c.clinicId, doctor.id, input),
      schedules.createException(c.actor, c.clinicId, doctor.id, input),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((row) => row.status === 'rejected')).toMatchObject({
      reason: { code: 'SCHEDULE_EXCEPTION_CONFLICT' },
    });
    const exception = (await schedules.get(c.actor, c.clinicId, doctor.id))
      .exceptions[0];
    if (!exception) throw new Error('TEST_EXCEPTION_MISSING');
    await schedules.createException(c.actor, c.clinicId, second.id, input);
    await expect(
      schedules.deleteException(c.actor, c.clinicId, second.id, exception.id),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(
      schedules.deleteException(
        c.actor,
        other.clinicId,
        doctor.id,
        exception.id,
      ),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      schedules.createException(c.actor, c.clinicId, doctor.id, {
        localDate: '2026-02-30',
        type: 'CLOSED',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
    await expect(
      schedules.createException(c.actor, c.clinicId, doctor.id, {
        localDate: '2026-10-20',
        type: 'CUSTOM_HOURS',
        customStartLocalTime: '10:00',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
    await schedules.deleteException(
      c.actor,
      c.clinicId,
      doctor.id,
      exception.id,
    );
    expect(
      (await schedules.get(c.actor, c.clinicId, doctor.id)).exceptions,
    ).toEqual([]);
  });

  it('derives Doctor self-service from the active linked membership and rejects selectors/mode changes/foreign exceptions', async () => {
    const c = await fixture(),
      { doctor } = await configured(c);
    const second = await catalog.createDoctor(c.actor, c.clinicId, {
      name: 'Other doctor',
      scheduleMode: 'CUSTOM',
    });
    const otherException = await schedules.createException(
      c.actor,
      c.clinicId,
      second.id,
      { localDate: '2026-10-19', type: 'CLOSED' },
    );
    await expect(
      schedules.ownProfile(c.actor, c.clinicId),
    ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
    await own(c, doctor.id);
    expect(
      doctorSchema.parse(await schedules.ownProfile(c.actor, c.clinicId)).id,
    ).toBe(doctor.id);
    expect(
      (
        await schedules.replace(c.actor, c.clinicId, undefined, {
          weeklySchedules: [hour()],
          breaks: [],
        })
      ).doctorId,
    ).toBe(doctor.id);
    await expect(
      schedules.replace(c.actor, c.clinicId, undefined, {
        scheduleMode: 'CUSTOM',
        weeklySchedules: [],
        breaks: [],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
    await expect(
      schedules.createException(c.actor, c.clinicId, undefined, {
        doctorId: second.id,
        localDate: '2026-10-20',
        type: 'CLOSED',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEDULE' });
    await expect(
      schedules.deleteException(
        c.actor,
        c.clinicId,
        undefined,
        otherException.id,
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(schedules.get(c.actor, c.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'LEGACY_FULL_ACCESS' });
    await db
      .doc(`clinics/${c.clinicId}/doctors/${doctor.id}`)
      .update({ isActive: false });
    await expect(schedules.get(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'DOCTOR_PROFILE_ACCESS_DENIED',
    });
  });

  it('rolls back a Doctor schedule write if its identity link is revoked after authorization', async () => {
    const c = await fixture(),
      { doctor } = await configured(c);
    await own(c, doctor.id);
    const original = access.doctor.bind(access);
    let revoked = false;
    const spy = vi
      .spyOn(access, 'doctor')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (!revoked) {
          revoked = true;
          const batch = db.batch();
          batch.update(db.doc(`clinics/${c.clinicId}/doctors/${doctor.id}`), {
            userId: randomUUID(),
          });
          batch.update(db.doc(`clinics/${c.clinicId}`), {
            _linkFence: randomUUID(),
          });
          await batch.commit();
        }
        return result;
      });
    try {
      await expect(
        schedules.replace(c.actor, c.clinicId, undefined, {
          weeklySchedules: [hour()],
          breaks: [],
        }),
      ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
    } finally {
      spy.mockRestore();
    }
    expect(
      (await db.doc(`clinics/${c.clinicId}/doctors/${doctor.id}`).get()).data()
        ?.weeklySchedules,
    ).toEqual([]);
  });

  it('keeps complete weekly/break replacements atomic under simultaneous edits', async () => {
    const c = await fixture(),
      { doctor } = await configured(c);
    await Promise.all([
      schedules.replace(c.actor, c.clinicId, doctor.id, {
        weeklySchedules: [hour(1, '09:00', '11:00')],
        breaks: [hour(1, '10:00', '10:30')],
      }),
      schedules.replace(c.actor, c.clinicId, doctor.id, {
        weeklySchedules: [hour(2, '13:00', '15:00')],
        breaks: [hour(2, '14:00', '14:30')],
      }),
    ]);
    const result = await schedules.get(c.actor, c.clinicId, doctor.id);
    expect(result.weeklySchedules[0]?.weekday).toBe(result.breaks[0]?.weekday);
    expect(result.weeklySchedules).toHaveLength(1);
    expect(result.breaks).toHaveLength(1);
  });

  it('combines current service overrides, breaks and real held/confirmed blockers with half-open boundaries', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c, {
        defaultSlotDurationMinutes: 60,
      });
    await catalog.replaceDoctorServices(c.actor, c.clinicId, doctor.id, {
      services: [{ serviceId: service.id, durationOverrideMinutes: 20 }],
    });
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour()],
      breaks: [hour(1, '09:20', '09:40')],
    });
    await writeAppointment(
      c,
      doctor.id,
      '2026-10-19T09:40:00.000Z',
      '2026-10-19T10:00:00.000Z',
      'HELD',
    );
    await writeAppointment(
      c,
      doctor.id,
      '2026-10-19T10:15:00.000Z',
      '2026-10-19T10:25:00.000Z',
    );
    await writeAppointment(
      c,
      doctor.id,
      '2026-10-19T09:00:00.000Z',
      '2026-10-19T09:20:00.000Z',
      'CANCELLED',
    );
    const result = availabilityResponseSchema.parse(
      await availability.get(c.actor, c.clinicId, {
        doctorId: doctor.id,
        serviceId: service.id,
        date: '2026-10-19',
      }),
    );
    expect(result.slots.map((slot) => slot.startLocalTime)).toEqual([
      '09:00',
      '10:40',
    ]);
    expect(result.slots.every((slot) => slot.durationMinutes === 20)).toBe(
      true,
    );
  });

  it('includes cross-midnight blockers before the requested clinic-local day and returns UTC timestamps', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c);
    await settings.update(c.actor, c.clinicId, { timezone: 'Asia/Kolkata' });
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour(1, '09:00', '10:00')],
      breaks: [],
    });
    await writeAppointment(
      c,
      doctor.id,
      '2026-10-25T18:15:00.000Z',
      '2026-10-26T04:00:00.000Z',
    );
    const result = await availability.get(c.actor, c.clinicId, {
      doctorId: doctor.id,
      serviceId: service.id,
      date: '2026-10-26',
    });
    expect(result.slots.map((slot) => slot.startLocalTime)).toEqual(['09:30']);
    expect(result.slots[0]?.startAt).toBe('2026-10-26T04:00:00.000Z');
  });

  it('skips nonexistent DST wall times while preserving actual appointment duration', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c);
    await settings.update(c.actor, c.clinicId, {
      timezone: 'America/New_York',
    });
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour(0, '01:00', '04:00')],
      breaks: [],
    });
    const dst = new FirebaseAvailabilityService(
      db,
      access,
      () => new Date('2026-03-07T08:00:00.000Z'),
    );
    const result = await dst.get(c.actor, c.clinicId, {
      doctorId: doctor.id,
      serviceId: service.id,
      date: '2026-03-08',
    });
    expect(result.slots.map((slot) => slot.startLocalTime)).toEqual([
      '01:00',
      '01:30',
      '03:00',
      '03:30',
    ]);
    expect(
      result.slots.every(
        (slot) => Date.parse(slot.endAt) - Date.parse(slot.startAt) === 1800000,
      ),
    ).toBe(true);
  });

  it('applies lead time, per-doctor horizon, custom-date exceptions and inactive service policy', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c, {
        bookingHorizonDays: 1,
        leadTimeMinutes: 1440,
      });
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour()],
      breaks: [],
    });
    await schedules.createException(c.actor, c.clinicId, doctor.id, {
      localDate: '2026-10-20',
      type: 'CUSTOM_HOURS',
      customStartLocalTime: '09:00',
      customEndLocalTime: '10:00',
    });
    const earliest = await availability.earliest(c.actor, c.clinicId, {
      serviceId: service.id,
      dateFrom: '2026-10-18',
    });
    expect(earliest.slots.map((slot) => slot.localDate)).toEqual([
      '2026-10-20',
      '2026-10-20',
    ]);
    expect(
      (
        await availability.get(c.actor, c.clinicId, {
          doctorId: doctor.id,
          date: '2026-10-21',
        })
      ).slots,
    ).toEqual([]);
    await catalog.updateService(c.actor, c.clinicId, service.id, {
      isActive: false,
    });
    expect(
      (
        await availability.earliest(c.actor, c.clinicId, {
          serviceId: service.id,
          dateFrom: '2026-10-19',
        })
      ).slots,
    ).toEqual([]);
  });

  it('caps earliest results at 20 and orders UTC time then doctor name across eligible doctors', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c, { name: 'Zulu doctor' });
    const second = await catalog.createDoctor(c.actor, c.clinicId, {
      name: 'Alpha doctor',
      scheduleMode: 'CUSTOM',
      serviceIds: [service.id],
    });
    await catalog.updateService(c.actor, c.clinicId, service.id, {
      durationMinutes: 5,
    });
    for (const id of [doctor.id, second.id])
      await schedules.replace(c.actor, c.clinicId, id, {
        weeklySchedules: [hour(1, '09:00', '18:00')],
        breaks: [],
      });
    const result = earliestAvailabilityResponseSchema.parse(
      await availability.earliest(c.actor, c.clinicId, {
        serviceId: service.id,
        dateFrom: '2026-10-01',
      }),
    );
    expect(result.slots).toHaveLength(20);
    expect(result.slots.slice(0, 4).map((slot) => slot.doctorName)).toEqual([
      'Alpha doctor',
      'Zulu doctor',
      'Alpha doctor',
      'Zulu doctor',
    ]);
    expect(result.slots[0]?.startAt).toBe('2026-10-19T09:00:00.000Z');
    expect(
      (
        await availability.earliest(c.actor, c.clinicId, {
          serviceId: service.id,
          doctorId: randomUUID(),
          dateFrom: '2026-10-19',
        })
      ).slots,
    ).toEqual([]);
  });

  it('discovers sparse real free dates with pagination and validates reschedule exclusion', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c, { bookingHorizonDays: 10 });
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour(1, '09:00', '10:00')],
      breaks: [],
    });
    expect(
      await availability.availableDates(c.actor, c.clinicId, {
        serviceId: service.id,
        limit: 1,
        offset: 0,
      }),
    ).toMatchObject({ dates: ['2026-10-19'], hasMore: true });
    expect(
      await availability.availableDates(c.actor, c.clinicId, {
        serviceId: service.id,
        limit: 1,
        offset: 1,
      }),
    ).toMatchObject({ dates: ['2026-10-26'], hasMore: false });
    const appointment = await writeAppointment(
      c,
      doctor.id,
      '2026-10-19T09:00:00.000Z',
      '2026-10-19T10:00:00.000Z',
    );
    expect(
      await availability.availableDates(c.actor, c.clinicId, {
        serviceId: service.id,
        limit: 1,
        offset: 0,
      }),
    ).toMatchObject({ dates: ['2026-10-26'], hasMore: false });
    expect(
      await availability.availableDates(c.actor, c.clinicId, {
        serviceId: service.id,
        limit: 1,
        offset: 0,
        excludeAppointmentId: appointment.id,
      }),
    ).toMatchObject({ dates: ['2026-10-19'], hasMore: true });
    await expect(
      availability.availableDates(c.actor, c.clinicId, {
        serviceId: service.id,
        limit: 1,
        offset: 0,
        excludeAppointmentId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('rejects foreign resources/contexts and unknown availability query fields', async () => {
    const c = await fixture(),
      foreign = await fixture(),
      { doctor, service } = await configured(c);
    await expect(
      schedules.get(c.actor, foreign.clinicId, doctor.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      availability.get(foreign.actor, foreign.clinicId, {
        doctorId: doctor.id,
        date: '2026-10-19',
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(
      availability.earliest(foreign.actor, foreign.clinicId, {
        serviceId: service.id,
        dateFrom: '2026-10-19',
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(
      availability.get(c.actor, c.clinicId, {
        doctorId: doctor.id,
        date: '2026-10-19',
        excludeAppointmentId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_AVAILABILITY_QUERY' });
    await expect(
      availability.get(c.actor, c.clinicId, {
        doctorId: doctor.id,
        date: '2026-02-30',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_AVAILABILITY_QUERY' });
    await db.doc(`clinics/${c.clinicId}/members/${c.uid}`).update({
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'SCHEDULE_READ', allowed: false }],
    });
    await expect(
      availability.get(c.actor, c.clinicId, {
        doctorId: doctor.id,
        date: '2026-10-19',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('supports more than 450 real overlap records inside a gated caller transaction', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c);
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour(1, '09:00', '10:00')],
      breaks: [],
    });
    for (let offset = 0; offset < 500; offset += 200) {
      const batch = db.batch();
      for (let index = offset; index < Math.min(500, offset + 200); index++) {
        const id = randomUUID();
        batch.create(db.doc(`clinics/${c.clinicId}/appointments/${id}`), {
          id,
          clinicId: c.clinicId,
          doctorId: doctor.id,
          startAt: '2026-10-19T09:00:00.000Z',
          endAt: '2026-10-19T10:00:00.000Z',
          status: 'HELD',
        });
      }
      await batch.commit();
    }
    const result = await conditionalTransaction(db, async (tx) => {
      await access.clinic(tx, c.actor, c.clinicId, ['SCHEDULE_READ']);
      const response = await availability.within(tx, c.clinicId, {
        doctorId: doctor.id,
        serviceId: service.id,
        date: '2026-10-19',
      });
      tx.update(db.doc(`clinics/${c.clinicId}`), {
        _availabilityObserved: randomUUID(),
      });
      return response;
    });
    expect(result.slots).toEqual([]);
  });

  it('invalidates an observed slot when a concurrent booking touches the clinic gate', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c);
    await schedules.replace(c.actor, c.clinicId, doctor.id, {
      weeklySchedules: [hour()],
      breaks: [],
    });
    const tx = new ConditionalTransaction(db);
    await access.clinic(tx, c.actor, c.clinicId, ['SCHEDULE_READ']);
    expect(
      (
        await availability.within(tx, c.clinicId, {
          doctorId: doctor.id,
          serviceId: service.id,
          date: '2026-10-19',
        })
      ).slots,
    ).toHaveLength(4);
    const effect = db.doc(`clinics/${c.clinicId}/auditLogs/${randomUUID()}`);
    tx.create(effect, { action: 'STALE_SLOT_MUST_NOT_COMMIT' });
    tx.update(db.doc(`clinics/${c.clinicId}`), { _observedSlot: randomUUID() });
    await writeAppointment(c, doctor.id);
    await expect(tx.commit()).rejects.toThrow();
    expect((await effect.get()).exists).toBe(false);
  });

  it('serves staff and self-service HTTP journeys while ignoring a client selector for another Doctor', async () => {
    const c = await fixture(),
      { doctor, service } = await configured(c);
    const app = createFirebaseApplication({
      access,
      catalog,
      scheduling: { schedules, availability },
      sessions: new AuthSessionService(db, provider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: async () => {
        await db.doc('_health/readiness').get();
      },
    });
    const headers = {
      Authorization: `Bearer ${c.token}`,
      'X-Clinic-Id': c.clinicId,
    };
    expect((await request(app).get('/api/v1/availability')).status).toBe(401);
    const replaced = await request(app)
      .put(`/api/v1/doctors/${doctor.id}/schedule`)
      .set(headers)
      .send({ scheduleMode: 'CUSTOM', weeklySchedules: [hour()], breaks: [] });
    expect(replaced.status).toBe(200);
    expect(doctorScheduleSchema.parse(replaced.body).doctorId).toBe(doctor.id);
    expect(
      (
        await request(app).get('/api/v1/availability').set(headers).query({
          doctorId: doctor.id,
          serviceId: service.id,
          date: '2026-10-19',
        })
      ).status,
    ).toBe(200);
    await own(c, doctor.id);
    const ownResult = await request(app)
      .get('/api/v1/doctor/me/schedule')
      .set(headers)
      .query({ doctorId: randomUUID() });
    expect(ownResult.status).toBe(200);
    expect(doctorScheduleSchema.parse(ownResult.body).doctorId).toBe(doctor.id);
    expect(
      (await request(app).get('/api/v1/doctor/me').set(headers)).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .put('/api/v1/doctor/me/schedule')
          .set(headers)
          .send({ weeklySchedules: [hour()], breaks: [] })
      ).status,
    ).toBe(200);
    const created = await request(app)
      .post('/api/v1/doctor/me/exceptions')
      .set(headers)
      .send({ localDate: '2026-10-20', type: 'CLOSED' });
    expect(created.status).toBe(201);
    const exception = doctorScheduleSchema.shape.exceptions.element.parse(
      created.body,
    );
    expect(
      (
        await request(app)
          .delete(`/api/v1/doctor/me/exceptions/${exception.id}`)
          .set(headers)
      ).status,
    ).toBe(204);
  });
});
