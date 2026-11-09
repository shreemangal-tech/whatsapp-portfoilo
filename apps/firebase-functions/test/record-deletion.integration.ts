import { randomUUID } from 'node:crypto';
import { afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { deletionPreviewSchema, planFeatureKeyValues } from '@clinic/contracts';
import { conditionalTransaction } from '@clinic/firestore';
import { FirebaseSubscriptionService } from '../src/billing/subscription.service.js';
import { setup as patientSetup } from './helpers/patient-appointment-fixture.js';
import {
  db,
  access,
  auth,
  fixture,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { FirebaseRecordDeletion } from '../src/record-deletion/record-deletion.service.js';
import { FirebaseTeamService } from '../src/team/team.service.js';
import { FirebasePlanService } from '../src/billing/plan.service.js';
import { StaffIdentityService } from '../src/identity/staff-identity.service.js';
import { FirebaseUidIdentityProvider } from '../src/identity/firebase-identity-provider.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';

const plansOwned = new Set<string>(),
  identitiesOwned = new Set<string>();
afterAll(async () => {
  for (const id of plansOwned) {
    const plan = await db.doc('plans/' + id).get();
    const code: unknown = plan.data()?.code;
    if (typeof code === 'string') await db.doc('planCodes/' + code).delete();
    await plan.ref.delete();
    const audit = await db
      .collection('platformAuditLogs')
      .where('entityId', '==', id)
      .get();
    await Promise.all(audit.docs.map((doc) => doc.ref.delete()));
  }
  await Promise.all(
    [...identitiesOwned].map((uid) =>
      db.doc('staffIdentityJobs/' + uid).delete(),
    ),
  );
});
async function setup(queue = false) {
  const s = await patientSetup(queue);
  await s.root.update({ ownerUids: [s.c.uid], whatsappStatus: null });
  const team = new FirebaseTeamService(
    db,
    access,
    s.entitlements,
    new StaffIdentityService(db, new FirebaseUidIdentityProvider(auth)),
  );
  const plans = new FirebasePlanService(db, access);
  const removal = new FirebaseRecordDeletion(
    db,
    access,
    s.catalog,
    team,
    plans,
    s.now,
  );
  const patients = await s.col('patients').get(),
    patient = patients.docs[0];
  if (!patient) throw new Error('TEST_PATIENT_REQUIRED');
  return { ...s, team, platformPlans: plans, removal, pid: patient.id };
}
async function platformOwner() {
  const who = await fixture();
  await db
    .doc('users/' + who.uid)
    .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  who.actor = await access.authenticate('Bearer ' + who.token);
  return who;
}
describe('retained scoped and platform record removal lifecycle', () => {
  it('archives/restores a patient without deleting operational history', async () => {
    const s = await setup();
    expect(await s.removal.list(s.c.actor, s.c.clinicId, 'patients')).toEqual([
      { id: s.pid, name: '+14155550101', archived: false },
    ]);
    const preview = deletionPreviewSchema.parse(
      await s.removal.preview(s.c.actor, s.c.clinicId, 'patients', s.pid),
    );
    expect(preview.relatedRecords).toMatchObject({
      appointments: 0,
      activeAppointments: 0,
      messages: 1,
      pendingMessages: 0,
      conversations: 1,
    });
    expect(
      await s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, false),
    ).toEqual({ id: s.pid, resource: 'patients', operation: 'archive' });
    expect(await s.removal.list(s.c.actor, s.c.clinicId, 'patients')).toEqual(
      [],
    );
    expect(
      (
        await s.removal.list(s.c.actor, s.c.clinicId, 'patients', {
          archived: 'true',
        })
      )[0],
    ).toMatchObject({ id: s.pid, archived: true });
    await s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, true);
    expect(
      (await s.col('patients').doc(s.pid).get()).data()?.deletedAt,
    ).toBeNull();
    expect((await s.col('messages').get()).size).toBe(1);
  });
  it('blocks patient archive with active appointments and preserves its state', async () => {
    const s = await setup();
    await s.book();
    expect(
      (await s.removal.preview(s.c.actor, s.c.clinicId, 'patients', s.pid))
        .relatedRecords.activeAppointments,
    ).toBe(1);
    await expect(
      s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, false),
    ).rejects.toMatchObject({ status: 409, code: 'DELETION_BLOCKED' });
    expect(
      (await s.col('patients').doc(s.pid).get()).data()?.deletedAt,
    ).toBeNull();
  });
  it('blocks pending sends after an appointment cancellation', async () => {
    const s = await setup(),
      appointment = await s.book();
    await s.appointments.cancel(s.c.actor, s.c.clinicId, appointment.id, {});
    const preview = await s.removal.preview(
      s.c.actor,
      s.c.clinicId,
      'patients',
      s.pid,
    );
    expect(preview.relatedRecords.activeAppointments).toBe(0);
    expect(preview.relatedRecords.pendingMessages).toBeGreaterThan(0);
    await expect(
      s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, false),
    ).rejects.toMatchObject({ code: 'DELETION_BLOCKED' });
  });
  it.each(['doctors', 'services'] as const)(
    'reuses %s lifecycle while preserving history',
    async (resource) => {
      const s = await setup(),
        id = resource === 'doctors' ? s.doctor.id : s.service.id;
      await s.book();
      await s.removal.change(s.c.actor, s.c.clinicId, resource, id, false);
      expect((await s.col(resource).doc(id).get()).data()?.isActive).toBe(
        false,
      );
      expect(
        (await s.removal.preview(s.c.actor, s.c.clinicId, resource, id))
          .permanentAllowed,
      ).toBe(false);
      await s.removal.change(s.c.actor, s.c.clinicId, resource, id, true);
      expect((await s.col(resource).doc(id).get()).data()?.isActive).toBe(true);
      expect((await s.col('appointments').get()).size).toBe(1);
    },
  );
  it('allows a current platform owner to manage a scoped foreign clinic', async () => {
    const s = await setup(),
      owner = await platformOwner();
    expect(
      (await s.removal.preview(owner.actor, s.c.clinicId, 'patients', s.pid))
        .id,
    ).toBe(s.pid);
    expect(
      (
        await s.removal.list(
          owner.actor,
          '',
          'patients',
          { clinicId: s.c.clinicId },
          true,
        )
      )[0]?.id,
    ).toBe(s.pid);
    await s.removal.change(
      owner.actor,
      '',
      'doctors',
      s.doctor.id,
      false,
      { clinicId: s.c.clinicId },
      {},
      true,
    );
    expect(
      (await s.col('doctors').doc(s.doctor.id).get()).data()?.isActive,
    ).toBe(false);
    await expect(
      s.removal.list(
        s.c.actor,
        '',
        'patients',
        { clinicId: s.c.clinicId },
        true,
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('requires explicit platform tenant scope and protects owner memberships', async () => {
    const s = await setup(),
      owner = await platformOwner();
    await expect(
      s.removal.list(owner.actor, '', 'patients', {}, true),
    ).rejects.toMatchObject({ code: 'CLINIC_SCOPE_REQUIRED' });
    const member = await db
      .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
      .get();
    const id: unknown = member.data()?.id;
    await expect(
      s.removal.preview(s.c.actor, s.c.clinicId, 'staff', id),
    ).rejects.toMatchObject({ status: 404 });
    expect(await s.removal.list(s.c.actor, s.c.clinicId, 'staff')).toEqual([]);
  });
  it('uses the existing staff mutation and identity recovery on restore', async () => {
    const s = await setup(),
      who = await fixture('RECEPTIONIST'),
      id = randomUUID();
    identitiesOwned.add(who.uid);
    await db.doc(`clinics/${s.c.clinicId}/members/${who.uid}`).create({
      id,
      userId: who.uid,
      role: 'RECEPTIONIST',
      status: 'ACTIVE',
      overrides: [],
      doctorId: null,
      createdAt: s.now().toISOString(),
    });
    await s.removal.change(s.c.actor, s.c.clinicId, 'staff', id, false);
    expect(
      (await s.removal.preview(s.c.actor, s.c.clinicId, 'staff', id)).archived,
    ).toBe(true);
    await s.removal.change(s.c.actor, s.c.clinicId, 'staff', id, true);
    expect(
      (await db.doc(`clinics/${s.c.clinicId}/members/${who.uid}`).get()).data()
        ?.status,
    ).toBe('ACTIVE');
  });
  it('archives and restores a clinic without silently reactivating it', async () => {
    const s = await setup(),
      owner = await platformOwner();
    await s.removal.change(
      owner.actor,
      '',
      'clinics',
      s.c.clinicId,
      false,
      {},
      {},
      true,
    );
    expect((await s.root.get()).data()).toMatchObject({ status: 'INACTIVE' });
    await expect(
      s.removal.list(s.c.actor, s.c.clinicId, 'patients'),
    ).rejects.toMatchObject({ status: 403 });
    await s.removal.change(
      owner.actor,
      '',
      'clinics',
      s.c.clinicId,
      true,
      {},
      {},
      true,
    );
    expect((await s.root.get()).data()).toMatchObject({
      status: 'INACTIVE',
      deletedAt: null,
    });
  });
  it('archives a plan through its immutable lifecycle', async () => {
    const s = await setup(),
      owner = await platformOwner();
    const plan = await s.platformPlans.create(owner.actor, {
      code: 'REMOVE_' + randomUUID().replaceAll('-', '_'),
      name: 'Synthetic removal plan',
      priceMinor: 100,
      currency: 'INR',
      doctorLimit: 1,
      receptionistLimit: 1,
      features: [],
    });
    plansOwned.add(plan.id);
    await s.removal.change(
      owner.actor,
      '',
      'plans',
      plan.id,
      false,
      {},
      {},
      true,
    );
    expect(
      (await s.removal.preview(owner.actor, '', 'plans', plan.id, {}, true))
        .archived,
    ).toBe(true);
    await expect(
      s.removal.change(owner.actor, '', 'plans', plan.id, true, {}, {}, true),
    ).rejects.toMatchObject({ code: 'DELETION_BLOCKED' });
  });
  it('prevents foreign access and client-supplied scope overrides', async () => {
    const s = await setup(),
      foreign = await fixture();
    await expect(
      s.removal.list(foreign.actor, s.c.clinicId, 'patients'),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.removal.preview(s.c.actor, s.c.clinicId, 'patients', randomUUID()),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      s.removal.list(s.c.actor, s.c.clinicId, 'patients', {
        clinicId: foreign.clinicId,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      s.removal.list(s.c.actor, s.c.clinicId, 'invalid'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      s.removal.change(
        s.c.actor,
        s.c.clinicId,
        'patients',
        s.pid,
        false,
        {},
        { force: true },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('does not allow concurrent booking and patient archive to both commit', async () => {
    const s = await setup();
    const outcomes = await Promise.allSettled([
      s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, false),
      s.book(),
    ]);
    expect(outcomes.filter((row) => row.status === 'fulfilled')).toHaveLength(
      1,
    );
    const archived =
      (await s.col('patients').doc(s.pid).get()).data()?.deletedAt !== null;
    expect((await s.col('appointments').get()).size).toBe(archived ? 0 : 1);
  });
  it('uses queue-session end time for active queue appointment blockers', async () => {
    const s = await setup(true);
    const sessions = await s.queues.list(s.c.actor, s.c.clinicId, {
      doctorId: s.doctor.id,
      localDate: s.day,
    });
    const session = sessions[0];
    if (!session) throw new Error('TEST_QUEUE_SESSION_REQUIRED');
    await conditionalTransaction(db, async (tx) => {
      const plan = await s.plans.prepareQueueBook(
        tx,
        s.c.clinicId,
        s.source.id,
        {
          queueSessionId: session.id,
          serviceId: s.service.id,
          expectedTerms: s.booking.expectedTerms,
        },
      );
      plan.apply();
    });
    s.advance(Date.parse(session.endsAt) - s.now().getTime() - 1);
    expect(
      (await s.removal.preview(s.c.actor, s.c.clinicId, 'patients', s.pid))
        .relatedRecords.activeAppointments,
    ).toBe(1);
    s.advance(2);
    expect(
      (await s.removal.preview(s.c.actor, s.c.clinicId, 'patients', s.pid))
        .relatedRecords.activeAppointments,
    ).toBe(0);
  });
  it('keeps immutable payment receipts as a permanent clinic-removal blocker', async () => {
    const s = await setup(),
      owner = await platformOwner(),
      payment = db.doc('payments/' + randomUUID());
    await payment.create({ clinicId: s.c.clinicId });
    const preview = await s.removal.preview(
      owner.actor,
      '',
      'clinics',
      s.c.clinicId,
      {},
      true,
    );
    expect(preview.relatedRecords.payments).toBe(1);
    expect(preview.blockers).toContain(
      'Payment receipts are immutable. Keep this clinic reversibly deleted.',
    );
  });
  it('enforces current plan capacity on a platform-initiated doctor restoration', async () => {
    const s = await setup(),
      owner = await platformOwner();
    await s.removal.change(
      owner.actor,
      '',
      'doctors',
      s.doctor.id,
      false,
      { clinicId: s.c.clinicId },
      {},
      true,
    );
    await s.catalog.createDoctor(s.c.actor, s.c.clinicId, {
      name: 'Synthetic second doctor',
    });
    const plan = await s.platformPlans.create(owner.actor, {
      code: 'CAPACITY_' + randomUUID().replaceAll('-', '_'),
      name: 'Synthetic quota plan',
      priceMinor: 100,
      currency: 'INR',
      doctorLimit: 1,
      receptionistLimit: 1,
      features: planFeatureKeyValues,
    });
    plansOwned.add(plan.id);
    await new FirebaseSubscriptionService(db, access).create(
      owner.actor,
      s.c.clinicId,
      {
        planId: plan.id,
        startsAt: new Date(Date.now() - 1000).toISOString(),
        endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      },
    );
    await s.root.update({ entitlementMode: 'RESTRICTED' });
    await expect(
      s.removal.change(
        owner.actor,
        '',
        'doctors',
        s.doctor.id,
        true,
        { clinicId: s.c.clinicId },
        {},
        true,
      ),
    ).rejects.toMatchObject({ code: 'PLAN_DOCTOR_LIMIT_REACHED' });
    expect(
      (await s.col('doctors').doc(s.doctor.id).get()).data()?.isActive,
    ).toBe(false);
  });
  it('paginates complete bounded removal pages with UUID cursors', async () => {
    const s = await setup(),
      original = (await s.col('patients').doc(s.pid).get()).data();
    if (!original) throw new Error('TEST_PATIENT_REQUIRED');
    const batch = db.batch();
    for (let i = 0; i < 251; i++) {
      const id = randomUUID();
      batch.create(s.col('patients').doc(id), {
        ...original,
        id,
        name: 'Synthetic page ' + String(i),
        whatsappE164: '+1555' + String(i).padStart(7, '0'),
      });
    }
    await batch.commit();
    const first = await s.removal.list(s.c.actor, s.c.clinicId, 'patients');
    expect(first).toHaveLength(250);
    const last = first.at(-1);
    if (!last) throw new Error('TEST_CURSOR_REQUIRED');
    const next = await s.removal.list(s.c.actor, s.c.clinicId, 'patients', {
      after: last.id,
    });
    expect(next).toHaveLength(2);
    expect(new Set([...first, ...next].map((row) => row.id)).size).toBe(252);
  });
  it('rechecks permissions after an earlier preview', async () => {
    const s = await setup();
    await s.removal.preview(s.c.actor, s.c.clinicId, 'patients', s.pid);
    await db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`).update({
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'PATIENT_WRITE', allowed: false }],
    });
    await expect(
      s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, false),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('rejects corrupted scoped identity data without changing records', async () => {
    const s = await setup();
    await s.col('patients').doc(s.pid).update({ clinicId: randomUUID() });
    await expect(
      s.removal.change(s.c.actor, s.c.clinicId, 'patients', s.pid, false),
    ).rejects.toMatchObject({ code: 'DELETION_DATA_INVALID' });
  });
  it('serves platform removal routes using the current platform authority', async () => {
    const s = await setup(),
      owner = await platformOwner();
    const app = createFirebaseApplication({
      access,
      recordDeletion: s.removal,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const path = '/api/v1/platform/record-deletion/patients',
      headers = { Authorization: 'Bearer ' + owner.token };
    const query = '?clinicId=' + s.c.clinicId;
    await request(app)
      .get(path + query)
      .set(headers)
      .expect(200);
    await request(app)
      .get(path + '/' + s.pid + '/preview' + query)
      .set(headers)
      .expect(200);
    await request(app)
      .post(path + '/' + s.pid + '/archive' + query)
      .set(headers)
      .send({})
      .expect(201);
    await request(app)
      .post(path + '/' + s.pid + '/restore' + query)
      .set(headers)
      .send({})
      .expect(201);
  });
  it('serves retained authenticated list/preview/archive/restore HTTP contracts', async () => {
    const s = await setup();
    const app = createFirebaseApplication({
      access,
      recordDeletion: s.removal,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const path = '/api/v1/record-deletion/patients',
      headers = {
        Authorization: 'Bearer ' + s.c.token,
        'X-Clinic-Id': s.c.clinicId,
      };
    await request(app).get(path).expect(401);
    expect(
      (await request(app).get(path).set(headers).expect(200)).body,
    ).toHaveLength(1);
    deletionPreviewSchema.parse(
      (
        await request(app)
          .get(path + '/' + s.pid + '/preview')
          .set(headers)
          .expect(200)
      ).body,
    );
    await request(app)
      .post(path + '/' + s.pid + '/archive')
      .set(headers)
      .send({})
      .expect(201);
    await request(app)
      .post(path + '/' + s.pid + '/restore')
      .set(headers)
      .send({})
      .expect(201);
  });
});
