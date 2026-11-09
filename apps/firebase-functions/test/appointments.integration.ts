import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { appointmentSchema } from '@clinic/contracts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebaseCatalogService } from '../src/catalog/catalog.service.js';
import { FirebaseScheduleService } from '../src/scheduling/schedule.service.js';
import { FirebaseAvailabilityService } from '../src/scheduling/availability.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { FirebaseAppointmentsService } from '../src/appointments/appointments.service.js';
import {
  FirebaseReminderPolicyService,
  reminderPolicyKey,
} from '../src/clinic/reminder-policy.service.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `appointments-${randomUUID()}`,
);
const db = getFirestore(firebase),
  auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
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
const patients = new FirebasePatientsService(db, access, () => fixedNow);
const policy = new FirebaseReminderPolicyService(db, entitlements, () =>
  fixedNow.getTime(),
);
const appointments = new FirebaseAppointmentsService(
  db,
  access,
  policy,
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

let sequence = 0;
async function configured() {
  const c = await fixture();
  const service = await catalog.createService(c.actor, c.clinicId, {
    name: 'Synthetic booking service',
    durationMinutes: 30,
    feeMinor: 35000,
  });
  const doctor = await catalog.createDoctor(c.actor, c.clinicId, {
    name: 'Synthetic booking doctor',
    scheduleMode: 'CUSTOM',
    serviceIds: [service.id],
  });
  await schedules.replace(c.actor, c.clinicId, doctor.id, {
    weeklySchedules: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      startLocalTime: '09:00',
      endLocalTime: '12:00',
    })),
    breaks: [],
  });
  const patient = await patients.create(c.actor, c.clinicId, {
    name: 'Synthetic booking patient',
    whatsappE164: '+1556' + String(++sequence).padStart(7, '0'),
  });
  const input = {
    patientId: patient.id,
    doctorId: doctor.id,
    serviceId: service.id,
    startAt: '2026-10-22T09:00:00.000Z',
  };
  return { ...c, patient, doctor, service, input };
}
const collection = (c: Fixture, name: string) =>
  db.collection(`clinics/${c.clinicId}/${name}`);
const reminderRows = async (c: Fixture, id: string) =>
  (
    await collection(c, 'reminders').where('appointmentId', '==', id).get()
  ).docs.map((doc) => ({
    key: doc.id,
    ...z
      .object({ status: z.string(), scheduledFor: z.string() })
      .parse(doc.data()),
  }));
async function change(
  c: Fixture,
  path: string,
  fields: Record<string, unknown>,
) {
  await conditionalTransaction(db, async (tx) => {
    const gate = db.doc(`clinics/${c.clinicId}`),
      ref = db.doc(`clinics/${c.clinicId}/${path}`);
    await tx.getAll(gate, ref);
    tx.update(ref, fields);
    tx.update(gate, { _appointmentTestFence: randomUUID() });
  });
}
async function linkOwn(c: Awaited<ReturnType<typeof configured>>) {
  await conditionalTransaction(db, async (tx) => {
    const gate = db.doc(`clinics/${c.clinicId}`),
      member = collection(c, 'members').doc(c.uid),
      doctor = collection(c, 'doctors').doc(c.doctor.id);
    await tx.getAll(gate, member, doctor);
    tx.update(member, { role: 'DOCTOR', doctorId: c.doctor.id, overrides: [] });
    tx.update(doctor, { userId: c.uid });
    tx.update(gate, { _linkFence: randomUUID() });
  });
}
afterAll(async () => {
  vi.restoreAllMocks();
  for (const id of clinics) {
    const jobs = await db
      .collection('appointmentNotificationJobs')
      .where('clinicId', '==', id)
      .get();
    for (const doc of jobs.docs) await doc.ref.delete();
    await db.recursiveDelete(db.doc(`clinics/${id}`));
  }
  for (const uid of uids) {
    await auth.deleteUser(uid);
    await db.doc(`users/${uid}`).delete();
  }
  for (const sid of sids) await db.doc(`authSessions/${sid}`).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('native appointment lifecycle', () => {
  it('creates a real CONFIRMED booking, snapshot, event, reference claim, audit and reminders together', async () => {
    const c = await configured();
    const result = appointmentSchema.parse(
      await appointments.create(c.actor, c.clinicId, {
        ...c.input,
        startAt: '2026-10-22T09:00:00Z',
      }),
    );
    expect(result).toMatchObject({
      status: 'CONFIRMED',
      feeMinor: 35000,
      currency: 'INR',
      source: 'ADMIN',
      createdByUserId: c.uid,
      startAt: c.input.startAt,
      endAt: '2026-10-22T09:30:00.000Z',
      patient: { id: c.patient.id },
      doctor: { id: c.doctor.id },
      service: { id: c.service.id },
      tokenQueue: null,
    });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      eventType: 'APPOINTMENT_CREATED',
      actorType: 'USER',
      actorUserId: c.uid,
    });
    expect(
      (
        await collection(c, 'appointmentReferences')
          .doc(result.bookingReference)
          .get()
      ).data(),
    ).toEqual({ clinicId: c.clinicId, appointmentId: result.id });
    expect((await reminderRows(c, result.id)).map((row) => row.status)).toEqual(
      ['SCHEDULED'],
    );
    expect(
      (
        await collection(c, 'auditLogs')
          .where('entityId', '==', result.id)
          .get()
      ).docs,
    ).toHaveLength(1);
    expect(
      (await patients.get(c.actor, c.clinicId, c.patient.id)).appointmentCount,
    ).toBe(1);
    expect(await appointments.get(c.actor, c.clinicId, result.id)).toEqual(
      result,
    );
    expect(
      (
        await availability.get(c.actor, c.clinicId, {
          doctorId: c.doctor.id,
          serviceId: c.service.id,
          date: '2026-10-22',
        })
      ).slots.map((row) => row.startAt),
    ).not.toContain(result.startAt);
  });

  it('rejects stale/off-grid/unavailable appointments and blocks HELD overlaps across midnight', async () => {
    const c = await configured();
    const existing = await appointments.create(c.actor, c.clinicId, c.input);
    for (const startAt of [
      c.input.startAt,
      '2026-10-22T09:05:00.000Z',
      '2026-10-22T08:30:00.000Z',
      '2026-10-18T09:00:00.000Z',
    ])
      await expect(
        appointments.create(c.actor, c.clinicId, { ...c.input, startAt }),
      ).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' });
    await change(c, 'appointments/' + existing.id, {
      status: 'HELD',
      startAt: '2026-10-21T23:30:00.000Z',
      endAt: '2026-10-22T09:15:00.000Z',
    });
    await expect(
      appointments.create(c.actor, c.clinicId, c.input),
    ).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' });
    expect((await collection(c, 'appointments').get()).size).toBe(1);
    expect((await collection(c, 'appointmentEvents').get()).size).toBe(1);
    const adjacent = await appointments.create(c.actor, c.clinicId, {
      ...c.input,
      startAt: '2026-10-22T09:30:00.000Z',
    });
    expect(adjacent.status).toBe('CONFIRMED');
  });

  it('allows one winner from 100 simultaneous requests through two independent Firestore clients', async () => {
    const c = await configured();
    const otherApp = initializeApp(
        { projectId: 'demo-clinic-firebase-backend' },
        `booking-other-${randomUUID()}`,
      ),
      otherDb = getFirestore(otherApp);
    const otherAccess = new FirebaseAccessService(getAuth(otherApp), otherDb);
    const other = new FirebaseAppointmentsService(
      otherDb,
      otherAccess,
      new FirebaseReminderPolicyService(
        otherDb,
        new FirebaseEntitlementService(otherDb),
        () => fixedNow.getTime(),
      ),
      () => fixedNow,
    );
    try {
      const results = await Promise.allSettled(
        Array.from({ length: 100 }, (_, i) =>
          (i % 2 ? appointments : other).create(c.actor, c.clinicId, c.input),
        ),
      );
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      for (const result of results.filter(
        (result) => result.status === 'rejected',
      ))
        expect(result.reason).toMatchObject({ code: 'SLOT_UNAVAILABLE' });
      expect((await collection(c, 'appointments').get()).size).toBe(1);
      expect((await collection(c, 'appointmentEvents').get()).size).toBe(1);
      expect((await collection(c, 'appointmentReferences').get()).size).toBe(1);
      expect((await collection(c, 'reminders').get()).size).toBe(1);
    } finally {
      await otherDb.terminate();
      await deleteApp(otherApp);
    }
  }, 90000);

  it('atomically moves the same ID, keeps quoted money and uses current duration when rebuilding reminders', async () => {
    const c = await configured(),
      before = await appointments.create(c.actor, c.clinicId, c.input);
    await catalog.updateService(c.actor, c.clinicId, c.service.id, {
      feeMinor: 99000,
      durationMinutes: 60,
    });
    const result = await appointments.reschedule(
      c.actor,
      c.clinicId,
      before.id,
      { startAt: '2026-10-23T10:00:00.000Z' },
    );
    expect(result).toMatchObject({
      id: before.id,
      bookingReference: before.bookingReference,
      startAt: '2026-10-23T10:00:00.000Z',
      endAt: '2026-10-23T11:00:00.000Z',
      feeMinor: 35000,
      currency: 'INR',
      timezone: before.timezone,
    });
    expect(
      result.events.find((row) => row.eventType === 'APPOINTMENT_RESCHEDULED')
        ?.metadata,
    ).toMatchObject({ fromStartAt: before.startAt, toStartAt: result.startAt });
    expect(
      (await reminderRows(c, before.id))
        .map((row) => [row.scheduledFor, row.status])
        .sort(),
    ).toEqual([
      ['2026-10-21T09:00:00.000Z', 'CANCELLED'],
      ['2026-10-22T10:00:00.000Z', 'SCHEDULED'],
    ]);
    const slots = await availability.get(c.actor, c.clinicId, {
      doctorId: c.doctor.id,
      serviceId: c.service.id,
      date: '2026-10-22',
    });
    expect(slots.slots.map((row) => row.startAt)).toContain(before.startAt);
  });

  it('leaves the old appointment, events, audits and reminders intact when destination is occupied', async () => {
    const c = await configured(),
      first = await appointments.create(c.actor, c.clinicId, c.input);
    await appointments.create(c.actor, c.clinicId, {
      ...c.input,
      startAt: '2026-10-23T09:00:00.000Z',
    });
    const reminders = await reminderRows(c, first.id),
      auditCount = (await collection(c, 'auditLogs').get()).size;
    await expect(
      appointments.reschedule(c.actor, c.clinicId, first.id, {
        startAt: '2026-10-23T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' });
    expect(await appointments.get(c.actor, c.clinicId, first.id)).toEqual(
      first,
    );
    expect(await reminderRows(c, first.id)).toEqual(reminders);
    expect((await collection(c, 'auditLogs').get()).size).toBe(auditCount);
  });

  it('arbitrates concurrent moves to one destination while preserving the loser and its reminders', async () => {
    const c = await configured(),
      first = await appointments.create(c.actor, c.clinicId, c.input),
      second = await appointments.create(c.actor, c.clinicId, {
        ...c.input,
        startAt: '2026-10-22T10:00:00.000Z',
      });
    const destination = '2026-10-23T09:00:00.000Z';
    const outcomes = await Promise.allSettled(
      [first, second].map((row) =>
        appointments.reschedule(c.actor, c.clinicId, row.id, {
          startAt: destination,
        }),
      ),
    );
    expect(outcomes.filter((row) => row.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(outcomes.find((row) => row.status === 'rejected')).toMatchObject({
      reason: { code: 'SLOT_UNAVAILABLE' },
    });
    const loser = outcomes[0]?.status === 'rejected' ? first : second;
    expect(await appointments.get(c.actor, c.clinicId, loser.id)).toEqual(
      loser,
    );
    expect(
      (await reminderRows(c, loser.id)).filter(
        (row) => row.status === 'SCHEDULED',
      ),
    ).toHaveLength(1);
  });

  it('cancels with an audited reason, cancels scheduled reminders and permits reuse of freed capacity', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    const result = await appointments.cancel(c.actor, c.clinicId, booked.id, {
      reason: 'Patient requested another date',
    });
    expect(result).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Patient requested another date',
      cancelledAt: fixedNow.toISOString(),
    });
    expect((await reminderRows(c, booked.id)).map((row) => row.status)).toEqual(
      ['CANCELLED'],
    );
    expect(
      (await appointments.create(c.actor, c.clinicId, c.input)).id,
    ).not.toBe(booked.id);
    await expect(
      appointments.cancel(c.actor, c.clinicId, booked.id, {}),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_TRANSITION' });
    await expect(
      appointments.reschedule(c.actor, c.clinicId, booked.id, {
        startAt: '2026-10-23T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_TRANSITION' });
  });

  it('enforces every state transition and keeps terminal states terminal without replaying events', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    await expect(
      appointments.transition(c.actor, c.clinicId, booked.id, 'CONFIRMED'),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_TRANSITION' });
    await change(c, 'appointments/' + booked.id, { status: 'HELD' });
    await expect(
      appointments.transition(c.actor, c.clinicId, booked.id, 'COMPLETED'),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_TRANSITION' });
    expect(
      (
        await appointments.transition(
          c.actor,
          c.clinicId,
          booked.id,
          'CONFIRMED',
        )
      ).status,
    ).toBe('CONFIRMED');
    const terminal = await Promise.allSettled(
      ['COMPLETED', 'NO_SHOW'].map((target) =>
        appointments.transition(
          c.actor,
          c.clinicId,
          booked.id,
          target as 'COMPLETED' | 'NO_SHOW',
        ),
      ),
    );
    expect(terminal.filter((row) => row.status === 'fulfilled')).toHaveLength(
      1,
    );
    const current = await appointments.get(c.actor, c.clinicId, booked.id);
    expect(['COMPLETED', 'NO_SHOW']).toContain(current.status);
    expect(current.events).toHaveLength(3);
    expect((await reminderRows(c, booked.id)).map((row) => row.status)).toEqual(
      ['CANCELLED'],
    );
  });

  it('preserves SENT reminders and rolls back a move if reminder references are corrupt', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    const rows = await reminderRows(c, booked.id),
      old = rows[0];
    if (!old) throw new Error('TEST_REMINDER_MISSING');
    await collection(c, 'reminders').doc(old.key).update({ status: 'SENT' });
    await appointments.reschedule(c.actor, c.clinicId, booked.id, {
      startAt: booked.startAt,
    });
    expect(
      (await collection(c, 'reminders').doc(old.key).get()).data()?.status,
    ).toBe('SENT');
    const before = await appointments.get(c.actor, c.clinicId, booked.id);
    const key = reminderPolicyKey(
      booked.id,
      '24_HOUR',
      '2026-10-22T09:00:00.000Z',
    );
    await collection(c, 'reminders').doc(key).create({
      clinicId: randomUUID(),
      appointmentId: booked.id,
      reminderType: '24_HOUR',
      scheduledFor: '2026-10-22T09:00:00.000Z',
      status: 'FAILED',
    });
    await expect(
      appointments.reschedule(c.actor, c.clinicId, booked.id, {
        startAt: '2026-10-23T09:00:00.000Z',
      }),
    ).rejects.toThrow('REMINDER_TENANT_MISMATCH');
    expect(await appointments.get(c.actor, c.clinicId, booked.id)).toEqual(
      before,
    );
  });

  it('fails explicitly on oversized reminder backlogs without partially cancelling the appointment', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    const batch = db.batch();
    for (let i = 0; i < 50; i++)
      batch.create(collection(c, 'reminders').doc(randomUUID()), {
        clinicId: c.clinicId,
        appointmentId: booked.id,
        reminderType: '24_HOUR',
        scheduledFor: '2026-10-21T09:00:00.000Z',
        status: 'SCHEDULED',
      });
    await batch.commit();
    await expect(
      appointments.cancel(c.actor, c.clinicId, booked.id, {}),
    ).rejects.toMatchObject({ code: 'REMINDER_RECONCILIATION_REQUIRED' });
    expect(
      (await appointments.get(c.actor, c.clinicId, booked.id)).status,
    ).toBe('CONFIRMED');
    expect(
      (await reminderRows(c, booked.id)).every(
        (row) => row.status === 'SCHEDULED',
      ),
    ).toBe(true);
  });

  it('rechecks membership and live booking configuration before publishing any dependent writes', async () => {
    for (const revoke of ['member', 'schedule', 'patient'] as const) {
      const c = await configured();
      const original = policy.prepare.bind(policy);
      let changed = false;
      const spy = vi
        .spyOn(policy, 'prepare')
        .mockImplementation(async (...args) => {
          const result = await original(...args);
          if (!changed) {
            changed = true;
            if (revoke === 'member')
              await change(c, 'members/' + c.uid, { status: 'DISABLED' });
            else if (revoke === 'schedule')
              await schedules.replace(c.actor, c.clinicId, c.doctor.id, {
                weeklySchedules: [],
                breaks: [],
              });
            else
              await change(c, 'patients/' + c.patient.id, {
                deletedAt: fixedNow.toISOString(),
              });
          }
          return result;
        });
      try {
        await expect(
          appointments.create(c.actor, c.clinicId, c.input),
        ).rejects.toMatchObject({
          code:
            revoke === 'member'
              ? 'TENANT_MISMATCH'
              : revoke === 'schedule'
                ? 'SLOT_UNAVAILABLE'
                : 'RESOURCE_NOT_FOUND',
        });
      } finally {
        spy.mockRestore();
      }
      for (const name of [
        'appointments',
        'appointmentEvents',
        'appointmentReferences',
        'reminders',
      ])
        expect((await collection(c, name).get()).empty).toBe(true);
    }
  });

  it('denies tenant crossover, scoped references, inactive/deleted resources, RBAC and absent plan features', async () => {
    const c = await configured(),
      other = await fixture(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    await expect(
      appointments.get(other.actor, c.clinicId, booked.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      appointments.get(c.actor, other.clinicId, booked.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      appointments.create(c.actor, c.clinicId, {
        ...c.input,
        patientId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await change(c, 'patients/' + c.patient.id, { status: 'BLOCKED' });
    await expect(
      appointments.create(c.actor, c.clinicId, {
        ...c.input,
        startAt: '2026-10-23T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await change(c, 'patients/' + c.patient.id, { status: 'ACTIVE' });
    await change(c, 'members/' + c.uid, {
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'APPOINTMENT_WRITE', allowed: false }],
    });
    await expect(
      appointments.cancel(c.actor, c.clinicId, booked.id, {}),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await change(c, 'members/' + c.uid, { role: 'OWNER', overrides: [] });
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(
      appointments.get(c.actor, c.clinicId, booked.id),
    ).rejects.toMatchObject({
      status: 403,
      code: 'CLINIC_SUBSCRIPTION_INACTIVE',
    });
  });

  it('rejects forged identity/price/state fields, invalid query shapes and missing resources', async () => {
    const c = await configured();
    for (const extra of [
      { clinicId: randomUUID() },
      { feeMinor: 1 },
      { status: 'HELD' },
      { source: 'WHATSAPP_BOT' },
      { symptoms: 'forbidden' },
    ])
      await expect(
        appointments.create(c.actor, c.clinicId, { ...c.input, ...extra }),
      ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_INPUT' });
    for (const query of [
      { limit: ['2'] },
      { limit: 101 },
      { dateFrom: '2026-02-30' },
      { dateFrom: '2026-10-22', dateTo: '2026-10-20' },
      { search: 'x' },
      { clinicId: c.clinicId },
    ])
      await expect(
        appointments.list(c.actor, c.clinicId, query),
      ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_INPUT' });
    await expect(
      appointments.get(c.actor, c.clinicId, randomUUID()),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    await expect(
      appointments.get(c.actor, c.clinicId, 'bad'),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_INPUT' });
  });

  it('uses clinic-local dates for booking and filtering, including a DST change', async () => {
    const c = await configured();
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ timezone: 'America/New_York' });
    const result = await appointments.create(c.actor, c.clinicId, {
      ...c.input,
      startAt: '2026-11-01T14:00:00.000Z',
    });
    expect(result.timezone).toBe('America/New_York');
    expect(result.endAt).toBe('2026-11-01T14:30:00.000Z');
    expect(
      (
        await appointments.list(c.actor, c.clinicId, {
          dateFrom: '2026-11-01',
          dateTo: '2026-11-01',
        })
      ).map((row) => row.id),
    ).toEqual([result.id]);
    expect(
      await appointments.list(c.actor, c.clinicId, { dateFrom: '2026-11-02' }),
    ).toEqual([]);
  });

  it('returns paged ordered data, current retained names and literal substring search beyond the first scan page', async () => {
    const c = await configured(),
      first = await appointments.create(c.actor, c.clinicId, c.input);
    const stored = (
      await collection(c, 'appointments').doc(first.id).get()
    ).data();
    const batch = db.batch();
    for (let i = 0; i < 105; i++) {
      const id = randomUUID(),
        startAt = new Date(
          Date.parse('2026-10-23T09:00:00.000Z') + i * 3600000,
        ).toISOString();
      batch.create(collection(c, 'appointments').doc(id), {
        ...stored,
        id,
        startAt,
        endAt: new Date(Date.parse(startAt) + 1800000).toISOString(),
        bookingReference: `SCAN-${String(i).padStart(3, '0')}`,
        status: 'COMPLETED',
      });
    }
    await batch.commit();
    expect(
      (await appointments.list(c.actor, c.clinicId, { limit: '2' })).map(
        (row) => row.id,
      )[0],
    ).toBe(first.id);
    expect(
      await appointments.list(c.actor, c.clinicId, {
        cursor: first.id,
        limit: 100,
      }),
    ).toHaveLength(100);
    const found = await appointments.list(c.actor, c.clinicId, {
      search: 'scan-104',
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.bookingReference).toBe('SCAN-104');
    await catalog.updateDoctor(c.actor, c.clinicId, c.doctor.id, {
      name: 'Renamed retained doctor',
      isActive: false,
    });
    expect(
      (await appointments.get(c.actor, c.clinicId, first.id)).doctor.name,
    ).toBe('Renamed retained doctor');
    expect(
      await appointments.list(c.actor, c.clinicId, {
        search: 'SYNTHETIC BOOKING PATIENT',
        status: 'CONFIRMED',
      }),
    ).toHaveLength(1);
  });

  it('uses dedicated queue actions and atomically cancels a linked current entry with its appointment', async () => {
    const c = await configured();
    await catalog.bookingMode(c.actor, c.clinicId, c.doctor.id, {
      bookingMode: 'TOKEN_QUEUE',
    });
    await expect(
      appointments.create(c.actor, c.clinicId, c.input),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_ACTION_REQUIRED' });
    await catalog.bookingMode(c.actor, c.clinicId, c.doctor.id, {
      bookingMode: 'TIME_SLOT',
    });
    const booked = await appointments.create(c.actor, c.clinicId, c.input);
    const entryId = randomUUID(),
      sessionId = randomUUID();
    await collection(c, 'tokenQueueSessions').doc(sessionId).create({
      id: sessionId,
      clinicId: c.clinicId,
      doctorId: c.doctor.id,
      localDate: '2026-10-23',
      startsAt: '2026-10-23T09:00:00.000Z',
      endsAt: '2026-10-23T12:00:00.000Z',
      timezone: 'UTC',
      status: 'OPEN',
    });
    await collection(c, 'tokenQueueEntries').doc(entryId).create({
      id: entryId,
      clinicId: c.clinicId,
      appointmentId: booked.id,
      queueSessionId: sessionId,
      tokenNumber: 4,
      status: 'CURRENT',
      calledAt: fixedNow.toISOString(),
      completedAt: null,
    });
    await change(c, 'appointments/' + booked.id, {
      bookingMode: 'TOKEN_QUEUE',
      tokenQueueEntryId: entryId,
      tokenQueueSessionId: sessionId,
    });
    expect(
      (
        await appointments.list(c.actor, c.clinicId, {
          dateFrom: '2026-10-23',
          dateTo: '2026-10-23',
        })
      ).map((row) => row.id),
    ).toEqual([booked.id]);
    expect(
      await appointments.list(c.actor, c.clinicId, {
        dateFrom: '2026-10-22',
        dateTo: '2026-10-22',
      }),
    ).toEqual([]);
    await expect(
      appointments.transition(c.actor, c.clinicId, booked.id, 'COMPLETED'),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_ACTION_REQUIRED' });
    await expect(
      appointments.reschedule(c.actor, c.clinicId, booked.id, {
        startAt: '2026-10-23T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_ACTION_REQUIRED' });
    const cancelled = await appointments.cancel(
      c.actor,
      c.clinicId,
      booked.id,
      { reason: 'Queue cancellation' },
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.tokenQueue?.status).toBe('CANCELLED');
    expect(
      (await collection(c, 'tokenQueueEntries').doc(entryId).get()).data(),
    ).toMatchObject({
      status: 'CANCELLED',
      completedAt: fixedNow.toISOString(),
    });
    expect(
      (
        await collection(c, 'auditLogs')
          .where('action', '==', 'TOKEN_QUEUE_ENTRY_CANCELLED')
          .get()
      ).size,
    ).toBe(1);
    expect((await reminderRows(c, booked.id)).map((row) => row.status)).toEqual(
      ['CANCELLED'],
    );
  });

  it('fails closed on missing or foreign referenced records and event scope', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    await change(c, 'doctors/' + c.doctor.id, { clinicId: randomUUID() });
    await expect(
      appointments.get(c.actor, c.clinicId, booked.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await change(c, 'doctors/' + c.doctor.id, { clinicId: c.clinicId });
    const event = booked.events[0];
    if (!event) throw new Error('TEST_EVENT_REQUIRED');
    await change(c, 'appointmentEvents/' + event.id, {
      clinicId: randomUUID(),
    });
    await expect(
      appointments.cancel(c.actor, c.clinicId, booked.id, {}),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    expect(
      (await collection(c, 'appointments').doc(booked.id).get()).data()?.status,
    ).toBe('CONFIRMED');
    await collection(c, 'patients').doc(c.patient.id).delete();
    await expect(
      appointments.get(c.actor, c.clinicId, booked.id),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_REFERENCES_INCONSISTENT' });
  });

  it('serves authenticated create/list/get/move/cancel/terminal HTTP journeys', async () => {
    const c = await configured();
    const app = createFirebaseApplication({
      access,
      appointments,
      sessions: new AuthSessionService(db, provider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: async () => {
        await db.doc('_health/readiness').get();
      },
    });
    const headers = {
      Authorization: 'Bearer ' + c.token,
      'X-Clinic-Id': c.clinicId,
    };
    expect(
      (await request(app).post('/api/v1/appointments').send(c.input)).status,
    ).toBe(401);
    const response = await request(app)
      .post('/api/v1/appointments')
      .set(headers)
      .send(c.input);
    expect(response.status).toBe(201);
    const result = appointmentSchema.parse(response.body);
    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${result.id}/complete`)
          .set(headers)
          .send({ clinicId: randomUUID() })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get('/api/v1/appointments/' + result.id)
          .set(headers)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v1/appointments')
          .set(headers)
          .query({ limit: '1' })
      ).body,
    ).toHaveLength(1);
    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${result.id}/reschedule`)
          .set(headers)
          .send({ startAt: '2026-10-23T09:00:00.000Z' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${result.id}/cancel`)
          .set(headers)
          .send({})
      ).status,
    ).toBe(201);
    const other = appointmentSchema.parse(
      (
        await request(app)
          .post('/api/v1/appointments')
          .set(headers)
          .send(c.input)
      ).body,
    );
    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${other.id}/complete`)
          .set(headers)
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${other.id}/no-show`)
          .set(headers)
      ).status,
    ).toBe(409);
  });
});

describe('Doctor own appointments', () => {
  it('derives own list from current linkage, rejects selectors/cursors and never grants staff access', async () => {
    const c = await configured(),
      mine = await appointments.create(c.actor, c.clinicId, c.input);
    const second = await catalog.createDoctor(c.actor, c.clinicId, {
      name: 'Other booking doctor',
      scheduleMode: 'CUSTOM',
      serviceIds: [c.service.id],
    });
    await schedules.replace(c.actor, c.clinicId, second.id, {
      weeklySchedules: [
        { weekday: 4, startLocalTime: '09:00', endLocalTime: '12:00' },
      ],
      breaks: [],
    });
    const theirs = await appointments.create(c.actor, c.clinicId, {
      ...c.input,
      doctorId: second.id,
    });
    await expect(
      appointments.listOwn(c.actor, c.clinicId),
    ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
    await linkOwn(c);
    expect(
      (await appointments.listOwn(c.actor, c.clinicId)).map((row) => row.id),
    ).toEqual([mine.id]);
    await expect(
      appointments.listOwn(c.actor, c.clinicId, { doctorId: second.id }),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_INPUT' });
    await expect(
      appointments.listOwn(c.actor, c.clinicId, { cursor: theirs.id }),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    await expect(
      appointments.transitionOwn(c.actor, c.clinicId, theirs.id, {
        status: 'COMPLETED',
      }),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    await expect(appointments.list(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      appointments.cancel(c.actor, c.clinicId, mine.id, {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(
      (await collection(c, 'appointments').doc(theirs.id).get()).data()?.status,
    ).toBe('CONFIRMED');
    await change(c, 'members/' + c.uid, {
      overrides: [
        { permissionKey: 'APPOINTMENT_READ', allowed: true },
        { permissionKey: 'APPOINTMENT_WRITE', allowed: true },
      ],
    });
    expect(
      (await appointments.listOwn(c.actor, c.clinicId)).map((row) => row.id),
    ).toEqual([mine.id]);
    await expect(
      appointments.transitionOwn(c.actor, c.clinicId, theirs.id, {
        status: 'COMPLETED',
      }),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
  });

  it('completes/no-shows owned appointments with reminders, audit and terminal-state fencing', async () => {
    const c = await configured(),
      first = await appointments.create(c.actor, c.clinicId, c.input),
      second = await appointments.create(c.actor, c.clinicId, {
        ...c.input,
        startAt: '2026-10-22T10:00:00.000Z',
      });
    await linkOwn(c);
    for (const [booked, status] of [
      [first, 'COMPLETED'],
      [second, 'NO_SHOW'],
    ] as const) {
      const result = await appointments.transitionOwn(
        c.actor,
        c.clinicId,
        booked.id,
        { status },
      );
      expect(result.status).toBe(status);
      expect(
        result.events.find((row) => row.eventType === `APPOINTMENT_${status}`),
      ).toMatchObject({ actorType: 'USER', actorUserId: c.uid });
      expect(
        (await reminderRows(c, booked.id)).map((row) => row.status),
      ).toEqual(['CANCELLED']);
      expect(
        (
          await collection(c, 'auditLogs')
            .where('entityId', '==', booked.id)
            .get()
        ).size,
      ).toBe(2);
      await expect(
        appointments.transitionOwn(c.actor, c.clinicId, booked.id, { status }),
      ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_TRANSITION' });
    }
    expect(
      (
        await appointments.listOwn(c.actor, c.clinicId, {
          status: 'COMPLETED',
          limit: '1',
          dateFrom: '2026-10-22',
          dateTo: '2026-10-22',
        })
      ).map((row) => row.id),
    ).toEqual([first.id]);
    for (const input of [
      { status: 'CONFIRMED' },
      { status: 'CANCELLED' },
      { status: 'COMPLETED', doctorId: c.doctor.id },
      { status: 'NO_SHOW', clinicId: c.clinicId },
    ])
      await expect(
        appointments.transitionOwn(c.actor, c.clinicId, first.id, input),
      ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_INPUT' });
  });

  it('invalidates a mutation if Doctor linkage changes before commit without altering appointment/reminders', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input),
      before = await reminderRows(c, booked.id);
    await linkOwn(c);
    const original = policy.prepare.bind(policy);
    let unlinked = false;
    const spy = vi
      .spyOn(policy, 'prepare')
      .mockImplementation(async (...args) => {
        const plan = await original(...args);
        if (!unlinked) {
          unlinked = true;
          await change(c, 'doctors/' + c.doctor.id, { userId: null });
        }
        return plan;
      });
    try {
      await expect(
        appointments.transitionOwn(c.actor, c.clinicId, booked.id, {
          status: 'COMPLETED',
        }),
      ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
    } finally {
      spy.mockRestore();
    }
    expect(
      (await collection(c, 'appointments').doc(booked.id).get()).data()?.status,
    ).toBe('CONFIRMED');
    expect(
      (
        await collection(c, 'appointmentEvents')
          .where('appointmentId', '==', booked.id)
          .get()
      ).size,
    ).toBe(1);
    expect(await reminderRows(c, booked.id)).toEqual(before);
  });

  it('denies foreign clinics, inactive profiles and missing appointment entitlements', async () => {
    const c = await configured(),
      other = await fixture();
    await linkOwn(c);
    await expect(
      appointments.listOwn(c.actor, other.clinicId),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await change(c, 'doctors/' + c.doctor.id, { isActive: false });
    await expect(
      appointments.listOwn(c.actor, c.clinicId),
    ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
    await change(c, 'doctors/' + c.doctor.id, { isActive: true });
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(
      appointments.listOwn(c.actor, c.clinicId),
    ).rejects.toMatchObject({ code: 'CLINIC_SUBSCRIPTION_INACTIVE' });
  });

  it('keeps owned token appointments behind dedicated queue transitions', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    await change(c, 'appointments/' + booked.id, {
      bookingMode: 'TOKEN_QUEUE',
    });
    await linkOwn(c);
    await expect(
      appointments.transitionOwn(c.actor, c.clinicId, booked.id, {
        status: 'COMPLETED',
      }),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_ACTION_REQUIRED' });
    expect(
      (await appointments.listOwn(c.actor, c.clinicId)).map((row) => row.id),
    ).toEqual([booked.id]);
  });

  it('serves own HTTP routes without allowing patient/Doctor identity injection or staff writes', async () => {
    const c = await configured(),
      booked = await appointments.create(c.actor, c.clinicId, c.input);
    await linkOwn(c);
    const app = createFirebaseApplication({
      access,
      appointments,
      sessions: new AuthSessionService(db, provider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: async () => {
        await db.doc('_health/readiness').get();
      },
    });
    const headers = {
      Authorization: 'Bearer ' + c.token,
      'X-Clinic-Id': c.clinicId,
    };
    expect(
      (await request(app).get('/api/v1/doctor/me/appointments')).status,
    ).toBe(401);
    const listed = await request(app)
      .get('/api/v1/doctor/me/appointments')
      .set(headers)
      .query({ limit: '1' });
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect(
      (
        await request(app)
          .get('/api/v1/doctor/me/appointments')
          .set(headers)
          .query({ doctorId: randomUUID() })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${booked.id}/complete`)
          .set(headers)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/doctor/me/appointments/${booked.id}/transition`)
          .set(headers)
          .send({ status: 'COMPLETED', patientId: c.patient.id })
      ).status,
    ).toBe(400);
    const finished = await request(app)
      .post(`/api/v1/doctor/me/appointments/${booked.id}/transition`)
      .set(headers)
      .send({ status: 'COMPLETED' });
    expect(finished.status).toBe(201);
    expect(appointmentSchema.parse(finished.body).status).toBe('COMPLETED');
  });
});
