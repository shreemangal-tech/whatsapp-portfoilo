import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Argon2PasswordHasher } from '@clinic/security';
import { FirebasePermanentDeletion } from '../src/record-deletion/purge-service.js';
import { FirebasePurgeWorker } from '../src/record-deletion/purge-worker.js';
import { purgeClaimKey } from '../src/record-deletion/purge-records.js';
import {
  db,
  access,
  fixture,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { setup } from './helpers/patient-appointment-fixture.js';
import { FirebasePlanService } from '../src/billing/plan.service.js';
import { FirebaseSubscriptionService } from '../src/billing/subscription.service.js';
import { nativeMessageSchema } from '../src/whatsapp/message-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { conditionalTransaction } from '@clinic/firestore';
import { FirebasePortalGrantService } from '../src/patient-portal/portal-grants.service.js';
import { FirebasePortalSessionService } from '../src/patient-portal/portal-sessions.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { webhookOperationId } from '../src/operations/operational-records.js';

const password = 'Synthetic-purge-password-2026!',
  passwords = new Argon2PasswordHasher(),
  hash = passwords.hash(password),
  input = { password, confirmation: 'DELETE PERMANENTLY' },
  ownedPlans = new Set<string>();
afterAll(async () => {
  for (const id of ownedPlans) {
    const plan = await db.doc('plans/' + id).get();
    if (typeof plan.data()?.code === 'string')
      await db.doc('planCodes/' + String(plan.data()?.code)).delete();
    await plan.ref.delete();
    for (const collection of [
      'recordPurgeClaims',
      'recordPurgeJobs',
      'platformAuditLogs',
    ]) {
      const rows = await db
        .collection(collection)
        .where(
          collection === 'platformAuditLogs' ? 'entityId' : 'targetId',
          '==',
          id,
        )
        .get();
      await Promise.all(rows.docs.map((doc) => doc.ref.delete()));
    }
  }
});
async function owner() {
  const who = await fixture();
  await db.doc('users/' + who.uid).update({
    'profile.platformRole': 'PLATFORM_OWNER',
    passwordHash: await hash,
  });
  return { ...who, actor: await access.authenticate('Bearer ' + who.token) };
}
async function patient() {
  const s = await setup(),
    who = await owner(),
    worker = new FirebasePurgeWorker(db),
    service = new FirebasePermanentDeletion(db, access, worker),
    doc = (await s.col('patients').get()).docs[0];
  if (!doc) throw new Error('TEST_PATIENT_REQUIRED');
  await doc.ref.update({ deletedAt: new Date().toISOString() });
  return {
    ...s,
    who,
    worker,
    purge: service,
    pid: doc.id,
    query: { clinicId: s.c.clinicId },
  };
}
function inbound(phone: string, providerId: string) {
  return Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phone },
                messages: [
                  {
                    id: providerId,
                    from: '14155550101',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: 'Synthetic old duplicate' },
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  );
}
describe('durable password-confirmed permanent removal', () => {
  it('keeps other clinic subscriptions visible during a frozen clinic purge and releases only its plan assignment', async () => {
    const s = await patient(),
      other = await patient(),
      subscriptions = new FirebaseSubscriptionService(db, access),
      plans = new FirebasePlanService(db, access),
      plan = await plans.create(s.who.actor, {
        code: 'PURGE_SUB_' + randomUUID().replaceAll('-', ''),
        name: 'Synthetic shared removal plan',
        priceMinor: 1000,
        currency: 'INR',
        doctorLimit: 1,
        receptionistLimit: 1,
        features: [],
      });
    ownedPlans.add(plan.id);
    for (const clinic of [s, other]) {
      await clinic.root.update({
        ownerUids: [clinic.c.uid],
        whatsappStatus: null,
      });
      await subscriptions.create(s.who.actor, clinic.c.clinicId, {
        planId: plan.id,
        startsAt: new Date(Date.now() - 1000).toISOString(),
        endsAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      });
    }
    await s.root.update({
      deletedAt: new Date().toISOString(),
      status: 'INACTIVE',
    });
    class OneBatch extends FirebasePurgeWorker {
      override run(id: string) {
        return super.run(id, { maxBatches: 1 });
      }
    }
    await expect(
      new FirebasePermanentDeletion(db, access, new OneBatch(db)).permanent(
        s.who.actor,
        'clinics',
        s.c.clinicId,
        {},
        input,
      ),
    ).rejects.toMatchObject({ code: 'DELETION_IN_PROGRESS' });
    expect(
      (await subscriptions.list(s.who.actor)).map((row) => row.clinic.id),
    ).toEqual([other.c.clinicId]);
    await expect(
      subscriptions.update(s.who.actor, s.c.clinicId, { status: 'ACTIVE' }),
    ).rejects.toMatchObject({ status: 404 });
    const claim = (
      await db
        .doc(
          'recordPurgeClaims/' +
            purgeClaimKey('clinics', s.c.clinicId, s.c.clinicId),
        )
        .get()
    ).data();
    await s.worker.run(String(claim?.jobId));
    expect(
      (await db.doc('plans/' + plan.id).get()).data()?.assignmentCount,
    ).toBe(1);
    expect(
      (await subscriptions.list(s.who.actor)).map((row) => row.clinic.id),
    ).toEqual([other.c.clinicId]);
  }, 90000);
  it('removes real cancelled appointment, reminder, portal session and accepted-send history and suppresses late receipts', async () => {
    const s = await patient();
    await s.col('patients').doc(s.pid).update({ deletedAt: null });
    const appointment = await s.book(),
      grants = new FirebasePortalGrantService(
        db,
        access,
        { baseUrl: 'http://localhost:3000', mode: 'emulator' },
        s.bots,
        s.now,
      ),
      issued = await conditionalTransaction(db, async (tx) => {
        const plan = await grants.prepareStaffIssue(
          tx,
          s.c.actor,
          s.c.clinicId,
          appointment.id,
        );
        plan.apply();
        return { portalToken: plan.portalToken };
      });
    await new FirebasePortalSessionService(grants).exchange(issued);
    const message = (
      await s.col('messages').where('direction', '==', 'OUTBOUND').get()
    ).docs[0];
    if (!message) throw new Error('TEST_OUTBOUND_REQUIRED');
    const providerId = 'wamid.purge.history.' + randomUUID(),
      transport = new FirebaseOutboundService(
        db,
        access,
        s.bots.connections,
        '123456789',
        true,
        s.now,
        undefined,
        s.bots,
      );
    await new FirebaseOutboundWorker(transport, {
      sendText: () => Promise.resolve({ providerMessageId: providerId }),
    }).run(message.id);
    expect((await message.ref.get()).data()).toMatchObject({
      status: 'SENT',
      outboundSendState: 'ACKNOWLEDGED',
    });
    await s.appointments.cancel(s.c.actor, s.c.clinicId, appointment.id, {});
    await s
      .col('patients')
      .doc(s.pid)
      .update({ deletedAt: new Date().toISOString() });
    expect(
      await s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).toMatchObject({ operation: 'permanent' });
    for (const name of [
      'patients',
      'appointments',
      'appointmentEvents',
      'appointmentReferences',
      'reminders',
      'portalGrants',
      'portalAccess',
      'appointmentNotificationState',
      'messages',
      'conversations',
    ])
      expect((await s.col(name).get()).empty).toBe(true);
    for (const name of [
      'portalSessions',
      'portalTokenClaims',
      'appointmentNotificationJobs',
      'whatsappOutboundJobs',
      'whatsappDeliveryRoutes',
    ])
      expect(
        (await db.collection(name).where('clinicId', '==', s.c.clinicId).get())
          .empty,
      ).toBe(true);
    const incoming = nativeMessageSchema.parse(message.data()),
      receipt = Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    metadata: { phone_number_id: incoming.phoneNumberId },
                    statuses: [
                      {
                        id: providerId,
                        status: 'delivered',
                        timestamp: String(Math.floor(Date.now() / 1000)),
                        recipient_id: '14155550101',
                        biz_opaque_callback_data: message.id,
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      );
    expect(
      await s.webhooks.ingest(receipt, s.signWebhook(receipt)),
    ).toMatchObject({ duplicateCount: 1, enqueuedCount: 0 });
    expect((await s.col('messages').get()).empty).toBe(true);
  }, 90000);
  it('rejects a credential change after password verification before accepting any destructive intent', async () => {
    const s = await patient();
    class RotatedCredentials extends Argon2PasswordHasher {
      override async verifySafely(hash: string, value: string) {
        const valid = await super.verifySafely(hash, value);
        await db.doc('users/' + s.who.uid).update({ credentialVersion: 1 });
        return valid;
      }
    }
    const api = new FirebasePermanentDeletion(
      db,
      access,
      s.worker,
      new RotatedCredentials(),
    );
    await expect(
      api.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (
        await db
          .collection('recordPurgeJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
    expect(
      (await s.col('patients').doc(s.pid).get()).data(),
    ).not.toHaveProperty('purgeJobId');
  });
  it('blocks a parent purge during child cleanup, recovers an expired lease, and preserves unrelated template facts', async () => {
    const s = await patient(),
      fact = s.root
        .collection('templateSnapshots')
        .doc(randomUUID())
        .collection('templates')
        .doc('synthetic_retained');
    await fact.set({ name: 'synthetic_still_owned_by_clinic' });
    class OneBatch extends FirebasePurgeWorker {
      override run(id: string) {
        return super.run(id, { maxBatches: 1 });
      }
    }
    await expect(
      new FirebasePermanentDeletion(db, access, new OneBatch(db)).permanent(
        s.who.actor,
        'patients',
        s.pid,
        s.query,
        input,
      ),
    ).rejects.toMatchObject({ code: 'DELETION_IN_PROGRESS' });
    const claim = (
        await db
          .doc(
            'recordPurgeClaims/' +
              purgeClaimKey('patients', s.c.clinicId, s.pid),
          )
          .get()
      ).data(),
      id = String(claim?.jobId);
    await s.root.update({
      deletedAt: new Date().toISOString(),
      status: 'INACTIVE',
    });
    await expect(
      s.purge.permanent(s.who.actor, 'clinics', s.c.clinicId, {}, input),
    ).rejects.toMatchObject({ code: 'DELETION_BLOCKED' });
    await db.doc('recordPurgeJobs/' + id).update({
      status: 'RUNNING',
      leaseId: randomUUID(),
      leaseUntil: new Date(Date.now() - 1000).toISOString(),
      nextAttemptAt: new Date(Date.now() - 1000).toISOString(),
    });
    await s.worker.drain();
    expect((await s.purge.progress(s.who.actor, id)).status).toBe('DONE');
    expect((await fact.get()).exists).toBe(true);
  }, 60000);
  it('removes service links and a disabled staff membership while preserving shared accounts', async () => {
    const s = await patient(),
      staff = await fixture('RECEPTIONIST'),
      member = await s.col('members').doc(staff.uid).get();
    expect(member.exists).toBe(false);
    const mid = randomUUID();
    await s.col('members').doc(staff.uid).set({
      id: mid,
      userId: staff.uid,
      role: 'RECEPTIONIST',
      status: 'DISABLED',
      overrides: [],
      doctorId: null,
    });
    await db
      .doc('users/' + staff.uid)
      .update({ membershipClinics: [staff.clinicId, s.c.clinicId] });
    await s.col('doctors').doc(s.doctor.id).update({ userId: staff.uid });
    expect(
      await s.purge.permanent(s.who.actor, 'staff', mid, s.query, input),
    ).toMatchObject({ operation: 'permanent' });
    expect((await s.col('members').doc(staff.uid).get()).exists).toBe(false);
    expect(
      (await db.doc('users/' + staff.uid).get()).data()?.membershipClinics,
    ).toEqual([staff.clinicId]);
    expect(
      (await s.col('doctors').doc(s.doctor.id).get()).data()?.userId,
    ).toBeNull();
    await s.col('services').doc(s.service.id).update({ isActive: false });
    expect(
      await s.purge.permanent(
        s.who.actor,
        'services',
        s.service.id,
        s.query,
        input,
      ),
    ).toMatchObject({ operation: 'permanent' });
    expect(
      (await s.col('doctors').doc(s.doctor.id).get()).data()?.assignmentEdges,
    ).toEqual([]);
  }, 60000);
  it('purges clinic-owned data and nested provider facts while preserving foreign clinics and shared provider locks', async () => {
    const s = await patient(),
      foreign = await fixture(),
      snapshot = randomUUID(),
      fact = 'synthetic_fact';
    const ownFact = db.doc(
        `clinics/${s.c.clinicId}/templateSnapshots/${snapshot}/templates/${fact}`,
      ),
      foreignFact = db.doc(
        `clinics/${foreign.clinicId}/templateSnapshots/${snapshot}/templates/${fact}`,
      );
    await ownFact.set({ name: 'synthetic_own_fact' });
    await foreignFact.set({ name: 'synthetic_foreign_fact' });
    await db
      .doc('clinicSlugs/test-' + s.c.clinicId)
      .set({ clinicId: s.c.clinicId });
    await s.root.update({
      deletedAt: new Date().toISOString(),
      status: 'INACTIVE',
    });
    // Raw-less inbound IDs remain opaque even if they resemble a status suffix.
    const connection = (
        await s.col('whatsappConnections').doc('main').get()
      ).data(),
      suppressed = inbound(
        String(connection?.phoneNumberId),
        'wamid.opaque:SENT:2026-10-23T00:00:00.000Z',
      );
    expect(
      await s.webhooks.ingest(suppressed, s.signWebhook(suppressed)),
    ).toMatchObject({ enqueuedCount: 0 });
    expect(
      await s.purge.permanent(s.who.actor, 'clinics', s.c.clinicId, {}, input),
    ).toMatchObject({ operation: 'permanent' });
    const root = (await s.root.get()).data();
    expect(root).toMatchObject({ id: s.c.clinicId, status: 'INACTIVE' });
    expect(root).not.toHaveProperty('name');
    expect(root).not.toHaveProperty('ownerUids');
    for (const name of [
      'patients',
      'appointments',
      'conversations',
      'messages',
      'doctors',
      'services',
      'members',
      'whatsappConnections',
    ])
      expect((await s.col(name).get()).empty).toBe(true);
    expect((await ownFact.get()).exists).toBe(false);
    expect(
      await s.webhooks.ingest(suppressed, s.signWebhook(suppressed)),
    ).toMatchObject({ duplicateCount: 1, enqueuedCount: 0 });
    expect((await foreignFact.get()).exists).toBe(true);
    expect((await db.doc('clinics/' + foreign.clinicId).get()).exists).toBe(
      true,
    );
    expect((await db.doc('users/' + s.c.uid).get()).exists).toBe(true);
    expect((await s.col('auditLogs').get()).empty).toBe(false);
    expect(
      (await db.doc('clinicSlugs/test-' + s.c.clinicId).get()).exists,
    ).toBe(false);
  }, 90000);
  it('quarantines corrupt cleanup data and resumes the same claim after repair', async () => {
    const s = await patient(),
      bad = db.doc('whatsappDeliveryRoutes/' + 'd'.repeat(64));
    await bad.set({
      clinicId: s.c.clinicId,
      conversationId: s.source.conversationId,
    });
    await expect(
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).rejects.toMatchObject({ code: 'DELETION_CLEANUP_FAILED' });
    const claim = (
        await db
          .doc(
            'recordPurgeClaims/' +
              purgeClaimKey('patients', s.c.clinicId, s.pid),
          )
          .get()
      ).data(),
      id = String(claim?.jobId);
    expect(await s.purge.progress(s.who.actor, id)).toMatchObject({
      status: 'FAILED',
      failureCode: 'DELETION_DATA_INVALID',
    });
    expect((await s.col('patients').doc(s.pid).get()).exists).toBe(true);
    await bad.delete();
    expect(
      await s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).toMatchObject({ operation: 'permanent' });
    expect((await s.purge.progress(s.who.actor, id)).status).toBe('DONE');
  }, 60000);
  it('shares a single accepted job under concurrent requests and deletes in bounded batches', async () => {
    const s = await patient(),
      template = nativeMessageSchema.parse(
        (await s.col('messages').get()).docs[0]?.data(),
      );
    const batch = db.batch();
    for (let n = 0; n < 51; n++) {
      const id = randomUUID();
      batch.create(
        s.col('messages').doc(id),
        nativeMessageSchema.parse({
          ...template,
          id,
          providerMessageId: 'wamid.bounded.' + id,
        }),
      );
    }
    await batch.commit();
    const results = await Promise.allSettled([
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    expect(
      (
        await db
          .collection('recordPurgeJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).size,
    ).toBe(1);
    expect((await s.col('messages').get()).empty).toBe(true);
    expect(
      (
        await db
          .collection('whatsappPurgedMessages')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).size,
    ).toBeGreaterThan(100);
  }, 90000);
  it('cleans a patient graph, retains audits, and suppresses an old signed inbound before routing', async () => {
    const s = await patient(),
      before = nativeMessageSchema.parse(
        (await s.col('messages').get()).docs[0]?.data(),
      ),
      raw = inbound(
        before.phoneNumberId,
        before.providerMessageId ?? 'missing',
      );
    await s
      .col('workflowQueues')
      .doc(s.source.conversationId)
      .set({ cursor: s.source.id });
    const operationId = webhookOperationId(s.c.clinicId, s.source.id);
    await s.col('operationalWebhookRefs').doc(operationId).set({
      id: operationId,
      clinicId: s.c.clinicId,
      connectionId: s.source.connectionId,
      webhookId: s.source.id,
    });
    expect(
      await s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).toEqual({ id: s.pid, resource: 'patients', operation: 'permanent' });
    for (const name of [
      'patients',
      'messages',
      'conversations',
      'patientPhones',
      'conversationKeys',
      'messageProviderClaims',
    ])
      expect((await s.col(name).get()).size).toBe(0);
    expect((await s.col('auditLogs').get()).size).toBeGreaterThan(0);
    for (const name of ['workflowQueues', 'operationalWebhookRefs'])
      expect((await s.col(name).get()).empty).toBe(true);
    for (const name of ['whatsappReadReceiptJobs', 'whatsappProcessingLanes'])
      expect(
        (await db.collection(name).where('clinicId', '==', s.c.clinicId).get())
          .empty,
      ).toBe(true);
    // Even after the original phone claim is gone, the provider opaque ID is
    // recognized before destination lookup. No patient content is persisted.
    const claims = await db
      .collection('whatsappPhoneClaims')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    await Promise.all(claims.docs.map((doc) => doc.ref.delete()));
    expect(await s.webhooks.ingest(raw, s.signWebhook(raw))).toMatchObject({
      duplicateCount: 1,
      enqueuedCount: 0,
    });
    expect((await s.col('patients').get()).empty).toBe(true);
    const markers = await db
      .collection('whatsappPurgedMessages')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    expect(markers.size).toBeGreaterThan(0);
    for (const marker of markers.docs) {
      expect(JSON.stringify(marker.data())).not.toContain('14155550101');
      expect(marker.data()).not.toHaveProperty('peerE164');
      expect(marker.data()).not.toHaveProperty('payloadJson');
    }
    expect(
      await s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).toMatchObject({ operation: 'permanent' });
  }, 60000);
  it('requires current platform authority, exact confirmation and current password without scheduling cleanup', async () => {
    const s = await patient();
    await expect(
      s.purge.permanent(s.c.actor, 'patients', s.pid, s.query, input),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, {
        ...input,
        confirmation: 'DELETE',
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, {
        ...input,
        password: 'wrong',
      }),
    ).rejects.toMatchObject({ code: 'DELETION_PASSWORD_INVALID' });
    expect(
      (
        await db
          .collection('recordPurgeJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
    expect(
      (await s.col('patients').doc(s.pid).get()).data(),
    ).not.toHaveProperty('purgeJobId');
  });
  it('rejects foreign, unarchived, active-booking and pending-send targets', async () => {
    const s = await patient(),
      foreign = await fixture();
    await expect(
      s.purge.permanent(
        s.who.actor,
        'patients',
        s.pid,
        { clinicId: foreign.clinicId },
        input,
      ),
    ).rejects.toMatchObject({ status: 404 });
    await s.col('patients').doc(s.pid).update({ deletedAt: null });
    await expect(
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).rejects.toMatchObject({ code: 'DELETION_BLOCKED' });
    await s.book();
    await s
      .col('patients')
      .doc(s.pid)
      .update({ deletedAt: new Date().toISOString() });
    await expect(
      s.purge.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).rejects.toMatchObject({ code: 'DELETION_BLOCKED' });
    expect((await s.col('patients').doc(s.pid).get()).exists).toBe(true);
  });
  it('resumes an interrupted graph and keeps new signed inbound content out while frozen', async () => {
    const s = await patient();
    class OneBatch extends FirebasePurgeWorker {
      override run(id: string) {
        return super.run(id, { maxBatches: 1 });
      }
    }
    const paused = new FirebasePermanentDeletion(db, access, new OneBatch(db));
    await expect(
      paused.permanent(s.who.actor, 'patients', s.pid, s.query, input),
    ).rejects.toMatchObject({ code: 'DELETION_IN_PROGRESS' });
    const claim = (
      await db
        .doc(
          'recordPurgeClaims/' + purgeClaimKey('patients', s.c.clinicId, s.pid),
        )
        .get()
    ).data();
    const id = String(claim?.jobId),
      job = await s.purge.progress(s.who.actor, id);
    expect(job.status).toBe('PENDING');
    await expect(s.purge.progress(s.c.actor, id)).rejects.toMatchObject({
      status: 403,
    });
    const connection = (
      await s.col('whatsappConnections').doc('main').get()
    ).data();
    const raw = inbound(
      String(connection?.phoneNumberId),
      'wamid.purging.' + randomUUID(),
    );
    expect(await s.webhooks.ingest(raw, s.signWebhook(raw))).toMatchObject({
      duplicateCount: 1,
      enqueuedCount: 0,
    });
    await s.worker.run(id);
    expect((await s.purge.progress(s.who.actor, id)).status).toBe('DONE');
    expect((await s.col('purgingContacts').get()).empty).toBe(true);
  }, 60000);
  it('unlinks a removed doctor from service assignments and staff without removing the user account', async () => {
    const s = await patient(),
      member = await s.col('members').doc(s.c.uid).get();
    await member.ref.update({ role: 'DOCTOR', doctorId: s.doctor.id });
    await s
      .col('doctors')
      .doc(s.doctor.id)
      .update({ isActive: false, userId: s.c.uid });
    expect(
      await s.purge.permanent(
        s.who.actor,
        'doctors',
        s.doctor.id,
        s.query,
        input,
      ),
    ).toMatchObject({ operation: 'permanent' });
    expect((await s.col('doctors').doc(s.doctor.id).get()).exists).toBe(false);
    expect((await member.ref.get()).data()).toMatchObject({
      status: 'DISABLED',
      doctorId: null,
    });
    expect((await db.doc('users/' + s.c.uid).get()).exists).toBe(true);
    expect(
      (await s.col('services').doc(s.service.id).get()).data()?.assignmentEdges,
    ).toEqual([]);
  }, 60000);
  it('permanently removes an archived unassigned plan and releases only its code', async () => {
    const who = await owner(),
      plans = new FirebasePlanService(db, access),
      code =
        'PURGE_' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
      plan = await plans.create(who.actor, {
        code,
        name: 'Synthetic purge plan',
        priceMinor: 1000,
        currency: 'INR',
        billingPeriod: 'MONTHLY',
        doctorLimit: 1,
        receptionistLimit: 1,
        features: [],
      });
    ownedPlans.add(plan.id);
    await plans.archive(who.actor, plan.id);
    const purge = new FirebasePermanentDeletion(
      db,
      access,
      new FirebasePurgeWorker(db),
    );
    expect(
      await purge.permanent(who.actor, 'plans', plan.id, {}, input),
    ).toMatchObject({ operation: 'permanent' });
    expect((await db.doc('plans/' + plan.id).get()).exists).toBe(false);
    expect((await db.doc('planCodes/' + code).get()).exists).toBe(false);
    expect(
      (
        await db
          .collection('platformAuditLogs')
          .where('entityId', '==', plan.id)
          .get()
      ).size,
    ).toBeGreaterThan(0);
  }, 60000);
  it('rejects destructive HTTP requests without authentication and returns retained 201 only after cleanup', async () => {
    const s = await patient(),
      app = createFirebaseApplication({
        permanentDeletion: s.purge,
        access,
        sessions: new AuthSessionService(db, authProvider),
        rateLimiter: new AuthRateLimiter(db),
        allowedOrigins: ['http://localhost:3000'],
        secureCookies: false,
        readiness: () => Promise.resolve(),
      }),
      path = `/api/v1/platform/record-deletion/patients/${s.pid}/permanent?clinicId=${s.c.clinicId}`;
    expect((await request(app).post(path).send(input)).status).toBe(401);
    const result = await request(app)
      .post(path)
      .set('Authorization', 'Bearer ' + s.who.token)
      .send(input);
    expect(result.status).toBe(201);
    expect(result.body).toEqual({
      id: s.pid,
      resource: 'patients',
      operation: 'permanent',
    });
    expect((await s.col('patients').doc(s.pid).get()).exists).toBe(false);
  }, 60000);
});
