import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { hashPortalCredential } from '@clinic/security';
import { setup } from './helpers/portal-verification-fixture.js';
import { db, access, authProvider, vault } from './helpers/whatsapp-fixture.js';
import { FirebasePortalActionService } from '../src/patient-portal/portal-actions.service.js';
import { FirebasePortalReadService } from '../src/patient-portal/portal-read.service.js';
import { FirebasePortalVerificationService } from '../src/patient-portal/portal-verification.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';

const origin = 'https://portal.synthetic.example';
const rateKeys = new Set<string>();
// Conditional reads can refresh internal fences without changing domain state.
function semantic(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(semantic);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== '_commitFence')
        .map(([key, item]) => [key, semantic(item)]),
    );
  return value;
}
afterEach(async () => {
  const batch = db.batch();
  for (const key of rateKeys) batch.delete(db.doc('authRateLimits/' + key));
  if (rateKeys.size) await batch.commit();
  rateKeys.clear();
});
async function configured(queue = false, verify = true) {
  const s = await setup(false, queue);
  const cancellation = new FirebasePortalActionService(
    s.verification,
    s.appointments,
  );
  if (verify) {
    const challenge = await s.requestCode();
    await s.verification.verify(
      {
        challengeId: challenge.challengeId,
        code: await s.deliver(challenge.challengeId),
      },
      s.auth,
    );
  }
  const read = new FirebasePortalReadService(s.sessions, true);
  const prepare = () => cancellation.prepare({}, s.auth);
  const commit = (intentId: string, key = randomUUID()) =>
    cancellation.commit({ intentId }, { ...s.auth, idempotencyKey: key });
  return { ...s, cancellation, read, prepare, commit };
}
async function rows(s: Awaited<ReturnType<typeof configured>>) {
  return {
    appointment: (await s.col('appointments').doc(s.aid).get()).data(),
    events: (
      await s.col('appointmentEvents').where('appointmentId', '==', s.aid).get()
    ).docs.map((d) => d.data()),
    reminders: (
      await s.col('reminders').where('appointmentId', '==', s.aid).get()
    ).docs.map((d) => d.data()),
    replays: (await s.col('portalActionReplays').get()).docs.map((d) =>
      d.data(),
    ),
  };
}

describe('native portal prepared cancellation', () => {
  it('cancels once with real patient provenance, reminder invalidation and a readable historical portal', async () => {
    const s = await configured(),
      before = await rows(s);
    expect(before.reminders.some((r) => r.status === 'SCHEDULED')).toBe(true);
    expect((await s.read.read(s.auth.sessionToken)).capabilities).toEqual({
      canCancel: true,
      canReschedule: false,
      requiresStepUp: true,
    });
    const intent = await s.prepare();
    expect((await rows(s)).appointment?.status).toBe('CONFIRMED');
    const key = randomUUID();
    expect(await s.commit(intent.intentId, key)).toEqual({
      action: 'CANCEL',
      status: 'CANCELLED',
    });
    const after = await rows(s);
    expect(after.appointment?.status).toBe('CANCELLED');
    expect(after.reminders.every((r) => r.status === 'CANCELLED')).toBe(true);
    const events = after.events.filter(
      (e) => e.eventType === 'APPOINTMENT_CANCELLED',
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorType: 'PATIENT',
      actorUserId: null,
      metadata: {
        patientId: s.session.session.patientId,
        sourcePortalSessionId: s.session.session.id,
      },
    });
    expect(events[0]?.metadata).not.toHaveProperty('sourceAutomationJobId');
    expect(after.replays).toHaveLength(1);
    const stored = JSON.stringify(after.replays);
    expect(stored).not.toContain(s.auth.sessionToken);
    expect(stored).not.toContain(s.auth.csrfToken);
    const portal = await s.read.read(s.auth.sessionToken);
    expect(portal.appointment.status).toBe('CANCELLED');
    expect(portal.capabilities.canCancel).toBe(false);
    expect(await s.commit(intent.intentId, key)).toEqual({
      action: 'CANCEL',
      status: 'CANCELLED',
    });
    expect(semantic(await rows(s))).toEqual(semantic(after));
  });

  it('makes concurrent same-key commits idempotent and rejects a fresh key on a consumed intent', async () => {
    const s = await configured(),
      intent = await s.prepare(),
      key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => s.commit(intent.intentId, key)),
    );
    expect(results.every((r) => r.status === 'CANCELLED')).toBe(true);
    const after = await rows(s);
    expect(
      after.events.filter((e) => e.eventType === 'APPOINTMENT_CANCELLED'),
    ).toHaveLength(1);
    expect(after.replays).toHaveLength(1);
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
  });

  it('rejects reusing the same key for a different prepared intent', async () => {
    const s = await configured(),
      first = await s.prepare(),
      second = await s.prepare(),
      key = randomUUID();
    await s.commit(first.intentId, key);
    await expect(s.commit(second.intentId, key)).rejects.toMatchObject({
      code: 'PORTAL_IDEMPOTENCY_CONFLICT',
    });
  });

  it('does not allow another session or clinic to consume a valid intent', async () => {
    const s = await configured(),
      foreign = await configured(),
      intent = await s.prepare(),
      other = await s.newSession();
    const challenge = await s.verification.request({}, other.auth);
    await s.verification.verify(
      {
        challengeId: challenge.challengeId,
        code: await s.deliver(challenge.challengeId),
      },
      other.auth,
    );
    await expect(
      s.cancellation.commit(
        { intentId: intent.intentId },
        { ...other.auth, idempotencyKey: randomUUID() },
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_ACTION_UNAVAILABLE' });
    await expect(foreign.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect((await rows(s)).appointment?.status).toBe('CONFIRMED');
    expect((await rows(foreign)).appointment?.status).toBe('CONFIRMED');
  });

  it('rejects an intent at its exact five-minute expiry', async () => {
    const s = await configured(),
      intent = await s.prepare();
    s.advance(Date.parse(intent.expiresAt) - s.now().getTime());
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect((await rows(s)).appointment?.status).toBe('CONFIRMED');
  });

  it('rejects stale confirmation after a staff reschedule without losing the new appointment', async () => {
    const s = await configured(),
      intent = await s.prepare();
    await s.appointments.reschedule(s.c.actor, s.c.clinicId, s.aid, {
      startAt: s.day + 'T10:00:00.000Z',
    });
    const before = await rows(s);
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect(semantic(await rows(s))).toEqual(semantic(before));
  });

  it('cancels a WAITING queue entry and its appointment together', async () => {
    const s = await configured(true),
      intent = await s.prepare();
    await s.commit(intent.intentId);
    const after = await rows(s);
    expect(after.appointment?.status).toBe('CANCELLED');
    const entry = await s
      .col('tokenQueueEntries')
      .where('appointmentId', '==', s.aid)
      .get();
    expect(entry.docs[0]?.data().status).toBe('CANCELLED');
    expect(after.reminders.every((r) => r.status === 'CANCELLED')).toBe(true);
  });

  it('rejects a queue confirmation once reception has called the patient', async () => {
    const s = await configured(true),
      intent = await s.prepare();
    const appointment = (await rows(s)).appointment;
    await s.queues.callFirst(
      s.c.actor,
      s.c.clinicId,
      appointment?.tokenQueueSessionId,
    );
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_ACTION_UNAVAILABLE',
    });
    expect(
      (await s.read.read(s.auth.sessionToken)).capabilities.canCancel,
    ).toBe(false);
    expect((await rows(s)).appointment?.status).toBe('CONFIRMED');
  });

  it.each([
    'phone',
    'configuration',
    'logout',
    'rotation',
    'plan',
    'expired',
  ] as const)(
    'rechecks %s authority after prepare, before mutation',
    async (change) => {
      const s = await configured(),
        intent = await s.prepare();
      let service = s.cancellation;
      if (change === 'phone')
        await s
          .col('patients')
          .doc(s.session.session.patientId)
          .update({ whatsappE164: '+14155550999' });
      if (change === 'configuration')
        service = new FirebasePortalActionService(
          new FirebasePortalVerificationService(
            s.security,
            s.catalogue,
            vault,
            { ...s.config, pepper: randomBytes(32).toString('base64url') },
          ),
          s.appointments,
        );
      if (change === 'logout') await s.sessions.logout(s.auth.sessionToken);
      if (change === 'rotation') await s.issue();
      if (change === 'plan') await s.root.update({ status: 'SUSPENDED' });
      if (change === 'expired') s.advance(10 * 60000);
      const before = await rows(s);
      await expect(
        service.commit(
          { intentId: intent.intentId },
          { ...s.auth, idempotencyKey: randomUUID() },
        ),
      ).rejects.toBeDefined();
      expect(semantic(await rows(s))).toEqual(semantic(before));
    },
  );

  it('permits verified step-up after code expiry but rejects it at ten minutes despite a fresh intent', async () => {
    const s = await configured();
    s.advance(6 * 60000);
    const intent = await s.prepare();
    s.advance(4 * 60000);
    expect(Date.parse(intent.expiresAt)).toBeGreaterThan(s.now().getTime());
    await expect(s.commit(intent.intentId)).rejects.toMatchObject({
      code: 'PORTAL_STEP_UP_REQUIRED',
    });
    expect((await rows(s)).appointment?.status).toBe('CONFIRMED');
  });

  it('requires a real verified challenge, valid CSRF and strict identity-free inputs', async () => {
    const s = await configured(false, false);
    await expect(s.prepare()).rejects.toMatchObject({
      code: 'PORTAL_STEP_UP_REQUIRED',
    });
    await s.sessions
      .ref(hashPortalCredential(s.auth.sessionToken))
      .update({ stepUpVerifiedAt: s.now().toISOString() });
    await expect(s.prepare()).rejects.toMatchObject({
      code: 'PORTAL_STEP_UP_REQUIRED',
    });
    await expect(
      s.cancellation.prepare({ appointmentId: s.aid }, s.auth),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
    await expect(
      s.cancellation.prepare({}, { ...s.auth, csrfToken: 'invalid' }),
    ).rejects.toMatchObject({ code: 'PORTAL_SECURITY_REQUIRED' });
    await expect(
      s.cancellation.commit(
        { intentId: randomUUID() },
        { ...s.auth, idempotencyKey: 'invalid' },
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
    expect((await s.col('portalActionIntents').get()).empty).toBe(true);
  });

  it('protects HTTP prepare/commit and returns a redacted idempotent cancellation', async () => {
    const s = await configured(),
      clock = s.now().getTime() + 1000 * 86400000;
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
        cancellation: s.cancellation,
      },
    });
    const base = '/api/v1/patient-portal/actions/cancel',
      cookie = '__Host-clinic_portal_session=' + s.auth.sessionToken;
    await request(app)
      .post(base + '/prepare')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({})
      .expect(403);
    const prepared = await request(app)
      .post(base + '/prepare')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-Portal-Csrf', s.auth.csrfToken)
      .send({})
      .expect(201);
    const intentId = (prepared.body as { intentId: string }).intentId,
      key = randomUUID();
    await request(app)
      .post(base + '/commit')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-Portal-Csrf', s.auth.csrfToken)
      .send({ intentId })
      .expect(400);
    for (let n = 0; n < 2; n++) {
      const committed = await request(app)
        .post(base + '/commit')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .set('X-Portal-Csrf', s.auth.csrfToken)
        .set('Idempotency-Key', key)
        .send({ intentId })
        .expect(200);
      expect(committed.body).toEqual({ action: 'CANCEL', status: 'CANCELLED' });
    }
  });
});
