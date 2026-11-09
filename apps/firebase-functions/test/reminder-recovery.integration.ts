import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { MessagingProviderError } from '@clinic/whatsapp';
import { conditionalTransaction } from '@clinic/firestore';
import { FirebaseReminderPolicyService } from '../src/clinic/reminder-policy.service.js';
import { reminderDeliverySchema } from '../src/clinic/reminder-delivery.js';
import { dueReminder } from './helpers/notification-fixture.js';
import { reportDelivery } from './helpers/message-recovery-fixture.js';
import {
  db,
  access,
  fixture,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { FirebaseMessageRecovery } from '../src/operations/message-recovery.service.js';
import { FirebaseReminderRecovery } from '../src/operations/reminder-recovery.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';

async function failed(accepted = false, uncertain = false, queue = false) {
  const s = await dueReminder(queue);
  await s.runReminder();
  const row = await s.readReminder();
  if (!row.messageId) throw new Error('TEST_REMINDER_MESSAGE_REQUIRED');
  const id = row.messageId;
  if (!accepted)
    s.template.mockRejectedValueOnce(
      uncertain
        ? new Error('Synthetic lost response')
        : new MessagingProviderError(
            'PROVIDER_REQUEST_INVALID',
            'Synthetic rejection',
            false,
            { sendOutcome: 'KNOWN_REJECTED', httpStatus: 400 },
          ),
    );
  await s.outboundWorker.run(id);
  if (accepted) await reportDelivery(s, id, 'failed');
  await s.notifications.settle(id);
  expect((await s.readReminder()).status).toBe('FAILED');
  const messages = new FirebaseMessageRecovery(s.outboundService);
  const recovery = new FirebaseReminderRecovery(messages);
  const replay = () => recovery.replay(s.c.actor, s.c.clinicId, s.reminderId);
  return { ...s, id, messages, recovery, replay };
}
describe('retained reminder recovery', () => {
  it('rejects corrupt reminder metadata without requeuing transport', async () => {
    const s = await failed();
    await s.reminder.update({ attempts: -1 });
    await expect(s.replay()).rejects.toMatchObject({
      status: 503,
      code: 'OPERATIONAL_DATA_INVALID',
    });
    expect((await s.outbound(s.id)).status).toBe('FAILED');
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'OPERATION_REPLAY_QUEUED')
          .get()
      ).size,
    ).toBe(0);
  });
  it('holds the next scheduled reminder behind an uncertain recovery child', async () => {
    const s = await failed(true);
    await s.replay();
    const child = (await s.readReminder()).messageId;
    if (!child) throw new Error('TEST_REMINDER_MESSAGE_REQUIRED');
    s.template.mockRejectedValueOnce(new Error('Synthetic uncertain child'));
    await s.outboundWorker.run(child);
    await s.notifications.settle(child);
    await s.root.update({ reminder2HourEnabled: true });
    await conditionalTransaction(db, (tx) =>
      new FirebaseReminderPolicyService(db, s.entitlements, () =>
        s.now().getTime(),
      ).sync(tx, s.c.clinicId, s.aid),
    );
    const rows = await s
      .col('reminders')
      .where('appointmentId', '==', s.aid)
      .where('reminderType', '==', '2_HOUR')
      .get();
    const doc = rows.docs[0];
    if (!doc) throw new Error('TEST_TWO_HOUR_REMINDER_REQUIRED');
    const next = reminderDeliverySchema.parse(doc.data());
    s.advance(Date.parse(next.scheduledFor) - s.now().getTime());
    await s.dispatch.run(s.c.clinicId, doc.id);
    expect((await doc.ref.get()).data()).toMatchObject({
      status: 'SCHEDULED',
      lastError: 'REMINDER_PRIOR_DELIVERY_UNCERTAIN',
      notificationId: null,
    });
    expect(s.template).toHaveBeenCalledTimes(2);
  });
  it('recovers a known rejected reminder once, preserving the active portal grant', async () => {
    const s = await failed(),
      grants = (await s.col('portalGrants').get()).size;
    expect(await s.replay()).toEqual({ id: s.reminderId, status: 'QUEUED' });
    expect((await s.readReminder()).messageId).toBe(s.id);
    await s.outboundWorker.run(s.id);
    await s.outboundWorker.run(s.id);
    expect((await s.readReminder()).status).toBe('SENT');
    expect(s.template).toHaveBeenCalledTimes(2);
    expect((await s.col('portalGrants').get()).size).toBe(grants);
    expect(
      (await s.grants.pointer(s.c.clinicId, s.aid).get()).data()?.activeGrantId,
    ).toBe(s.activeGrantId);
    const audit = await s
      .col('auditLogs')
      .where('action', '==', 'OPERATION_REPLAY_QUEUED')
      .get();
    expect(audit.docs.map((doc) => doc.data())).toMatchObject([
      { entityType: 'REMINDER', entityId: s.reminderId },
    ]);
  });
  it('uses a fresh accepted attempt and ignores late callbacks for the historical message', async () => {
    const s = await failed(true),
      original = (await s.col('messages').doc(s.id).get()).data();
    await s.replay();
    const next = (await s.readReminder()).messageId;
    expect(next).not.toBe(s.id);
    if (!next) throw new Error('TEST_RECOVERY_MESSAGE_REQUIRED');
    expect(
      (await s.col('messages').doc(s.id).get()).data()?.providerMessageId,
    ).toBe(original?.providerMessageId);
    await s.outboundWorker.run(next);
    await reportDelivery(s, s.id, 'read');
    await s.notifications.settle(s.id);
    expect(await s.readReminder()).toMatchObject({
      status: 'SENT',
      messageId: next,
      providerMessageId: (await s.outbound(next)).providerMessageId,
    });
    expect(
      (await s.notifications.latestStatus(s.c.actor, s.c.clinicId, s.aid))
        ?.deliveryStatus,
    ).toBe('SENT');
  });
  it('refuses dispatch if the old accepted attempt becomes delivered before the resend', async () => {
    const s = await failed(true);
    await s.replay();
    const next = (await s.readReminder()).messageId;
    if (!next) throw new Error('TEST_RECOVERY_MESSAGE_REQUIRED');
    await reportDelivery(s, s.id, 'delivered');
    await s.outboundWorker.run(next);
    await s.notifications.settle(next);
    expect(s.template).toHaveBeenCalledTimes(1);
    expect((await s.outbound(next)).status).toBe('FAILED');
  });
  it('recovers a subsequent delivery failure through the current leaf', async () => {
    const s = await failed(true);
    await s.replay();
    const first = (await s.readReminder()).messageId;
    if (!first) throw new Error('TEST_RECOVERY_MESSAGE_REQUIRED');
    await s.outboundWorker.run(first);
    await reportDelivery(s, first, 'failed');
    await s.notifications.settle(first);
    await s.replay();
    const next = (await s.readReminder()).messageId;
    if (!next) throw new Error('TEST_RECOVERY_MESSAGE_REQUIRED');
    expect((await s.outbound(next)).replay).toEqual({
      sourceMessageId: first,
      authorityMessageId: s.id,
    });
    await s.outboundWorker.run(next);
    expect((await s.readReminder()).status).toBe('SENT');
  });
  it.each([false, true])(
    'allows one concurrent recovery and one reminder audit (accepted=%s)',
    async (accepted) => {
      const s = await failed(accepted);
      const outcomes = await Promise.allSettled([s.replay(), s.replay()]);
      expect(outcomes.filter((row) => row.status === 'fulfilled')).toHaveLength(
        1,
      );
      expect(
        (
          await s
            .col('auditLogs')
            .where('action', '==', 'OPERATION_REPLAY_QUEUED')
            .get()
        ).size,
      ).toBe(1);
    },
  );
  it('enforces tenant access and keeps reminders out of ordinary-message replay', async () => {
    const s = await failed(),
      foreign = await fixture();
    await expect(
      s.recovery.replay(foreign.actor, s.c.clinicId, s.reminderId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.recovery.replay(foreign.actor, foreign.clinicId, s.reminderId),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      s.messages.replay(s.c.actor, s.c.clinicId, s.id),
    ).rejects.toMatchObject({ status: 409 });
    expect((await s.readReminder()).status).toBe('FAILED');
  });
  it.each(['cancel', 'move', 'disable', 'phone', 'plan', 'expired'] as const)(
    'refuses stale %s state before requeuing',
    async (change) => {
      const s = await failed();
      if (change === 'cancel')
        await s.appointments.cancel(s.c.actor, s.c.clinicId, s.aid, {});
      if (change === 'move')
        await s.appointments.reschedule(s.c.actor, s.c.clinicId, s.aid, {
          startAt: s.day + 'T10:00:00.000Z',
        });
      if (change === 'disable')
        await s.root.update({ reminder24HourEnabled: false });
      if (change === 'phone')
        await s
          .col('patients')
          .doc(s.session.session.patientId)
          .update({ whatsappE164: '+14155550888' });
      if (change === 'plan')
        await s.root.update({ entitlementMode: 'RESTRICTED' });
      if (change === 'expired') s.advance(25 * 60 * 60 * 1000);
      await expect(s.replay()).rejects.toMatchObject({
        status: change === 'plan' ? 403 : 409,
      });
      expect(
        (
          await s
            .col('auditLogs')
            .where('action', '==', 'OPERATION_REPLAY_QUEUED')
            .get()
        ).size,
      ).toBe(0);
      expect(s.template).toHaveBeenCalledTimes(1);
    },
  );
  it('rechecks operator permission after queuing', async () => {
    const s = await failed();
    await s.replay();
    await db
      .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
      .update({ role: 'RECEPTIONIST', overrides: [] });
    await s.outboundWorker.run(s.id);
    expect(s.template).toHaveBeenCalledTimes(1);
    expect((await s.outbound(s.id)).status).toBe('FAILED');
  });
  it('never resends an uncertain outcome', async () => {
    const s = await failed(false, true);
    await expect(s.replay()).rejects.toMatchObject({ status: 409 });
    expect((await s.outbound(s.id)).status).toBe('UNCERTAIN');
  });
  it('reuses a known-rejected child without changing its accepted predecessor lineage', async () => {
    const s = await failed(true);
    await s.replay();
    const child = (await s.readReminder()).messageId;
    if (!child) throw new Error('TEST_REMINDER_MESSAGE_REQUIRED');
    s.template.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_REQUEST_INVALID',
        'Synthetic child rejection',
        false,
        { sendOutcome: 'KNOWN_REJECTED', httpStatus: 400 },
      ),
    );
    await s.outboundWorker.run(child);
    await s.notifications.settle(child);
    await s.replay();
    expect((await s.readReminder()).messageId).toBe(child);
    await s.outboundWorker.run(child);
    expect((await s.readReminder()).status).toBe('SENT');
    expect((await s.outbound(child)).replay?.sourceMessageId).toBe(s.id);
  });
  it('carries pre-transport operator authority through staging and refuses a revoked grant', async () => {
    const s = await dueReminder(false, false);
    await s.runReminder();
    await s.notifications
      .ref(s.reminderId)
      .update({ status: 'FAILED', workPending: false, attempts: 10 });
    await s.reminder.update({ status: 'FAILED' });
    await s.configureTemplate('APPOINTMENT_REMINDER');
    await new FirebaseReminderRecovery(
      new FirebaseMessageRecovery(s.outboundService),
    ).replay(s.c.actor, s.c.clinicId, s.reminderId);
    await db
      .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
      .update({ role: 'RECEPTIONIST', overrides: [] });
    await s.notifications.run(s.reminderId);
    const mid = (await s.readReminder()).messageId;
    if (!mid) throw new Error('TEST_REMINDER_MESSAGE_REQUIRED');
    await s.outboundWorker.run(mid);
    expect(s.template).not.toHaveBeenCalled();
    expect((await s.outbound(mid)).status).toBe('FAILED');
  });
  it('reopens exhausted pre-transport staging with the recovering actor', async () => {
    const s = await dueReminder(false, false);
    await s.runReminder();
    await s.notifications
      .ref(s.reminderId)
      .update({ status: 'FAILED', workPending: false, attempts: 10 });
    await s.reminder.update({ status: 'FAILED' });
    await s.configureTemplate('APPOINTMENT_REMINDER');
    const recovery = new FirebaseReminderRecovery(
      new FirebaseMessageRecovery(s.outboundService),
    );
    await recovery.replay(s.c.actor, s.c.clinicId, s.reminderId);
    await s.notifications.run(s.reminderId);
    const mid = (await s.readReminder()).messageId;
    if (!mid) throw new Error('TEST_REMINDER_MESSAGE_REQUIRED');
    expect((await s.outbound(mid)).recoveryActor?.uid).toBe(s.c.uid);
    await s.outboundWorker.run(mid);
    expect((await s.readReminder()).status).toBe('SENT');
  });
  it('recovers failure before notification creation using the original reminder UUID', async () => {
    const s = await dueReminder();
    await s.root.update({ entitlementMode: 'RESTRICTED' });
    await s.runReminder();
    expect((await s.readReminder()).notificationId ?? null).toBeNull();
    await s.root.update({ entitlementMode: 'LEGACY_FULL_ACCESS' });
    await new FirebaseReminderRecovery(
      new FirebaseMessageRecovery(s.outboundService),
    ).replay(s.c.actor, s.c.clinicId, s.reminderId);
    await s.notifications.run(s.reminderId);
    const mid = (await s.readReminder()).messageId;
    if (!mid) throw new Error('TEST_REMINDER_MESSAGE_REQUIRED');
    await s.outboundWorker.run(mid);
    expect((await s.readReminder()).status).toBe('SENT');
  });
  it('serves retained authenticated HTTP and rejects extra fields and malformed IDs', async () => {
    const s = await failed();
    const app = createFirebaseApplication({
      access,
      reminderRecovery: s.recovery,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const path = '/api/v1/operations/reminders/' + s.reminderId + '/replay';
    await request(app).post(path).send({}).expect(401);
    const headers = {
      Authorization: 'Bearer ' + s.c.token,
      'X-Clinic-Id': s.c.clinicId,
    };
    await request(app)
      .post(path)
      .set(headers)
      .send({ force: true })
      .expect(400);
    expect(
      (await request(app).post(path).set(headers).send({}).expect(201)).body,
    ).toEqual({ id: s.reminderId, status: 'QUEUED' });
    await request(app)
      .post('/api/v1/operations/reminders/bad/replay')
      .set(headers)
      .send({})
      .expect(400);
    await request(app)
      .post('/api/v1/operations/reminders/' + randomUUID() + '/replay')
      .set(headers)
      .send({})
      .expect(404);
  });
});
