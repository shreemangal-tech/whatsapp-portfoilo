import { createHash, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { PortalRescheduleTarget } from '@clinic/contracts';
import { setup } from './helpers/portal-verification-fixture.js';
import { db, access, authProvider } from './helpers/whatsapp-fixture.js';
import { FirebasePortalActionService } from '../src/patient-portal/portal-actions.service.js';
import { FirebasePortalReadService } from '../src/patient-portal/portal-read.service.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { nativeAppointmentSchema } from '../src/appointments/appointment-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';

const origin = 'https://portal.synthetic.example',
  rateKeys = new Set<string>();
afterEach(async () => {
  const batch = db.batch();
  for (const key of rateKeys) batch.delete(db.doc('authRateLimits/' + key));
  if (rateKeys.size) await batch.commit();
  rateKeys.clear();
});
async function configured(queue = false, verified = true) {
  const s = await setup(false, queue);
  if (verified) {
    const challenge = await s.requestCode();
    await s.verification.verify(
      {
        challengeId: challenge.challengeId,
        code: await s.deliver(challenge.challengeId),
      },
      s.auth,
    );
  }
  const actions = new FirebasePortalActionService(
    s.verification,
    s.appointments,
    'RESCHEDULE',
    s.queues,
  );
  const read = new FirebasePortalReadService(s.sessions, true, true);
  const prepare = (
    target: PortalRescheduleTarget = {
      bookingMode: 'TIME_SLOT',
      startAt: s.day + 'T10:00:00.000Z',
    },
  ) => actions.prepare({ target }, s.auth);
  const commit = (intentId: string, key = randomUUID()) =>
    actions.commit({ intentId }, { ...s.auth, idempotencyKey: key });
  const row = async () =>
    nativeAppointmentSchema.parse(
      (await s.col('appointments').doc(s.aid).get()).data(),
    );
  return { ...s, actions, read, prepare, commit, row };
}
async function queueTarget(s: Awaited<ReturnType<typeof configured>>) {
  const day = new Date(Date.parse(s.day) + 86400000).toISOString().slice(0, 10);
  const options = await s.actions.options(s.auth.sessionToken, {
    localDate: day,
  });
  if (options.bookingMode !== 'TOKEN_QUEUE' || !options.options[0])
    throw new Error('TEST_QUEUE_OPTION_REQUIRED');
  return {
    bookingMode: 'TOKEN_QUEUE' as const,
    queueSessionId: options.options[0].queueSessionId,
  };
}

describe('native portal reschedule options and prepared moves', () => {
  it('returns scoped advisory slots without OTP, hides the unchanged time and rejects identity overrides', async () => {
    const s = await configured(false, false);
    const options = await s.actions.options(s.auth.sessionToken, {
      localDate: s.day,
    });
    expect(options.bookingMode).toBe('TIME_SLOT');
    if (options.bookingMode !== 'TIME_SLOT')
      throw new Error('TEST_SLOT_OPTIONS_REQUIRED');
    expect(options.options.some((o) => o.startAt === s.startAt)).toBe(false);
    expect(
      options.options.some((o) => o.startAt === s.day + 'T10:00:00.000Z'),
    ).toBe(true);
    expect(JSON.stringify(options)).not.toContain(s.session.session.patientId);
    await expect(
      s.actions.options(s.auth.sessionToken, {
        localDate: s.day,
        doctorId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
    await expect(s.prepare()).rejects.toMatchObject({
      code: 'PORTAL_STEP_UP_REQUIRED',
    });
    expect((await s.read.read(s.auth.sessionToken)).capabilities).toEqual({
      canCancel: true,
      canReschedule: true,
      requiresStepUp: true,
    });
  });

  it('moves a slot once, preserves quoted fees/reference, replaces reminders and replays the redacted result', async () => {
    const s = await configured(),
      before = await s.row(),
      intent = await s.prepare(),
      key = randomUUID();
    expect((await s.row()).startAt).toBe(before.startAt);
    expect(await s.commit(intent.intentId, key)).toEqual({
      action: 'RESCHEDULE',
      status: 'CONFIRMED',
    });
    const after = await s.row();
    expect(after).toMatchObject({
      id: s.aid,
      bookingReference: before.bookingReference,
      feeMinor: before.feeMinor,
      currency: before.currency,
      startAt: s.day + 'T10:00:00.000Z',
      endAt: s.day + 'T10:30:00.000Z',
    });
    const reminders = (
      await s.col('reminders').where('appointmentId', '==', s.aid).get()
    ).docs.map((d) => d.data());
    expect(reminders.some((r) => r.status === 'CANCELLED')).toBe(true);
    expect(
      reminders.some(
        (r) =>
          r.status === 'SCHEDULED' &&
          r.scheduledFor ===
            new Date(
              Date.parse(s.day + 'T10:00:00.000Z') - 86400000,
            ).toISOString(),
      ),
    ).toBe(true);
    const event = (
      await s
        .col('appointmentEvents')
        .where('appointmentId', '==', s.aid)
        .where('eventType', '==', 'APPOINTMENT_RESCHEDULED')
        .get()
    ).docs;
    expect(event).toHaveLength(1);
    expect(event[0]?.data()).toMatchObject({
      actorType: 'PATIENT',
      actorUserId: null,
      metadata: { sourcePortalSessionId: s.session.session.id },
    });
    expect(await s.commit(intent.intentId, key)).toEqual({
      action: 'RESCHEDULE',
      status: 'CONFIRMED',
    });
    expect(
      (
        await s
          .col('appointmentEvents')
          .where('appointmentId', '==', s.aid)
          .where('eventType', '==', 'APPOINTMENT_RESCHEDULED')
          .get()
      ).size,
    ).toBe(1);
  });

  it('allows only one concurrent confirmation for two different targets on the same appointment', async () => {
    const s = await configured(),
      first = await s.prepare(),
      second = await s.prepare({
        bookingMode: 'TIME_SLOT',
        startAt: s.day + 'T11:00:00.000Z',
      });
    const results = await Promise.allSettled([
      s.commit(first.intentId),
      s.commit(second.intentId),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(
      (
        await s
          .col('appointmentEvents')
          .where('appointmentId', '==', s.aid)
          .where('eventType', '==', 'APPOINTMENT_RESCHEDULED')
          .get()
      ).size,
    ).toBe(1);
  });

  it('rechecks target capacity after prepare and keeps the old appointment when another patient books it', async () => {
    const s = await configured(),
      intent = await s.prepare();
    const other = await new FirebasePatientsService(db, access, s.now).create(
      s.c.actor,
      s.c.clinicId,
      { name: 'Synthetic competing patient', whatsappE164: '+14155550777' },
    );
    await s.appointments.create(s.c.actor, s.c.clinicId, {
      patientId: other.id,
      doctorId: s.doctor.id,
      serviceId: s.service.id,
      startAt: s.day + 'T10:00:00.000Z',
    });
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'SLOT_UNAVAILABLE',
    });
    expect((await s.row()).startAt).toBe(s.startAt);
    expect((await s.col('portalActionReplays').get()).empty).toBe(true);
  });

  it('rejects a changed target duration after prepare and preserves the appointment', async () => {
    const s = await configured(),
      intent = await s.prepare();
    await s.catalog.updateService(s.c.actor, s.c.clinicId, s.service.id, {
      durationMinutes: 60,
    });
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect((await s.row()).startAt).toBe(s.startAt);
  });

  it('rejects expired and stale source intents', async () => {
    const s = await configured(),
      intent = await s.prepare();
    s.advance(5 * 60000);
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    const fresh = await s.prepare();
    await s.appointments.reschedule(s.c.actor, s.c.clinicId, s.aid, {
      startAt: s.day + 'T11:00:00.000Z',
    });
    await expect(s.commit(fresh.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect((await s.row()).startAt).toBe(s.day + 'T11:00:00.000Z');
  });

  it('does not reuse an idempotency key across cancellation and rescheduling', async () => {
    const s = await configured(),
      cancellation = new FirebasePortalActionService(
        s.verification,
        s.appointments,
      );
    const cancel = await cancellation.prepare({}, s.auth),
      move = await s.prepare(),
      key = randomUUID();
    await s.commit(move.intentId, key);
    await expect(
      cancellation.commit(
        { intentId: cancel.intentId },
        { ...s.auth, idempotencyKey: key },
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_IDEMPOTENCY_CONFLICT' });
    await expect(
      cancellation.commit(
        { intentId: move.intentId },
        { ...s.auth, idempotencyKey: randomUUID() },
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_ACTION_UNAVAILABLE' });
    expect((await s.row()).status).toBe('CONFIRMED');
  });

  it('rejects another clinic intent and a same-mode change to a foreign queue session', async () => {
    const s = await configured(true),
      foreign = await configured(true),
      foreignTarget = await queueTarget(foreign);
    await expect(s.prepare(foreignTarget)).rejects.toBeDefined();
    const intent = await foreign.prepare(foreignTarget);
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect((await s.row()).startAt).toBe(s.startAt);
  });

  it('materializes real queue options and moves the same entry to the target queue atomically', async () => {
    const s = await configured(true),
      before = await s.row(),
      target = await queueTarget(s),
      intent = await s.prepare(target);
    expect((await s.row()).tokenQueueSessionId).toBe(
      before.tokenQueueSessionId,
    );
    await s.commit(intent.intentId);
    const after = await s.row();
    expect(after).toMatchObject({
      id: s.aid,
      tokenQueueEntryId: before.tokenQueueEntryId,
      tokenQueueSessionId: target.queueSessionId,
      bookingReference: before.bookingReference,
      feeMinor: before.feeMinor,
    });
    const entry = await s
      .col('tokenQueueEntries')
      .doc(String(after.tokenQueueEntryId))
      .get();
    expect(entry.data()).toMatchObject({
      appointmentId: s.aid,
      queueSessionId: target.queueSessionId,
      status: 'WAITING',
      tokenNumber: 1,
    });
    const targetRow = (
      await s.col('tokenQueueSessions').doc(target.queueSessionId).get()
    ).data();
    expect(targetRow?.nextTokenNumber).toBe(2);
    expect(
      (await s.grants.grant(s.c.clinicId, s.grant.grantId).get()).data()
        ?.expiresAt,
    ).toBe(
      new Date(
        Date.parse(String(targetRow?.endsAt)) + 7 * 86400000,
      ).toISOString(),
    );
  });

  it('keeps the old queue entry if reception closes the target queue after prepare', async () => {
    const s = await configured(true),
      before = await s.row(),
      target = await queueTarget(s),
      intent = await s.prepare(target);
    await s.queues.close(s.c.actor, s.c.clinicId, target.queueSessionId);
    await expect(s.commit(intent.intentId)).rejects.toBeDefined();
    expect((await s.row()).tokenQueueSessionId).toBe(
      before.tokenQueueSessionId,
    );
    expect(
      (
        await s
          .col('tokenQueueEntries')
          .doc(String(before.tokenQueueEntryId))
          .get()
      ).data()?.status,
    ).toBe('WAITING');
  });

  it('rejects a queue move after the old queue calls the patient', async () => {
    const s = await configured(true),
      target = await queueTarget(s),
      intent = await s.prepare(target),
      before = await s.row();
    await s.queues.callFirst(
      s.c.actor,
      s.c.clinicId,
      before.tokenQueueSessionId,
    );
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect(
      (await s.read.read(s.auth.sessionToken)).capabilities.canReschedule,
    ).toBe(false);
  });

  it('rejects switching booking mode, selecting the unchanged slot, and extra body authority', async () => {
    const s = await configured();
    await expect(
      s.prepare({ bookingMode: 'TOKEN_QUEUE', queueSessionId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'PORTAL_ACTION_UNAVAILABLE' });
    await expect(
      s.prepare({ bookingMode: 'TIME_SLOT', startAt: s.startAt }),
    ).rejects.toMatchObject({ code: 'PORTAL_ACTION_UNAVAILABLE' });
    await expect(
      s.actions.prepare(
        {
          target: {
            bookingMode: 'TIME_SLOT',
            startAt: s.day + 'T10:00:00.000Z',
          },
          patientId: randomUUID(),
        },
        s.auth,
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
  });

  it('keeps HELD appointments cancellable without promising a confirmed reschedule result', async () => {
    const s = await configured();
    await s.col('appointments').doc(s.aid).update({ status: 'HELD' });
    expect((await s.read.read(s.auth.sessionToken)).capabilities).toEqual({
      canCancel: true,
      canReschedule: false,
      requiresStepUp: true,
    });
    await expect(s.prepare()).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
  });

  it('serves scoped HTTP options and protected prepare/commit without browser identity parameters', async () => {
    const s = await configured(),
      clock = s.now().getTime() + 1001 * 86400000;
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
      allowedOrigins: [origin],
      secureCookies: true,
      portal: {
        read: s.read,
        security: s.security,
        verification: s.verification,
        rescheduling: s.actions,
      },
    });
    const base = '/api/v1/patient-portal',
      cookie = '__Host-clinic_portal_session=' + s.auth.sessionToken;
    await request(app)
      .get(base + '/reschedule/options')
      .query({ localDate: s.day })
      .expect(401);
    await request(app)
      .get(base + '/reschedule/options')
      .set('Cookie', cookie)
      .query({ localDate: s.day, clinicId: randomUUID() })
      .expect(400);
    const options = await request(app)
      .get(base + '/reschedule/options')
      .set('Cookie', cookie)
      .set('X-Clinic-Id', randomUUID())
      .query({ localDate: s.day })
      .expect(200);
    expect(options.body).toMatchObject({
      bookingMode: 'TIME_SLOT',
      localDate: s.day,
    });
    const alias = await request(app)
      .get(base + '/reschedule-options')
      .set('Cookie', cookie)
      .query({ localDate: s.day })
      .expect(200);
    expect(alias.body).toEqual(options.body);
    const body = {
      target: { bookingMode: 'TIME_SLOT', startAt: s.day + 'T10:00:00.000Z' },
    };
    await request(app)
      .post(base + '/actions/reschedule/prepare')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(body)
      .expect(403);
    const prepared = await request(app)
      .post(base + '/actions/reschedule/prepare')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-Portal-Csrf', s.auth.csrfToken)
      .send(body)
      .expect(201);
    const intentId = (prepared.body as { intentId: string }).intentId;
    const result = await request(app)
      .post(base + '/actions/reschedule/commit')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-Portal-Csrf', s.auth.csrfToken)
      .set('Idempotency-Key', randomUUID())
      .send({ intentId })
      .expect(200);
    expect(result.body).toEqual({ action: 'RESCHEDULE', status: 'CONFIRMED' });
  });
});
