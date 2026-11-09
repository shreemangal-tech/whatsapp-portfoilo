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
import { createFirebaseApplication } from '../src/app.js';
import { FirebaseAppointmentsService } from '../src/appointments/appointments.service.js';
import { FirebaseReminderPolicyService } from '../src/clinic/reminder-policy.service.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { FirebaseTokenQueueService } from '../src/token-queue/token-queue.service.js';
import { FirebaseClinicSettingsService } from '../src/clinic/clinic-settings.service.js';
import {
  tokenQueueSessionSchema,
  tokenQueueSnapshotSchema,
} from '@clinic/contracts';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `token-queue-${randomUUID()}`,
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
const queue = new FirebaseTokenQueueService(
  db,
  access,
  appointments,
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
async function configured(durationMinutes = 30, endLocalTime = '12:00') {
  const c = await fixture();
  const service = await catalog.createService(c.actor, c.clinicId, {
    name: 'Synthetic queue service',
    durationMinutes,
    feeMinor: 42000,
  });
  const doctor = await catalog.createDoctor(c.actor, c.clinicId, {
    name: 'Synthetic queue Doctor',
    scheduleMode: 'CUSTOM',
    serviceIds: [service.id],
  });
  await schedules.replace(c.actor, c.clinicId, doctor.id, {
    weeklySchedules: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      startLocalTime: '09:00',
      endLocalTime,
    })),
    breaks: [],
  });
  await catalog.bookingMode(c.actor, c.clinicId, doctor.id, {
    bookingMode: 'TOKEN_QUEUE',
  });
  const patient = await patients.create(c.actor, c.clinicId, {
    name: 'Synthetic queue patient',
    whatsappE164: '+1557' + String(++sequence).padStart(7, '0'),
  });
  const localDate = '2026-10-22';
  const session = (
    await queue.list(c.actor, c.clinicId, { doctorId: doctor.id, localDate })
  )[0];
  if (!session) throw new Error('TEST_SESSION_REQUIRED');
  return {
    ...c,
    service,
    doctor,
    patient,
    session,
    localDate,
    input: {
      patientId: patient.id,
      serviceId: service.id,
      queueSessionId: session.id,
    },
  };
}
const col = (c: Fixture, name: string) =>
  db.collection(`clinics/${c.clinicId}/${name}`);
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
    tx.update(gate, { _queueTestFence: randomUUID() });
  });
}
async function own(c: Awaited<ReturnType<typeof configured>>) {
  await conditionalTransaction(db, async (tx) => {
    const gate = db.doc(`clinics/${c.clinicId}`),
      member = col(c, 'members').doc(c.uid),
      doctor = col(c, 'doctors').doc(c.doctor.id);
    await tx.getAll(gate, member, doctor);
    tx.update(member, { role: 'DOCTOR', doctorId: c.doctor.id });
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
}, 30000);

describe('native token queues', () => {
  it('materializes stable configured sessions, preserves closed/counter history and isolates clinics', async () => {
    const c = await configured(),
      other = await fixture();
    expect(z.uuid().parse(c.session.id)).toBe(c.session.id);
    expect(tokenQueueSessionSchema.parse(c.session)).toMatchObject({
      status: 'OPEN',
      nextTokenNumber: 1,
      startsAt: '2026-10-22T09:00:00.000Z',
      endsAt: '2026-10-22T12:00:00.000Z',
    });
    const rows = await Promise.all(
      Array.from({ length: 12 }, () =>
        queue.list(c.actor, c.clinicId, {
          doctorId: c.doctor.id,
          localDate: c.localDate,
        }),
      ),
    );
    expect(new Set(rows.flatMap((row) => row.map((s) => s.id))).size).toBe(1);
    expect((await col(c, 'tokenQueueSessions').get()).size).toBe(1);
    await queue.close(c.actor, c.clinicId, c.session.id);
    expect(
      (
        await queue.list(c.actor, c.clinicId, {
          doctorId: c.doctor.id,
          localDate: c.localDate,
        })
      )[0]?.status,
    ).toBe('CLOSED');
    await expect(
      queue.list(other.actor, c.clinicId, {
        doctorId: c.doctor.id,
        localDate: c.localDate,
      }),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await schedules.createException(c.actor, c.clinicId, c.doctor.id, {
      localDate: c.localDate,
      type: 'CLOSED',
    });
    expect(
      await queue.list(c.actor, c.clinicId, {
        doctorId: c.doctor.id,
        localDate: c.localDate,
      }),
    ).toEqual([]);
    expect((await col(c, 'tokenQueueSessions').get()).size).toBe(1);
  });

  it('uses custom working ranges, breaks and real current capacity', async () => {
    const c = await configured();
    await schedules.replace(c.actor, c.clinicId, c.doctor.id, {
      weeklySchedules: [
        { weekday: 4, startLocalTime: '09:00', endLocalTime: '12:00' },
      ],
      breaks: [{ weekday: 4, startLocalTime: '09:00', endLocalTime: '10:00' }],
    });
    const available = await queue.available(c.actor, c.clinicId, {
      doctorId: c.doctor.id,
      patientId: c.patient.id,
      serviceId: c.service.id,
      localDate: c.localDate,
    });
    expect(available.sessions[0]).toMatchObject({
      id: c.session.id,
      available: true,
      startsAt: c.session.startsAt,
    });
    const booked = await queue.book(c.actor, c.clinicId, c.input);
    expect(
      (await appointments.get(c.actor, c.clinicId, booked.appointmentId))
        .startAt,
    ).toBe('2026-10-22T10:00:00.000Z');
    await schedules.createException(c.actor, c.clinicId, c.doctor.id, {
      localDate: c.localDate,
      type: 'CUSTOM_HOURS',
      customStartLocalTime: '14:00',
      customEndLocalTime: '15:00',
    });
    await expect(
      queue.book(c.actor, c.clinicId, c.input),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE' });
    const replacement = await queue.list(c.actor, c.clinicId, {
      doctorId: c.doctor.id,
      localDate: c.localDate,
    });
    expect(replacement[0]?.id).not.toBe(c.session.id);
    expect((await col(c, 'tokenQueueSessions').get()).size).toBe(2);
  });

  it('derives inherited clinic ranges in clinic timezone without replacing historical sessions', async () => {
    const c = await configured(),
      settings = new FirebaseClinicSettingsService(db, access);
    await settings.update(c.actor, c.clinicId, { timezone: 'Asia/Kolkata' });
    await settings.replaceHours(c.actor, c.clinicId, {
      openingHours: [
        { weekday: 4, startLocalTime: '10:00', endLocalTime: '12:00' },
      ],
    });
    await catalog.updateDoctor(c.actor, c.clinicId, c.doctor.id, {
      scheduleMode: 'INHERIT_CLINIC',
    });
    const session = (
      await queue.list(c.actor, c.clinicId, {
        doctorId: c.doctor.id,
        localDate: c.localDate,
      })
    )[0];
    if (!session) throw new Error('TEST_SESSION_REQUIRED');
    expect(session.startsAt).toBe('2026-10-22T04:30:00.000Z');
    expect(session.timezone).toBe('Asia/Kolkata');
    expect(session.id).not.toBe(c.session.id);
    const booked = await queue.book(c.actor, c.clinicId, {
      ...c.input,
      queueSessionId: session.id,
    });
    expect(
      (await appointments.get(c.actor, c.clinicId, booked.appointmentId))
        .startAt,
    ).toBe(session.startsAt);
    expect((await col(c, 'tokenQueueSessions').get()).size).toBe(2);
  });

  it('allocates real appointments/entries/fees/events/audits and anchors reminders/history to the session', async () => {
    const c = await configured(),
      first = await queue.book(c.actor, c.clinicId, c.input),
      second = await queue.book(c.actor, c.clinicId, c.input);
    expect(first.entry).toMatchObject({
      status: 'WAITING',
      tokenNumber: 1,
      calledAt: null,
      completedAt: null,
    });
    expect(second.entry.tokenNumber).toBe(2);
    expect(second.session.nextTokenNumber).toBe(3);
    const appt = appointmentSchema.parse(
      await appointments.get(c.actor, c.clinicId, second.appointmentId),
    );
    expect(appt).toMatchObject({
      bookingMode: 'TOKEN_QUEUE',
      feeMinor: 42000,
      status: 'CONFIRMED',
      startAt: '2026-10-22T09:30:00.000Z',
      tokenQueue: {
        tokenNumber: 2,
        session: { startsAt: '2026-10-22T09:00:00.000Z' },
      },
    });
    const reminders = (
      await col(c, 'reminders')
        .where('appointmentId', '==', second.appointmentId)
        .get()
    ).docs;
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.data().scheduledFor).toBe('2026-10-21T09:00:00.000Z');
    const history = await patients.get(c.actor, c.clinicId, c.patient.id);
    expect(history.appointmentCount).toBe(2);
    expect(
      history.upcomingAppointments
        .map((row) => row.tokenQueue?.tokenNumber)
        .sort(),
    ).toEqual([1, 2]);
    expect(
      (
        await col(c, 'auditLogs')
          .where('action', '==', 'TOKEN_QUEUE_ALLOCATED')
          .get()
      ).size,
    ).toBe(2);
    const snapshot = tokenQueueSnapshotSchema.parse(
      await queue.snapshot(c.actor, c.clinicId, c.session.id),
    );
    expect(snapshot.waitingCount).toBe(2);
    expect(snapshot.current).toBeNull();
    expect(snapshot.nextWaitingTokenNumber).toBe(1);
  });

  it('caches only within one attempt, protects copies, rejects post-write reads and refreshes after gate changes', async () => {
    const c = await configured();
    let attempts = 0;
    const raw = {
      doctorId: c.doctor.id,
      serviceId: c.service.id,
      date: c.localDate,
    };
    const count = await conditionalTransaction(db, async (tx) => {
      attempts++;
      await access.clinic(tx, c.actor, c.clinicId, ['APPOINTMENT_WRITE']);
      const first = await appointments.capacityWithin(tx, c.clinicId, raw),
        length = first.slots.length;
      first.slots.length = 0;
      expect(
        (await appointments.capacityWithin(tx, c.clinicId, raw)).slots,
      ).toHaveLength(length);
      if (attempts === 1) {
        await queue.book(c.actor, c.clinicId, c.input);
        expect(
          (await appointments.capacityWithin(tx, c.clinicId, raw)).slots,
        ).toHaveLength(length);
      }
      tx.update(db.doc(`clinics/${c.clinicId}`), {
        _capacityTestFence: randomUUID(),
      });
      await expect(
        appointments.capacityWithin(tx, c.clinicId, raw),
      ).rejects.toThrow('TRANSACTION_READ_AFTER_WRITE');
      return length;
    });
    expect(attempts).toBe(2);
    expect(count).toBe(5);
  });

  it('allocates 100 distinct tokens/capacity intervals across independent clients under contention', async () => {
    const c = await configured(5, '18:00');
    const otherApp = initializeApp(
        { projectId: 'demo-clinic-firebase-backend' },
        `queue-client-${randomUUID()}`,
      ),
      otherDb = getFirestore(otherApp),
      otherAccess = new FirebaseAccessService(getAuth(otherApp), otherDb);
    const otherAppointments = new FirebaseAppointmentsService(
      otherDb,
      otherAccess,
      new FirebaseReminderPolicyService(
        otherDb,
        new FirebaseEntitlementService(otherDb),
        () => fixedNow.getTime(),
      ),
      () => fixedNow,
    );
    const other = new FirebaseTokenQueueService(
      otherDb,
      otherAccess,
      otherAppointments,
      () => fixedNow,
    );
    try {
      const results = await Promise.allSettled(
        Array.from({ length: 100 }, (_, i) =>
          (i % 2 ? queue : other).book(c.actor, c.clinicId, c.input),
        ),
      );
      const rejected = results.filter((row) => row.status === 'rejected');
      expect(rejected.map((row) => String(row.reason))).toEqual([]);
      const booked = results.flatMap((row) =>
        row.status === 'fulfilled' ? [row.value] : [],
      );
      expect(booked).toHaveLength(100);
      expect(
        booked.map((row) => row.entry.tokenNumber).sort((a, b) => a - b),
      ).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
      expect((await col(c, 'appointments').get()).size).toBe(100);
      expect((await col(c, 'tokenQueueEntries').get()).size).toBe(100);
      const slots = (
        await col(c, 'appointments').orderBy('startAt').get()
      ).docs.map((doc) => doc.data());
      for (let i = 1; i < slots.length; i++)
        expect(Date.parse(String(slots[i]?.startAt))).toBeGreaterThanOrEqual(
          Date.parse(String(slots[i - 1]?.endAt)),
        );
      expect(
        (await col(c, 'tokenQueueSessions').doc(c.session.id).get()).data()
          ?.nextTokenNumber,
      ).toBe(101);
      expect((await col(c, 'appointmentEvents').get()).size).toBe(100);
      expect((await col(c, 'appointmentReferences').get()).size).toBe(100);
    } finally {
      await otherDb.terminate();
      await deleteApp(otherApp);
    }
  }, 180000);

  it('does not consume token numbers on full/stale capacity and terminal cancellations free only capacity', async () => {
    const c = await configured(60, '11:00');
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        queue.book(c.actor, c.clinicId, c.input),
      ),
    );
    const booked = results.flatMap((row) =>
      row.status === 'fulfilled' ? [row.value] : [],
    );
    expect(booked).toHaveLength(2);
    for (const result of results.filter((row) => row.status === 'rejected'))
      expect(result.reason).toMatchObject({
        code: 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
      });
    const first = booked[0];
    if (!first) throw new Error('TEST_BOOKING_REQUIRED');
    await appointments.cancel(c.actor, c.clinicId, first.appointmentId, {});
    const next = await queue.book(c.actor, c.clinicId, c.input);
    expect(next.entry.tokenNumber).toBe(3);
    expect(
      (
        await queue.available(c.actor, c.clinicId, {
          doctorId: c.doctor.id,
          patientId: c.patient.id,
          serviceId: c.service.id,
          localDate: c.localDate,
        })
      ).sessions[0]?.available,
    ).toBe(false);
  });

  it('makes concurrent call-first idempotent and stale advances cannot finish the next patient', async () => {
    const c = await configured(),
      first = await queue.book(c.actor, c.clinicId, c.input),
      second = await queue.book(c.actor, c.clinicId, c.input);
    const calls = await Promise.all(
      Array.from({ length: 12 }, () =>
        queue.callFirst(c.actor, c.clinicId, c.session.id),
      ),
    );
    expect(new Set(calls.map((row) => row?.id))).toEqual(
      new Set([first.entry.id]),
    );
    expect(
      (
        await col(c, 'appointmentEvents')
          .where('eventType', '==', 'TOKEN_QUEUE_CALLED')
          .get()
      ).size,
    ).toBe(1);
    const advanced = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        queue.advance(
          c.actor,
          c.clinicId,
          c.session.id,
          { expectedCurrentEntryId: first.entry.id },
          'COMPLETED',
        ),
      ),
    );
    expect(advanced.filter((row) => row.status === 'fulfilled')).toHaveLength(
      1,
    );
    for (const failed of advanced.filter((row) => row.status === 'rejected'))
      expect(failed.reason).toMatchObject({
        code: 'TOKEN_QUEUE_CURRENT_CHANGED',
      });
    const snapshot = await queue.snapshot(c.actor, c.clinicId, c.session.id);
    expect(snapshot.current?.id).toBe(second.entry.id);
    expect(snapshot.entries[0]?.status).toBe('COMPLETED');
    expect(
      (await appointments.get(c.actor, c.clinicId, first.appointmentId)).status,
    ).toBe('COMPLETED');
    expect(
      (
        await col(c, 'reminders')
          .where('appointmentId', '==', first.appointmentId)
          .get()
      ).docs.every((doc) => doc.data().status === 'CANCELLED'),
    ).toBe(true);
    expect(
      (
        await queue.advance(
          c.actor,
          c.clinicId,
          c.session.id,
          { expectedCurrentEntryId: second.entry.id },
          'NO_SHOW',
        )
      ).current,
    ).toBeNull();
    expect(
      (await appointments.get(c.actor, c.clinicId, second.appointmentId))
        .status,
    ).toBe('NO_SHOW');
  });

  it('will not close active queues, retains closed state and rejects further allocation/actions', async () => {
    const c = await configured(),
      booked = await queue.book(c.actor, c.clinicId, c.input);
    await expect(
      queue.close(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_HAS_ACTIVE_ENTRIES' });
    await appointments.cancel(c.actor, c.clinicId, booked.appointmentId, {});
    expect((await queue.close(c.actor, c.clinicId, c.session.id)).status).toBe(
      'CLOSED',
    );
    await expect(
      queue.book(c.actor, c.clinicId, c.input),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_CLOSED' });
    await expect(
      queue.callFirst(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_CLOSED' });
    await expect(
      queue.close(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_CLOSED' });
    expect(
      (
        await queue.list(c.actor, c.clinicId, {
          doctorId: c.doctor.id,
          localDate: c.localDate,
        })
      )[0]?.status,
    ).toBe('CLOSED');
  });

  it('rejects malformed/spoofed input, scoped references, RBAC, inactive plans and inconsistent counters', async () => {
    const c = await configured(),
      other = await fixture();
    await expect(
      queue.snapshot(other.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      queue.book(c.actor, c.clinicId, { ...c.input, tokenNumber: 4 }),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN_QUEUE_INPUT' });
    await expect(
      queue.list(c.actor, c.clinicId, {
        doctorId: c.doctor.id,
        localDate: '2026-02-30',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN_QUEUE_INPUT' });
    await expect(
      queue.book(c.actor, c.clinicId, {
        ...c.input,
        queueSessionId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' });
    await queue.book(c.actor, c.clinicId, c.input);
    await change(c, 'tokenQueueSessions/' + c.session.id, {
      nextTokenNumber: 1,
    });
    await expect(
      queue.book(c.actor, c.clinicId, c.input),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_INCONSISTENT' });
    await change(c, 'members/' + c.uid, {
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'APPOINTMENT_WRITE', allowed: false }],
    });
    await expect(
      queue.book(c.actor, c.clinicId, c.input),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await db
      .doc(`clinics/${c.clinicId}`)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(
      queue.snapshot(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'CLINIC_SUBSCRIPTION_INACTIVE' });
  });

  it('rolls back allocation/counter/reminders when authorization or current schedule changes before commit', async () => {
    for (const operation of ['member', 'schedule'] as const) {
      const c = await configured(),
        original = appointments.prepareCreation.bind(appointments);
      let changed = false;
      const spy = vi
        .spyOn(appointments, 'prepareCreation')
        .mockImplementation(async (...args) => {
          const plan = await original(...args);
          if (!changed) {
            changed = true;
            if (operation === 'member')
              await change(c, 'members/' + c.uid, { status: 'DISABLED' });
            else
              await schedules.createException(
                c.actor,
                c.clinicId,
                c.doctor.id,
                { localDate: c.localDate, type: 'CLOSED' },
              );
          }
          return plan;
        });
      try {
        await expect(
          queue.book(c.actor, c.clinicId, c.input),
        ).rejects.toMatchObject({
          code:
            operation === 'member'
              ? 'TENANT_MISMATCH'
              : 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
        });
      } finally {
        spy.mockRestore();
      }
      for (const name of [
        'appointments',
        'tokenQueueEntries',
        'appointmentEvents',
        'reminders',
      ])
        expect((await col(c, name).get()).empty).toBe(true);
      expect(
        (await col(c, 'tokenQueueSessions').doc(c.session.id).get()).data()
          ?.nextTokenNumber,
      ).toBe(1);
    }
  });

  it('keeps Doctor queue scope derived from current linkage and fences revoked linkage on advance', async () => {
    const c = await configured(),
      booked = await queue.book(c.actor, c.clinicId, c.input),
      foreign = await configured();
    const secondDoctor = await catalog.createDoctor(c.actor, c.clinicId, {
      name: 'Other queue Doctor',
      scheduleMode: 'CUSTOM',
      serviceIds: [c.service.id],
    });
    await schedules.replace(c.actor, c.clinicId, secondDoctor.id, {
      weeklySchedules: [
        { weekday: 4, startLocalTime: '09:00', endLocalTime: '12:00' },
      ],
      breaks: [],
    });
    await catalog.bookingMode(c.actor, c.clinicId, secondDoctor.id, {
      bookingMode: 'TOKEN_QUEUE',
    });
    const secondSession = (
      await queue.list(c.actor, c.clinicId, {
        doctorId: secondDoctor.id,
        localDate: c.localDate,
      })
    )[0];
    if (!secondSession) throw new Error('TEST_SESSION_REQUIRED');
    await own(c);
    await expect(
      queue.snapshot(c.actor, c.clinicId, secondSession.id, true),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' });
    await expect(
      queue.close(c.actor, c.clinicId, secondSession.id, true),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' });
    expect(
      (
        await queue.list(c.actor, c.clinicId, { localDate: c.localDate }, true)
      )[0]?.id,
    ).toBe(c.session.id);
    await expect(
      queue.list(
        c.actor,
        c.clinicId,
        { localDate: c.localDate, doctorId: foreign.doctor.id },
        true,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN_QUEUE_INPUT' });
    await expect(
      queue.snapshot(c.actor, foreign.clinicId, foreign.session.id, true),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      queue.snapshot(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(
      (await queue.callFirst(c.actor, c.clinicId, c.session.id, true))?.id,
    ).toBe(booked.entry.id);
    const original = appointments.prepareMutation.bind(appointments);
    let unlinked = false;
    const spy = vi
      .spyOn(appointments, 'prepareMutation')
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
        queue.advance(
          c.actor,
          c.clinicId,
          c.session.id,
          { expectedCurrentEntryId: booked.entry.id },
          'COMPLETED',
          true,
        ),
      ).rejects.toMatchObject({ code: 'DOCTOR_PROFILE_ACCESS_DENIED' });
    } finally {
      spy.mockRestore();
    }
    expect(
      (await col(c, 'tokenQueueEntries').doc(booked.entry.id).get()).data()
        ?.status,
    ).toBe('CURRENT');
    expect(
      (await col(c, 'appointments').doc(booked.appointmentId).get()).data()
        ?.status,
    ).toBe('CONFIRMED');
  });

  it('fails closed on foreign entry relations and multiple CURRENT entries', async () => {
    const c = await configured(),
      first = await queue.book(c.actor, c.clinicId, c.input),
      second = await queue.book(c.actor, c.clinicId, c.input);
    await change(c, 'tokenQueueEntries/' + first.entry.id, {
      clinicId: randomUUID(),
    });
    await expect(
      queue.snapshot(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await change(c, 'tokenQueueEntries/' + first.entry.id, {
      clinicId: c.clinicId,
      status: 'CURRENT',
    });
    await change(c, 'tokenQueueEntries/' + second.entry.id, {
      status: 'CURRENT',
    });
    await expect(
      queue.callFirst(c.actor, c.clinicId, c.session.id),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_INCONSISTENT' });
    await change(c, 'tokenQueueEntries/' + second.entry.id, {
      status: 'WAITING',
      appointmentId: randomUUID(),
    });
    await expect(
      queue.advance(
        c.actor,
        c.clinicId,
        c.session.id,
        { expectedCurrentEntryId: first.entry.id },
        'COMPLETED',
      ),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    expect(
      (await col(c, 'appointments').doc(first.appointmentId).get()).data()
        ?.status,
    ).toBe('CONFIRMED');
  });

  it('serves staff and Doctor authenticated queue HTTP journeys using stored state', async () => {
    const c = await configured();
    const app = createFirebaseApplication({
      access,
      appointments,
      tokenQueue: queue,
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
      (await request(app).get('/api/v1/token-queue/sessions')).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/v1/token-queue/sessions')
          .set(headers)
          .query({ doctorId: c.doctor.id, localDate: c.localDate })
      ).status,
    ).toBe(200);
    const booked = await request(app)
      .post('/api/v1/token-queue/bookings')
      .set(headers)
      .send(c.input);
    expect(booked.status).toBe(201);
    await own(c);
    const prefix = '/api/v1/doctor/me/queue/' + c.session.id;
    expect(
      (
        await request(app)
          .get('/api/v1/doctor/me/queue')
          .set(headers)
          .query({ localDate: c.localDate })
      ).status,
    ).toBe(200);
    expect((await request(app).get(prefix).set(headers)).status).toBe(200);
    expect(
      (
        await request(app)
          .post(prefix + '/call-first')
          .set(headers)
      ).status,
    ).toBe(201);
    const entry = (
      await queue.snapshot(c.actor, c.clinicId, c.session.id, true)
    ).current;
    if (!entry) throw new Error('TEST_CURRENT_REQUIRED');
    expect(
      (
        await request(app)
          .post(prefix + '/no-show-next')
          .set(headers)
          .send({ expectedCurrentEntryId: entry.id })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(prefix + '/close')
          .set(headers)
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(prefix + '/call-first')
          .set(headers)
          .send({ doctorId: c.doctor.id })
      ).status,
    ).toBe(400);
  });
});
