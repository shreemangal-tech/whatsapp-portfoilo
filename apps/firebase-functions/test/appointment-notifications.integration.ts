import { configured, dueReminder } from './helpers/notification-fixture.js';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { conditionalTransaction } from '@clinic/firestore';
import { MessagingProviderError } from '@clinic/whatsapp';
import {
  db,
  access,
  vault,
  authProvider,
  edit,
} from './helpers/whatsapp-fixture.js';
import { FirebaseAppointmentNotifications } from '../src/patient-portal/appointment-notifications.service.js';
import { reminderDeliverySchema } from '../src/clinic/reminder-delivery.js';
import { FirebaseReminderPolicyService } from '../src/clinic/reminder-policy.service.js';
import { outboundJobSchema } from '../src/whatsapp/outbound-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';

const rateKeys = new Set<string>();
afterEach(async () => {
  const batch = db.batch();
  for (const key of rateKeys) batch.delete(db.doc('authRateLimits/' + key));
  if (rateKeys.size) await batch.commit();
  rateKeys.clear();
});
const tokenFrom = (text: string) => {
  const token = /\/a#p=([A-Za-z0-9_-]{43})/.exec(text)?.[1];
  if (!token) throw new Error('TEST_DELIVERED_PORTAL_TOKEN_REQUIRED');
  return token;
};
describe('scheduled native reminders through the durable notification transport', () => {
  it('does not send early and stages exactly one template under concurrent due sweeps', async () => {
    const s = await dueReminder();
    s.advance(-1);
    await s.runReminder();
    expect((await s.readReminder()).notificationId ?? null).toBeNull();
    s.advance(1);
    await Promise.all(Array.from({ length: 6 }, () => s.runReminder()));
    const row = await s.readReminder();
    const queued = await s.job(s.reminderId);
    expect(row).toMatchObject({
      notificationId: s.reminderId,
      attempts: 1,
      status: 'SCHEDULED',
      messageId: queued.messageId,
    });
    expect(queued.source).toEqual({
      type: 'REMINDER',
      reminderKey: s.reminder.id,
    });
    const transport = await s.outbound(String(row.messageId));
    await s
      .col('conversations')
      .doc(transport.conversationId)
      .update({ lastInboundAt: s.now().toISOString() });
    await Promise.all([
      s.outboundWorker.run(String(row.messageId)),
      s.outboundWorker.run(String(row.messageId)),
    ]);
    expect(s.template).toHaveBeenCalledTimes(1);
    expect(s.text).not.toHaveBeenCalled();
    expect(await s.readReminder()).toMatchObject({
      status: 'SENT',
      providerMessageId: (await s.outbound(String(row.messageId)))
        .providerMessageId,
    });
    const rendered = JSON.stringify(s.template.mock.calls[0]?.[0].components);
    expect(rendered).toContain('Synthetic patient doctor');
    expect(rendered).toContain('9:00');
    await s.runReminder();
    await s.notifications.settle(String(row.messageId));
    expect(s.template).toHaveBeenCalledTimes(1);
  });

  it.each(['cancel', 'move', 'disable', 'phone', 'plan', 'approval'] as const)(
    'rejects %s changes after staging without a provider call',
    async (change) => {
      const s = await dueReminder();
      await s.runReminder();
      const row = await s.readReminder();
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
      if (change === 'approval') {
        const remote = s.remote.find((item) => item.category === 'UTILITY');
        if (!remote) throw new Error('TEST_TEMPLATE_REQUIRED');
        remote.status = 'PAUSED';
        await s.refresh();
      }
      await s.outboundWorker.run(String(row.messageId));
      await s.notifications.settle(String(row.messageId));
      expect(s.template).not.toHaveBeenCalled();
      expect(['CANCELLED', 'FAILED']).toContain(
        (await s.readReminder()).status,
      );
    },
  );

  it('keeps missing template failures visible and recovers before transport dispatch', async () => {
    const s = await dueReminder(false, false);
    await s.runReminder();
    expect(await s.readReminder()).toMatchObject({
      status: 'SCHEDULED',
      lastError: 'APPOINTMENT_REMINDER_TEMPLATE_UNAVAILABLE',
      messageId: null,
    });
    await s.configureTemplate('APPOINTMENT_REMINDER');
    s.advance(300000);
    await s.runReminder();
    const row = await s.readReminder();
    expect(row.messageId).not.toBeNull();
    await s.outboundWorker.run(String(row.messageId));
    expect((await s.readReminder()).status).toBe('SENT');
  });

  it('sends the enabled two-hour reminder through the same policy and transport', async () => {
    const s = await dueReminder();
    await s.root.update({
      reminder24HourEnabled: false,
      reminder2HourEnabled: true,
    });
    await conditionalTransaction(db, (tx) =>
      new FirebaseReminderPolicyService(db, s.entitlements, () =>
        s.now().getTime(),
      ).sync(tx, s.c.clinicId, s.aid),
    );
    const docs = await s
      .col('reminders')
      .where('appointmentId', '==', s.aid)
      .where('status', '==', 'SCHEDULED')
      .get();
    expect(docs.docs).toHaveLength(1);
    const doc = docs.docs[0];
    if (!doc) throw new Error('TEST_TWO_HOUR_REMINDER_REQUIRED');
    const row = reminderDeliverySchema.parse(doc.data());
    expect(row.reminderType).toBe('2_HOUR');
    s.advance(Date.parse(row.scheduledFor) - s.now().getTime());
    await s.dispatch.run(s.c.clinicId, doc.id);
    const queued = reminderDeliverySchema.parse((await doc.ref.get()).data());
    await s.outboundWorker.run(String(queued.messageId));
    expect((await doc.ref.get()).data()?.status).toBe('SENT');
    expect(s.template).toHaveBeenCalledTimes(1);
  });

  it('retries a known rejection using the same reminder message and encrypted link', async () => {
    const s = await dueReminder();
    await s.runReminder();
    const row = await s.readReminder(),
      id = String(row.messageId);
    s.template.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rejection',
        true,
        {
          sendOutcome: 'KNOWN_REJECTED',
          httpStatus: 429,
          retryAfterSeconds: 10,
        },
      ),
    );
    await s.outboundWorker.run(id);
    const retry = await s.outbound(id);
    expect(retry.status).toBe('PENDING');
    s.advance(Date.parse(retry.nextAttemptAt) - s.now().getTime());
    await s.outboundWorker.run(id);
    expect((await s.readReminder()).status).toBe('SENT');
    expect(s.template).toHaveBeenCalledTimes(2);
    expect(s.template.mock.calls[0]?.[0].components).toEqual(
      s.template.mock.calls[1]?.[0].components,
    );
  });

  it('quarantines uncertain sends and recovers only from signed matching delivery evidence', async () => {
    const s = await dueReminder();
    await s.runReminder();
    const row = await s.readReminder(),
      id = String(row.messageId),
      providerId = 'wamid.reminder.' + randomUUID();
    s.template.mockRejectedValueOnce(
      new Error('Synthetic lost provider response'),
    );
    await s.outboundWorker.run(id);
    await s.notifications.settle(id);
    expect((await s.readReminder()).status).toBe('FAILED');
    await s.runReminder();
    await s.outboundWorker.run(id);
    expect(s.template).toHaveBeenCalledTimes(1);
    const job = await s.outbound(id);
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: job.phoneNumberId },
                  statuses: [
                    {
                      id: providerId,
                      status: 'read',
                      timestamp: String(Math.floor(s.now().getTime() / 1000)),
                      recipient_id: job.peerE164.slice(1),
                      biz_opaque_callback_data: id,
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    await s.webhooks.ingest(raw, s.signWebhook(raw));
    const events = await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    for (const event of events.docs) await s.processor.run(event.id);
    await s.notifications.settle(id);
    expect(await s.readReminder()).toMatchObject({
      status: 'SENT',
      providerMessageId: providerId,
    });
    const grantPointer = (
      await s.grants.pointer(s.c.clinicId, s.aid).get()
    ).data();
    expect(grantPointer?.activeGrantId).toBe(s.activeGrantId);
    expect(s.template).toHaveBeenCalledTimes(1);
  });

  it('does not reverse cancellation from late provider acceptance', async () => {
    const s = await dueReminder();
    await s.runReminder();
    const row = await s.readReminder();
    s.template.mockImplementationOnce(async () => {
      await s.appointments.cancel(s.c.actor, s.c.clinicId, s.aid, {});
      return { providerMessageId: 'wamid.late.' + randomUUID() };
    });
    await s.outboundWorker.run(String(row.messageId));
    expect((await s.readReminder()).status).toBe('CANCELLED');
    expect((await s.job(s.reminderId)).status).toBe('SENT');
  });

  it('uses the queue-session anchor and refuses a closed session at dispatch', async () => {
    const s = await dueReminder(true);
    const appointment = (await s.col('appointments').doc(s.aid).get()).data();
    const sessionRef = s
      .col('tokenQueueSessions')
      .doc(String(appointment?.tokenQueueSessionId));
    expect(Date.parse((await s.readReminder()).scheduledFor)).toBe(
      Date.parse(String((await sessionRef.get()).data()?.startsAt)) - 86400000,
    );
    await s.runReminder();
    await sessionRef.update({ status: 'CLOSED' });
    await s.outboundWorker.run(String((await s.readReminder()).messageId));
    await s.notifications.settle(String((await s.readReminder()).messageId));
    expect(s.template).not.toHaveBeenCalled();
    expect((await s.readReminder()).status).toBe('FAILED');
  });

  it('refuses mismatched tenant records without staging foreign work', async () => {
    const s = await dueReminder();
    await s.reminder.update({ clinicId: randomUUID() });
    await expect(s.runReminder()).rejects.toThrow('REMINDER_TENANT_MISMATCH');
    expect((await s.notifications.ref(s.reminderId).get()).exists).toBe(false);
    expect(s.template).not.toHaveBeenCalled();
    await s.reminder.update({ clinicId: s.c.clinicId, status: 'CANCELLED' });
  });

  it('prior delivery: preserves a pending confirmation instead of superseding its delivery', async () => {
    const s = await dueReminder();
    const id = randomUUID();
    await conditionalTransaction(db, async (tx) => {
      const appointment = await s.grants.appointmentWithin(
        tx,
        s.c.clinicId,
        s.aid,
      );
      const { stageNotificationIntent } =
        await import('../src/patient-portal/notification-records.js');
      stageNotificationIntent(
        tx,
        db,
        appointment.appointment,
        id,
        { type: 'USER', userId: s.c.uid },
        s.now().toISOString(),
      );
    });
    await s.runReminder();
    expect((await s.pointer()).currentJobId).toBe(id);
    expect((await s.readReminder()).notificationId ?? null).toBeNull();
    expect((await s.readReminder()).lastError).toBe(
      'REMINDER_PRIOR_NOTIFICATION_PENDING',
    );
  });

  it('prior delivery: explains an unresolved previous delivery without automatically replacing it', async () => {
    const s = await dueReminder(false, true, 'UNCERTAIN');
    const previous = await s.job();
    await s.runReminder();
    expect((await s.readReminder()).notificationId ?? null).toBeNull();
    expect((await s.readReminder()).lastError).toBe(
      'REMINDER_PRIOR_DELIVERY_UNCERTAIN',
    );
    expect((await s.pointer()).currentJobId).toBe(previous.id);
    expect(s.template).not.toHaveBeenCalled();
  });

  it('expires reminders whose appointment anchor has passed without sending', async () => {
    const s = await dueReminder();
    s.advance(86400001);
    await s.runReminder();
    expect((await s.readReminder()).status).toBe('FAILED');
    expect(s.template).not.toHaveBeenCalled();
  });

  it('persists a bounded scan cursor and wraps past blocked records', async () => {
    const s = await dueReminder();
    const cursor = db.doc('reminderDispatchState/sweep');
    await cursor.delete();
    await s.dispatch.drain();
    expect((await s.readReminder()).messageId).not.toBeNull();
    expect((await cursor.get()).exists).toBe(true);
    await s.dispatch.drain();
    expect((await cursor.get()).exists).toBe(false);
  });
});

describe('native durable appointment confirmation and portal-link delivery', () => {
  it('stages an automatic intent with booking, encrypts the replacement, and activates only after captured provider acceptance', async () => {
    const s = await configured(),
      initial = await s.job();
    expect(initial).toMatchObject({
      source: { type: 'EVENT', eventId: initial.id },
      status: 'PENDING',
      messageId: null,
    });
    const queued = await s.run();
    expect(queued.status).toBe('QUEUED');
    const id = String(queued.messageId);
    expect((await s.outbound(id)).origin).toEqual({
      type: 'APPOINTMENT_NOTIFICATION',
      notificationId: queued.id,
    });
    const message = (await s.col('messages').doc(id).get()).data();
    expect(message).toMatchObject({
      senderType: 'SYSTEM',
      sentByUserId: null,
      textBody: null,
    });
    expect(JSON.stringify(message)).not.toContain('#p=');
    expect(queued.encryptedToken).toBeTruthy();
    await s.resolve(s.grant.portalToken);
    s.text.mockImplementationOnce(async (input) => {
      const token = tokenFrom(input.text);
      await expect(s.resolve(token)).rejects.toMatchObject({
        code: 'PORTAL_LINK_INVALID',
      });
      await s.resolve(s.grant.portalToken);
      return { providerMessageId: 'wamid.notification.' + randomUUID() };
    });
    await Promise.all([s.outboundWorker.run(id), s.outboundWorker.run(id)]);
    expect(s.text).toHaveBeenCalledTimes(1);
    const token = tokenFrom(s.text.mock.calls[0]?.[0].text ?? '');
    await s.resolve(token);
    await expect(s.resolve(s.grant.portalToken)).rejects.toMatchObject({
      code: 'PORTAL_LINK_INVALID',
    });
    expect((await s.job()).status).toBe('SENT');
    expect((await s.outbound(id)).status).toBe('SUCCEEDED');
    const stored = JSON.stringify([
      await s.job(),
      await s.outbound(id),
      message,
      ...(await s.col('auditLogs').get()).docs.map((doc) => doc.data()),
    ]);
    expect(stored).not.toContain(token);
    expect(
      await s.notifications.latestStatus(s.c.actor, s.c.clinicId, s.aid),
    ).toMatchObject({
      status: 'SENT',
      deliveryStatus: 'SENT',
      failureCode: null,
    });
  });

  it('stages only one outbound intent under concurrent notification processing', async () => {
    const s = await configured(),
      before = await s.job();
    await Promise.all(
      Array.from({ length: 6 }, () => s.notifications.run(before.id)),
    );
    const job = await s.job();
    expect(job.attempts).toBe(1);
    const jobs = await db
      .collection('whatsappOutboundJobs')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    expect(
      jobs.docs
        .map((doc) => outboundJobSchema.parse(doc.data()))
        .filter((row) => row.origin.type === 'APPOINTMENT_NOTIFICATION'),
    ).toHaveLength(1);
  });

  it('uses a current approved mapped utility template outside the messaging window', async () => {
    const s = await configured();
    const bp = await s.configureTemplate();
    s.advance(24 * 3600000 + 1);
    const queued = await s.run();
    expect(queued).toMatchObject({ status: 'QUEUED', lastError: null });
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.text).not.toHaveBeenCalled();
    expect(s.template).toHaveBeenCalledTimes(1);
    const input = s.template.mock.calls[0]?.[0];
    expect(input?.templateName).toBe(bp.input.name);
    const raw = JSON.stringify(input?.components);
    await s.resolve(tokenFrom(raw));
    expect(raw).toContain('Synthetic patient doctor');
    expect((await s.job()).status).toBe('SENT');
  });

  it('accepts a completed catalogue refresh when the approved template and configured mappings are unchanged', async () => {
    const s = await configured();
    await s.configureTemplate();
    s.advance(24 * 3600000 + 1);
    const queued = await s.run();
    s.advance(1000);
    await s.refresh();
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.template).toHaveBeenCalledTimes(1);
    expect((await s.job()).status).toBe('SENT');
  });

  it('keeps an existing link active while missing template configuration is blocked, then recovers before dispatch', async () => {
    const s = await configured();
    s.advance(24 * 3600000 + 1);
    const blocked = await s.run();
    expect(blocked).toMatchObject({
      status: 'FAILED',
      workPending: true,
      messageId: null,
      lastError: 'APPOINTMENT_CONFIRMATION_TEMPLATE_UNAVAILABLE',
    });
    await s.resolve(s.grant.portalToken);
    await s.configureTemplate();
    s.advance(300000);
    const queued = await s.run();
    expect(queued.status).toBe('QUEUED');
    expect(queued.attempts).toBe(2);
    await s.outboundWorker.run(String(queued.messageId));
    expect((await s.job()).status).toBe('SENT');
  });

  it('supersedes older queued links without revoking the active link before the newer send', async () => {
    const s = await configured(),
      old = await s.run();
    const fresh = await s.notifications.sendNewLink(
      s.c.actor,
      s.c.clinicId,
      s.aid,
      {},
    );
    await s.resolve(s.grant.portalToken);
    await s.outboundWorker.run(String(old.messageId));
    expect(s.text).not.toHaveBeenCalled();
    const next = await s.job(fresh.notificationId);
    await s.outboundWorker.run(String(next.messageId));
    expect(s.text).toHaveBeenCalledTimes(1);
    await s.resolve(tokenFrom(s.text.mock.calls[0]?.[0].text ?? ''));
    expect((await s.outbound(String(old.messageId))).failureCode).toBe(
      'APPOINTMENT_LINK_SUPERSEDED',
    );
  });

  it('does not activate an older accepted link if a newer request arrives during transport', async () => {
    const s = await configured(),
      old = await s.run();
    s.text.mockImplementationOnce(async () => {
      await s.notifications.sendNewLink(s.c.actor, s.c.clinicId, s.aid, {});
      return { providerMessageId: 'wamid.late.' + randomUUID() };
    });
    await s.outboundWorker.run(String(old.messageId));
    expect(await s.job(old.id)).toMatchObject({
      status: 'SENT',
      lastError: 'APPOINTMENT_LINK_NOT_ACTIVATED',
    });
    await s.resolve(s.grant.portalToken);
    const current = await s.job();
    expect(current.id).not.toBe(old.id);
    await s.outboundWorker.run(String(current.messageId));
    expect((await s.job()).status).toBe('SENT');
    await s.resolve(tokenFrom(s.text.mock.calls.at(-1)?.[0].text ?? ''));
  });

  it.each(['cancel', 'move', 'phone', 'connection', 'plan', 'grant'] as const)(
    'revalidates %s before dispatch',
    async (change) => {
      const s = await configured(),
        queued = await s.run();
      if (change === 'cancel')
        await s.appointments.cancel(s.c.actor, s.c.clinicId, s.aid, {});
      if (change === 'move')
        await s.appointments.reschedule(s.c.actor, s.c.clinicId, s.aid, {
          startAt: s.day + 'T10:00:00.000Z',
        });
      if (change === 'phone')
        await s
          .col('patients')
          .doc(s.session.session.patientId)
          .update({ whatsappE164: '+14155550888' });
      if (change === 'connection') await edit(s.c, { revision: randomUUID() });
      if (change === 'plan') await s.root.update({ status: 'SUSPENDED' });
      if (change === 'grant') await s.issue();
      await s.outboundWorker.run(String(queued.messageId));
      expect(s.text).not.toHaveBeenCalled();
      expect(await s.outbound(String(queued.messageId))).toMatchObject({
        status: 'FAILED',
        attempts: 0,
      });
    },
  );

  it('quarantines an unknown outcome without resending or activating its replacement', async () => {
    const s = await configured(),
      queued = await s.run();
    s.text.mockRejectedValueOnce(new Error('Synthetic unknown response'));
    await s.outboundWorker.run(String(queued.messageId));
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.text).toHaveBeenCalledTimes(1);
    expect((await s.outbound(String(queued.messageId))).status).toBe(
      'UNCERTAIN',
    );
    await s.resolve(s.grant.portalToken);
    expect(
      await s.notifications.latestStatus(s.c.actor, s.c.clinicId, s.aid),
    ).toMatchObject({
      status: 'FAILED',
      failureCode: 'OUTBOUND_RESULT_UNKNOWN',
    });
  });

  it('retries a known rejected attempt with the same encrypted link and activates once', async () => {
    const s = await configured(),
      queued = await s.run();
    s.text.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rejection',
        true,
        {
          sendOutcome: 'KNOWN_REJECTED',
          httpStatus: 429,
          retryAfterSeconds: 10,
        },
      ),
    );
    await s.outboundWorker.run(String(queued.messageId));
    const retry = await s.outbound(String(queued.messageId));
    expect(retry.status).toBe('PENDING');
    await s.resolve(s.grant.portalToken);
    s.advance(Date.parse(retry.nextAttemptAt) - s.now().getTime());
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.text).toHaveBeenCalledTimes(2);
    expect(tokenFrom(s.text.mock.calls[0]?.[0].text ?? '')).toBe(
      tokenFrom(s.text.mock.calls[1]?.[0].text ?? ''),
    );
    expect((await s.job()).status).toBe('SENT');
  });

  it('does not send text after the messaging window expires between staging and dispatch', async () => {
    const s = await configured(),
      queued = await s.run();
    s.advance(24 * 3600000 + 1);
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.text).not.toHaveBeenCalled();
    expect((await s.outbound(String(queued.messageId))).failureCode).toBe(
      'APPOINTMENT_NOTIFICATION_AUTHORITY_CHANGED',
    );
  });

  it('sends transactional confirmation during HUMAN ownership and uses the real queue session/token', async () => {
    const s = await configured(true);
    await s
      .col('conversations')
      .doc(s.source.conversationId)
      .update({ mode: 'HUMAN' });
    const queued = await s.run();
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.text.mock.calls[0]?.[0].text).toContain(
      'Session 09:00–12:00\nYour token: #1',
    );
    expect(
      (await s.col('conversations').doc(s.source.conversationId).get()).data()
        ?.mode,
    ).toBe('HUMAN');
  });

  it('formats stored appointment times in the appointment timezone', async () => {
    const s = await configured();
    await s.col('appointments').doc(s.aid).update({ timezone: 'Asia/Kolkata' });
    const fresh = await s.notifications.sendNewLink(
        s.c.actor,
        s.c.clinicId,
        s.aid,
        {},
      ),
      queued = await s.job(fresh.notificationId);
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.text.mock.calls[0]?.[0].text).toContain('02:30 PM–03:00 PM');
  });

  it('enforces tenant/RBAC and refuses a foreign pointer record stored under a local path', async () => {
    const s = await configured(),
      foreign = await configured();
    await expect(
      s.notifications.latestStatus(foreign.c.actor, s.c.clinicId, s.aid),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await expect(
      s.notifications.sendNewLink(foreign.c.actor, s.c.clinicId, s.aid, {}),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    await s.notifications
      .pointer(s.c.clinicId, s.aid)
      .set(await foreign.pointer());
    await expect(
      s.notifications.latestStatus(s.c.actor, s.c.clinicId, s.aid),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOTIFICATION_INCONSISTENT' });
    const grant = s.notifications.sendNewLink(s.c.actor, s.c.clinicId, s.aid, {
      clinicId: foreign.c.clinicId,
    });
    await expect(grant).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
  });

  it('activates an uncertain send from signed delivery evidence without a second transport attempt', async () => {
    const s = await configured(),
      queued = await s.run(),
      messageId = String(queued.messageId),
      providerId = 'wamid.recovered.' + randomUUID();
    s.text.mockRejectedValueOnce(new Error('Synthetic lost send response'));
    await s.outboundWorker.run(messageId);
    await s.notifications.settle(messageId);
    expect(await s.job()).toMatchObject({
      status: 'FAILED',
      workPending: false,
    });
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: {
                    phone_number_id: (await s.outbound(messageId))
                      .phoneNumberId,
                  },
                  statuses: [
                    {
                      id: providerId,
                      status: 'read',
                      timestamp: String(Math.floor(s.now().getTime() / 1000)),
                      recipient_id: '14155550101',
                      biz_opaque_callback_data: messageId,
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    await s.webhooks.ingest(raw, s.signWebhook(raw));
    const events = await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    for (const event of events.docs) await s.processor.run(event.id);
    expect((await s.outbound(messageId)).status).toBe('SUCCEEDED');
    await s.notifications.settle(messageId);
    await s.notifications.settle(messageId);
    expect(await s.job()).toMatchObject({
      status: 'SENT',
      lastError: null,
      workPending: false,
    });
    await s.resolve(tokenFrom(s.text.mock.calls[0]?.[0].text ?? ''));
    expect(s.text).toHaveBeenCalledTimes(1);
  });

  it('rejects paused template approval at dispatch without exposing or activating a link', async () => {
    const s = await configured();
    await s.configureTemplate();
    s.advance(24 * 3600000 + 1);
    const queued = await s.run();
    const remote = s.remote.find((row) => row.category === 'UTILITY');
    if (!remote) throw new Error('TEST_TEMPLATE_REQUIRED');
    remote.status = 'PAUSED';
    await s.refresh();
    await s.outboundWorker.run(String(queued.messageId));
    expect(s.template).not.toHaveBeenCalled();
    expect((await s.outbound(String(queued.messageId))).status).toBe('FAILED');
    await s.resolve(s.grant.portalToken);
  });

  it('keeps all staged link/message writes uncommitted when encryption fails', async () => {
    const s = await configured();
    const failed = vi
      .spyOn(vault, 'sealPortalToken')
      .mockImplementationOnce(() => {
        throw new Error('Synthetic encryption failure');
      });
    try {
      await s.run();
    } finally {
      failed.mockRestore();
    }
    expect(await s.job()).toMatchObject({
      status: 'FAILED',
      messageId: null,
      grantId: null,
      encryptedToken: null,
    });
    expect(
      (await s.col('portalAccess').doc(s.aid).get()).data()?.pendingGrantId,
    ).toBe(null);
    const jobs = await db
      .collection('whatsappOutboundJobs')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    expect(
      jobs.docs
        .map((doc) => outboundJobSchema.parse(doc.data()))
        .filter((job) => job.origin.type === 'APPOINTMENT_NOTIFICATION'),
    ).toHaveLength(0);
    await s.resolve(s.grant.portalToken);
  });

  it('exposes an unconfigured portal as a durable blocker without staging a send', async () => {
    const s = await configured(),
      before = await s.job();
    const disabled = new FirebaseAppointmentNotifications(
      db,
      access,
      null,
      s.catalogue,
      null,
      s.now,
    );
    await disabled.run(before.id);
    expect(await s.job()).toMatchObject({
      status: 'FAILED',
      lastError: 'PORTAL_NOT_CONFIGURED',
      workPending: true,
      messageId: null,
    });
  });

  it('rechecks current staff permissions instead of trusting an earlier owner actor', async () => {
    const s = await configured();
    await s.root
      .collection('members')
      .doc(s.c.uid)
      .update({
        role: 'RECEPTIONIST',
        overrides: [{ permissionKey: 'APPOINTMENT_WRITE', allowed: false }],
      });
    await expect(
      s.notifications.sendNewLink(s.c.actor, s.c.clinicId, s.aid, {}),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('serves authenticated status/resend HTTP routes without returning portal credentials', async () => {
    const s = await configured(),
      clock = s.now().getTime() + 1002 * 86400000;
    class TrackedLimiter extends AuthRateLimiter {
      override async consume(route: string, address: string, limit = 5) {
        rateKeys.add(
          createHash('sha256')
            .update(JSON.stringify([route, address, Math.floor(clock / 60000)]))
            .digest('hex'),
        );
        await super.consume(route, address, limit);
      }
    }
    const app = createFirebaseApplication({
      access,
      readiness: () => Promise.resolve(),
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new TrackedLimiter(db, () => clock),
      allowedOrigins: [],
      secureCookies: true,
      appointmentNotifications: s.notifications,
    });
    const base = '/api/v1/appointments/' + s.aid;
    await request(app)
      .get(base + '/notification')
      .expect(401);
    const headers = {
      Authorization: 'Bearer ' + s.c.token,
      'X-Clinic-Id': s.c.clinicId,
    };
    const initial = await request(app)
      .get(base + '/notification')
      .set(headers)
      .expect(200);
    expect(initial.body).toMatchObject({
      status: 'PENDING',
      deliveryStatus: null,
    });
    const result = await request(app)
      .post(base + '/send-new-link')
      .set(headers)
      .send({})
      .expect(201);
    expect(Object.keys(result.body as object).sort()).toEqual([
      'notificationId',
      'status',
    ]);
    expect(JSON.stringify(result.body)).not.toContain('portalToken');
    await request(app)
      .post(base + '/send-new-link')
      .set(headers)
      .send({ patientId: randomUUID() })
      .expect(400);
  });
});
