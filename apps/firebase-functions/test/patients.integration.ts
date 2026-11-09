import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { patientSummarySchema, patientDetailSchema } from '@clinic/contracts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from '../src/identity/auth-token-provider.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { FirebaseCatalogService } from '../src/catalog/catalog.service.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import {
  nativePatientSchema,
  patientPhoneKey,
  patientAppointmentRecordSchema,
  type PatientAppointmentRecord,
} from '../src/patients/patient-records.js';
import { createFirebaseApplication } from '../src/app.js';

if (
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9299'
)
  throw new Error('ISOLATED_EMULATORS_REQUIRED');
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `patients-${randomUUID()}`,
);
const db = getFirestore(firebase),
  auth = getAuth(firebase);
const access = new FirebaseAccessService(auth, db);
const entitlements = new FirebaseEntitlementService(db);
const fixedNow = new Date('2026-10-19T10:00:00.000Z');
const catalog = new FirebaseCatalogService(
  db,
  access,
  entitlements,
  () => fixedNow,
);
const patients = new FirebasePatientsService(db, access, () => fixedNow);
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
let syntheticPhoneSequence = 0;
const phone = () => '+1555' + String(++syntheticPhoneSequence).padStart(7, '0');
const input = (extra: Record<string, unknown> = {}) => ({
  name: 'Synthetic patient',
  whatsappE164: phone(),
  ...extra,
});
async function resources(c: Fixture, suffix = '') {
  const doctor = await catalog.createDoctor(c.actor, c.clinicId, {
    name: 'History doctor ' + suffix,
  });
  const service = await catalog.createService(c.actor, c.clinicId, {
    name: 'History service ' + suffix,
    durationMinutes: 30,
  });
  return { doctor, service };
}
async function historyRow(
  c: Fixture,
  patientId: string,
  doctorId: string,
  serviceId: string | null,
  extra: Partial<PatientAppointmentRecord> = {},
) {
  const id = randomUUID();
  const row = patientAppointmentRecordSchema.parse({
    id,
    clinicId: c.clinicId,
    patientId,
    doctorId,
    serviceId,
    bookingMode: 'TIME_SLOT',
    bookingReference: 'SYNTHETIC-' + id,
    startAt: '2026-10-19T09:00:00.000Z',
    endAt: '2026-10-19T09:30:00.000Z',
    status: 'CONFIRMED',
    tokenQueueEntryId: null,
    tokenQueueSessionId: null,
    ...extra,
  });
  await conditionalTransaction(db, async (tx) => {
    const gate = db.doc('clinics/' + c.clinicId);
    await tx.get(gate);
    tx.create(db.doc(gate.path + '/appointments/' + row.id), row);
    tx.update(gate, { _historyFence: randomUUID() });
  });
  return row;
}
async function tokenRow(
  c: Fixture,
  patientId: string,
  doctorId: string,
  serviceId: string | null,
  startsAt: string,
  endsAt: string,
  rawStart = startsAt,
) {
  const sessionId = randomUUID(),
    entryId = randomUUID(),
    id = randomUUID();
  const row = patientAppointmentRecordSchema.parse({
    id,
    clinicId: c.clinicId,
    patientId,
    doctorId,
    serviceId,
    bookingMode: 'TOKEN_QUEUE',
    bookingReference: 'SYNTHETIC-' + id,
    startAt: rawStart,
    endAt: new Date(Date.parse(rawStart) + 1800000).toISOString(),
    status: 'CONFIRMED',
    tokenQueueEntryId: entryId,
    tokenQueueSessionId: sessionId,
  });
  const batch = db.batch();
  batch.create(db.doc('clinics/' + c.clinicId + '/appointments/' + id), row);
  batch.create(
    db.doc('clinics/' + c.clinicId + '/tokenQueueSessions/' + sessionId),
    {
      id: sessionId,
      clinicId: c.clinicId,
      doctorId,
      localDate: startsAt.slice(0, 10),
      startsAt,
      endsAt,
      timezone: 'UTC',
      status: 'OPEN',
      closedAt: null,
      nextTokenNumber: 2,
      createdAt: at(),
      updatedAt: at(),
    },
  );
  batch.create(
    db.doc('clinics/' + c.clinicId + '/tokenQueueEntries/' + entryId),
    {
      id: entryId,
      clinicId: c.clinicId,
      appointmentId: id,
      queueSessionId: sessionId,
      tokenNumber: 1,
      status: 'WAITING',
      calledAt: null,
      completedAt: null,
      createdAt: at(),
      updatedAt: at(),
    },
  );
  batch.update(db.doc('clinics/' + c.clinicId), {
    _historyFence: randomUUID(),
  });
  await batch.commit();
  return { ...row, tokenQueueEntryId: entryId, tokenQueueSessionId: sessionId };
}
afterAll(async () => {
  vi.restoreAllMocks();
  for (const id of clinics) await db.recursiveDelete(db.doc('clinics/' + id));
  for (const uid of uids) {
    await auth.deleteUser(uid);
    await db.doc('users/' + uid).delete();
  }
  for (const sid of sids) await db.doc('authSessions/' + sid).delete();
  await db.terminate();
  await deleteApp(firebase);
});

describe('native patient directory and stored operational history', () => {
  it('creates a validated audited contact and exposes no clinical fields or fake history', async () => {
    const c = await fixture(),
      data = input({
        name: '  Configured patient  ',
        email: 'patient@example.invalid',
      });
    const result = patientSummarySchema.parse(
      await patients.create(c.actor, c.clinicId, data),
    );
    expect(result).toMatchObject({
      name: 'Configured patient',
      appointmentCount: 0,
      nextAppointmentAt: null,
      lastDoctor: null,
      status: 'ACTIVE',
    });
    const claim = await db
      .doc(
        'clinics/' +
          c.clinicId +
          '/patientPhones/' +
          patientPhoneKey(data.whatsappE164),
      )
      .get();
    expect(claim.data()).toEqual({
      clinicId: c.clinicId,
      patientId: result.id,
    });
    expect(claim.ref.path).not.toContain(data.whatsappE164);
    const detail = patientDetailSchema.parse(
      await patients.get(c.actor, c.clinicId, result.id),
    );
    expect(detail.upcomingAppointments).toEqual([]);
    expect(detail.previousAppointments).toEqual([]);
    expect(detail.conversationId).toBeNull();
    expect(detail).not.toHaveProperty('diagnosis');
    expect(detail).not.toHaveProperty('clinicalNotes');
    expect(
      (
        await db
          .collection('clinics/' + c.clinicId + '/auditLogs')
          .where('action', '==', 'PATIENT_CREATED')
          .get()
      ).size,
    ).toBe(1);
    for (const extra of [
      { diagnosis: 'not accepted' },
      { name: '' },
      { whatsappE164: '5551234' },
      { email: 'not-email' },
      { clinicId: randomUUID() },
    ])
      await expect(
        patients.create(c.actor, c.clinicId, input(extra)),
      ).rejects.toMatchObject({ code: 'INVALID_PATIENT_INPUT' });
  });

  it('allows one winner for concurrent duplicate creation and allows the same phone in separate clinics', async () => {
    const c = await fixture(),
      other = await fixture(),
      data = input();
    const results = await Promise.allSettled(
      Array.from({ length: 32 }, () =>
        patients.create(c.actor, c.clinicId, data),
      ),
    );
    const winners = results.filter((row) => row.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    const id = winners[0]?.value.id;
    for (const row of results)
      if (row.status === 'rejected')
        expect(row.reason).toMatchObject({
          status: 409,
          code: 'PATIENT_ALREADY_EXISTS',
          details: { patientId: id },
        });
    expect(
      (await db.collection('clinics/' + c.clinicId + '/patients').get()).size,
    ).toBe(1);
    expect(
      (
        await db
          .collection('clinics/' + c.clinicId + '/auditLogs')
          .where('action', '==', 'PATIENT_CREATED')
          .get()
      ).size,
    ).toBe(1);
    expect(
      (await patients.create(other.actor, other.clinicId, data)).id,
    ).not.toBe(id);
  });

  it('retains phone allocation and permitted history for removed patients while excluding them from lists', async () => {
    const c = await fixture(),
      data = input(),
      patient = await patients.create(c.actor, c.clinicId, data);
    await db
      .doc('clinics/' + c.clinicId + '/patients/' + patient.id)
      .update({ deletedAt: at(), status: 'BLOCKED' });
    expect(await patients.list(c.actor, c.clinicId)).toEqual([]);
    expect((await patients.get(c.actor, c.clinicId, patient.id)).status).toBe(
      'BLOCKED',
    );
    await expect(
      patients.create(c.actor, c.clinicId, data),
    ).rejects.toMatchObject({
      code: 'PATIENT_ALREADY_EXISTS',
      details: { patientId: patient.id },
    });
  });

  it('detects unclaimed duplicates and fails closed on missing or malformed phone claims', async () => {
    const c = await fixture(),
      data = input(),
      patient = await patients.create(c.actor, c.clinicId, data);
    const claim = db.doc(
      'clinics/' +
        c.clinicId +
        '/patientPhones/' +
        patientPhoneKey(data.whatsappE164),
    );
    await claim.delete();
    await expect(
      patients.create(c.actor, c.clinicId, data),
    ).rejects.toMatchObject({ code: 'PATIENT_ALREADY_EXISTS' });
    await claim.create({ clinicId: c.clinicId, patientId: randomUUID() });
    await expect(
      patients.create(c.actor, c.clinicId, data),
    ).rejects.toMatchObject({ code: 'PATIENT_IDENTITY_INCONSISTENT' });
    await claim.set({ clinicId: c.clinicId, patientId: 'invalid' });
    await expect(
      patients.create(c.actor, c.clinicId, data),
    ).rejects.toMatchObject({ code: 'PATIENT_IDENTITY_INCONSISTENT' });
    await claim.set({ clinicId: randomUUID(), patientId: patient.id });
    await expect(
      patients.create(c.actor, c.clinicId, data),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    expect(
      (await db.collection('clinics/' + c.clinicId + '/patients').get()).size,
    ).toBe(1);
  });

  it('searches name/email/phone substrings and orders timestamp ties deterministically', async () => {
    const c = await fixture();
    const first = await patients.create(
      c.actor,
      c.clinicId,
      input({ name: 'Alpha Contact', email: 'mixedCase@example.invalid' }),
    );
    const second = await patients.create(
      c.actor,
      c.clinicId,
      input({ name: 'Beta Contact' }),
    );
    expect(
      (await patients.list(c.actor, c.clinicId)).map((row) => row.id),
    ).toEqual([first.id, second.id].sort((a, b) => a.localeCompare(b)));
    expect(
      (await patients.list(c.actor, c.clinicId, { search: '  ALPHA ' })).map(
        (row) => row.id,
      ),
    ).toEqual([first.id]);
    expect(
      (await patients.list(c.actor, c.clinicId, { search: 'XEDca' })).map(
        (row) => row.id,
      ),
    ).toEqual([first.id]);
    expect(
      (
        await patients.list(c.actor, c.clinicId, {
          search: second.whatsappE164,
        })
      ).map((row) => row.id),
    ).toEqual([second.id]);
    await expect(
      patients.list(c.actor, c.clinicId, { search: 'x'.repeat(101) }),
    ).rejects.toMatchObject({ code: 'INVALID_PATIENT_QUERY' });
  });

  it('keeps the 250-result boundary and finds substring matches beyond the first ordered scan page', async () => {
    const c = await fixture(),
      ids: string[] = [];
    for (let offset = 0; offset < 300; offset += 100) {
      const batch = db.batch();
      for (let index = offset; index < offset + 100; index++) {
        const id = randomUUID(),
          whatsappE164 = phone();
        ids.push(id);
        const row = nativePatientSchema.parse({
          id,
          clinicId: c.clinicId,
          whatsappE164,
          name: index >= 270 ? 'Late Match' : 'Unrelated contact',
          email: null,
          status: 'ACTIVE',
          firstSeenAt: fixedNow.toISOString(),
          lastSeenAt: new Date(fixedNow.getTime() - index * 1000).toISOString(),
          createdAt: at(),
          updatedAt: at(),
          deletedAt: null,
        });
        batch.create(db.doc('clinics/' + c.clinicId + '/patients/' + id), row);
        batch.create(
          db.doc(
            'clinics/' +
              c.clinicId +
              '/patientPhones/' +
              patientPhoneKey(whatsappE164),
          ),
          { clinicId: c.clinicId, patientId: id },
        );
      }
      batch.update(db.doc('clinics/' + c.clinicId), {
        _patientFence: randomUUID(),
      });
      await batch.commit();
    }
    expect(
      (await patients.list(c.actor, c.clinicId)).map((row) => row.id),
    ).toEqual(ids.slice(0, 250));
    expect(
      (await patients.list(c.actor, c.clinicId, { search: 'late match' })).map(
        (row) => row.id,
      ),
    ).toEqual(ids.slice(270));
  });

  it('reads actual counts and distinguishes directory previews from end-based detail history', async () => {
    const c = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, input()),
      { doctor, service } = await resources(c);
    const inProgress = await historyRow(c, patient.id, doctor.id, service.id, {
      startAt: '2026-10-19T09:30:00.000Z',
      endAt: '2026-10-19T10:00:00.000Z',
    });
    const cancelled = await historyRow(c, patient.id, doctor.id, null, {
      startAt: '2026-10-19T12:00:00.000Z',
      endAt: '2026-10-19T12:30:00.000Z',
      status: 'CANCELLED',
    });
    const list = await patients.list(c.actor, c.clinicId);
    expect(list[0]).toMatchObject({
      appointmentCount: 2,
      lastAppointmentAt: inProgress.startAt,
      lastDoctor: { id: doctor.id },
      nextAppointmentAt: null,
    });
    const detail = await patients.get(c.actor, c.clinicId, patient.id);
    expect(detail.upcomingAppointments.map((row) => row.id)).toEqual([
      inProgress.id,
    ]);
    expect(detail.previousAppointments.map((row) => row.id)).toEqual([
      cancelled.id,
    ]);
    expect(detail.lastAppointmentAt).toBeNull();
    expect(detail.servicesUsed).toEqual([
      { id: service.id, name: service.name },
    ]);
  });

  it('returns at most 100 history rows but keeps the total count and current catalog names', async () => {
    const c = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, input()),
      current = await resources(c, 'current'),
      old = await resources(c, 'old');
    const batch = db.batch();
    for (let index = 0; index < 105; index++) {
      const id = randomUUID(),
        source = index < 5 ? old : current,
        startAt = new Date(
          Date.parse('2026-01-01T09:00:00Z') + index * 86400000,
        ).toISOString();
      batch.create(
        db.doc('clinics/' + c.clinicId + '/appointments/' + id),
        patientAppointmentRecordSchema.parse({
          id,
          clinicId: c.clinicId,
          patientId: patient.id,
          doctorId: source.doctor.id,
          serviceId: source.service.id,
          bookingMode: 'TIME_SLOT',
          bookingReference: 'SYNTHETIC-' + id,
          startAt,
          endAt: new Date(Date.parse(startAt) + 1800000).toISOString(),
          status: 'COMPLETED',
          tokenQueueEntryId: null,
          tokenQueueSessionId: null,
        }),
      );
    }
    batch.update(db.doc('clinics/' + c.clinicId), {
      _historyFence: randomUUID(),
    });
    await batch.commit();
    await catalog.updateDoctor(c.actor, c.clinicId, current.doctor.id, {
      name: 'Renamed configured doctor',
      isActive: false,
    });
    const result = await patients.get(c.actor, c.clinicId, patient.id);
    expect(result.appointmentCount).toBe(105);
    expect(result.previousAppointments).toHaveLength(100);
    expect(result.doctorsSeen).toEqual([
      { id: current.doctor.id, name: 'Renamed configured doctor' },
    ]);
    expect(result.servicesUsed).toEqual([
      { id: current.service.id, name: current.service.name },
    ]);
    expect(
      (await patients.list(c.actor, c.clinicId))[0]?.appointmentCount,
    ).toBe(105);
  });

  it('uses live queue session times and preserves raw appointment ordering for directory previews', async () => {
    const c = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, input()),
      { doctor, service } = await resources(c);
    const queued = await tokenRow(
      c,
      patient.id,
      doctor.id,
      service.id,
      '2026-10-19T08:00:00.000Z',
      '2026-10-19T12:00:00.000Z',
      '2026-10-19T10:30:00.000Z',
    );
    const timed = await historyRow(c, patient.id, doctor.id, service.id, {
      startAt: '2026-10-19T10:00:00.000Z',
      endAt: '2026-10-19T10:30:00.000Z',
    });
    expect(
      (await patients.list(c.actor, c.clinicId))[0]?.nextAppointmentAt,
    ).toBe(timed.startAt);
    const detail = await patients.get(c.actor, c.clinicId, patient.id);
    expect(detail.nextAppointmentAt).toBe('2026-10-19T08:00:00.000Z');
    expect(detail.upcomingAppointments[0]?.id).toBe(queued.id);
    const batch = db.batch();
    batch.update(
      db.doc(
        'clinics/' +
          c.clinicId +
          '/tokenQueueSessions/' +
          queued.tokenQueueSessionId,
      ),
      { endsAt: '2026-10-19T09:59:59.999Z' },
    );
    batch.update(db.doc('clinics/' + c.clinicId), {
      _queueFence: randomUUID(),
    });
    await batch.commit();
    expect(
      (
        await patients.get(c.actor, c.clinicId, patient.id)
      ).previousAppointments.map((row) => row.id),
    ).toContain(queued.id);
    expect(
      (await patients.list(c.actor, c.clinicId))[0]?.lastAppointmentAt,
    ).toBe('2026-10-19T08:00:00.000Z');
  });

  it('scans later queue preview pages instead of treating a full past page as no upcoming appointment', async () => {
    const c = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, input()),
      { doctor, service } = await resources(c);
    for (let index = 0; index < 51; index++) {
      const start = new Date(
        Date.parse('2026-07-01T08:00:00Z') + index * 86400000,
      ).toISOString();
      await tokenRow(
        c,
        patient.id,
        doctor.id,
        service.id,
        start,
        new Date(Date.parse(start) + 3600000).toISOString(),
      );
    }
    await tokenRow(
      c,
      patient.id,
      doctor.id,
      service.id,
      '2026-10-20T08:00:00.000Z',
      '2026-10-20T10:00:00.000Z',
    );
    const result = await patients.list(c.actor, c.clinicId);
    expect(result[0]).toMatchObject({
      appointmentCount: 52,
      nextAppointmentAt: '2026-10-20T08:00:00.000Z',
    });
  });

  it('resolves the latest actual conversation and rejects mismatched history/catalog/queue references', async () => {
    const c = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, input()),
      { doctor, service } = await resources(c);
    const older = randomUUID(),
      newer = randomUUID();
    for (const [id, updatedAt] of [
      [older, '2026-10-18T08:00:00.000Z'],
      [newer, '2026-10-19T08:00:00.000Z'],
    ] as const)
      await db
        .doc('clinics/' + c.clinicId + '/conversations/' + id)
        .create({ id, clinicId: c.clinicId, patientId: patient.id, updatedAt });
    expect(
      (await patients.get(c.actor, c.clinicId, patient.id)).conversationId,
    ).toBe(newer);
    const row = await tokenRow(
      c,
      patient.id,
      doctor.id,
      service.id,
      '2026-10-20T08:00:00.000Z',
      '2026-10-20T10:00:00.000Z',
    );
    const entry = db.doc(
      'clinics/' + c.clinicId + '/tokenQueueEntries/' + row.tokenQueueEntryId,
    );
    await entry.update({ appointmentId: randomUUID() });
    await expect(
      patients.get(c.actor, c.clinicId, patient.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await entry.update({ appointmentId: row.id });
    await db
      .doc('clinics/' + c.clinicId + '/doctors/' + doctor.id)
      .update({ clinicId: randomUUID() });
    await expect(
      patients.get(c.actor, c.clinicId, patient.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await db.doc('clinics/' + c.clinicId + '/doctors/' + doctor.id).delete();
    await expect(
      patients.get(c.actor, c.clinicId, patient.id),
    ).rejects.toMatchObject({ code: 'PATIENT_HISTORY_INCONSISTENT' });
  });

  it('enforces current tenant, permission and plan access on every patient operation', async () => {
    const c = await fixture(),
      other = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, input());
    await expect(
      patients.get(c.actor, other.clinicId, patient.id),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      patients.get(other.actor, other.clinicId, patient.id),
    ).rejects.toMatchObject({ code: 'PATIENT_NOT_FOUND' });
    await db.doc('clinics/' + c.clinicId + '/members/' + c.uid).update({
      role: 'RECEPTIONIST',
      overrides: [
        { permissionKey: 'PATIENT_READ', allowed: false },
        { permissionKey: 'PATIENT_WRITE', allowed: false },
      ],
    });
    await expect(patients.list(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      patients.create(c.actor, c.clinicId, input()),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await db
      .doc('clinics/' + other.clinicId)
      .update({ entitlementMode: 'RESTRICTED' });
    await expect(
      patients.create(other.actor, other.clinicId, input()),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('does not publish a patient, phone claim or success audit after membership revocation before commit', async () => {
    const c = await fixture(),
      original = access.clinic.bind(access);
    let revoked = false;
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (!revoked) {
          revoked = true;
          await db
            .doc('clinics/' + c.clinicId + '/members/' + c.uid)
            .update({ status: 'DISABLED' });
        }
        return result;
      });
    try {
      await expect(
        patients.create(c.actor, c.clinicId, input()),
      ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    } finally {
      spy.mockRestore();
    }
    for (const collection of ['patients', 'patientPhones', 'auditLogs'])
      expect(
        (await db.collection('clinics/' + c.clinicId + '/' + collection).get())
          .empty,
      ).toBe(true);
  });

  it('serves authenticated create/search/detail HTTP contracts and returns duplicate identity explicitly', async () => {
    const c = await fixture();
    const app = createFirebaseApplication({
      access,
      patients,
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
    expect((await request(app).get('/api/v1/patients')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/patients').set(headers)).body,
    ).toEqual([]);
    const data = input(),
      response = await request(app)
        .post('/api/v1/patients')
        .set(headers)
        .send(data);
    expect(response.status).toBe(201);
    const patient = patientSummarySchema.parse(response.body);
    const detail = await request(app)
      .get('/api/v1/patients/' + patient.id)
      .set(headers);
    expect(detail.status).toBe(200);
    expect(patientDetailSchema.parse(detail.body).appointmentCount).toBe(0);
    const duplicate = await request(app)
      .post('/api/v1/patients')
      .set(headers)
      .send(data);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({
      code: 'PATIENT_ALREADY_EXISTS',
      patientId: patient.id,
    });
    expect(
      (
        await request(app)
          .get('/api/v1/patients')
          .set(headers)
          .query({ search: data.whatsappE164 })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v1/patients')
          .set(headers)
          .query({ clinicId: randomUUID() })
      ).status,
    ).toBe(400);
  });
});
