import { createHash, randomUUID } from 'node:crypto';
import { afterEach, describe, it, expect } from 'vitest';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { conditionalTransaction } from '@clinic/firestore';
import { patientPortalAppointmentSchema } from '@clinic/contracts';
import { setup as patientSetup } from './helpers/patient-appointment-fixture.js';
import { configured } from './helpers/workflow-fixture.js';
import { db, access, authProvider } from './helpers/whatsapp-fixture.js';
import { FirebasePortalGrantService } from '../src/patient-portal/portal-grants.service.js';
import { FirebasePortalSessionService } from '../src/patient-portal/portal-sessions.service.js';
import { FirebasePortalReadService } from '../src/patient-portal/portal-read.service.js';
import { FirebasePortalSecurityService } from '../src/patient-portal/portal-security.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';

const origin = 'https://portal.synthetic.example',
  base = '/api/v1/patient-portal';
const limitKeys = new Set<string>();
let fixtureSequence = 0;
afterEach(async () => {
  if (!limitKeys.size) return;
  const batch = db.batch();
  for (const key of limitKeys) batch.delete(db.doc('authRateLimits/' + key));
  await batch.commit();
  limitKeys.clear();
});
function cookie(response: Response) {
  const headers = z.array(z.string()).parse(response.headers['set-cookie']);
  const first = headers[0]?.split(';')[0];
  if (!first) throw new Error('TEST_PORTAL_COOKIE_REQUIRED');
  return first;
}
async function setup() {
  const s = await patientSetup(),
    booked = await s.book();
  return attach(s, booked.id);
}
function attach(s: Awaited<ReturnType<typeof patientSetup>>, aid: string) {
  const grants = new FirebasePortalGrantService(
      db,
      access,
      { baseUrl: origin, mode: 'emulator' },
      s.bots,
      s.now,
    ),
    sessions = new FirebasePortalSessionService(grants),
    read = new FirebasePortalReadService(sessions),
    security = new FirebasePortalSecurityService(sessions);
  const limitNow = s.now().getTime() + ++fixtureSequence * 86400000;
  class TrackedLimiter extends AuthRateLimiter {
    override async consume(route: string, address: string, limit = 5) {
      limitKeys.add(
        createHash('sha256')
          .update(
            JSON.stringify([route, address, Math.floor(limitNow / 60000)]),
          )
          .digest('hex'),
      );
      await super.consume(route, address, limit);
    }
  }
  const limiter = new TrackedLimiter(db, () => limitNow);
  const application = (enabled = true) =>
    createFirebaseApplication({
      access,
      readiness: () => Promise.resolve(),
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: limiter,
      allowedOrigins: [origin, 'https://admin.synthetic.example'],
      secureCookies: true,
      ...(enabled ? { portal: { read, security } } : {}),
    });
  const app = application();
  const issue = () =>
    conditionalTransaction(db, async (tx) => {
      const plan = await grants.prepareStaffIssue(
        tx,
        s.c.actor,
        s.c.clinicId,
        aid,
      );
      plan.apply();
      return plan;
    });
  const exchange = async () => {
    const grant = await issue();
    const response = await request(app)
      .post(base + '/exchange')
      .set('Origin', origin)
      .send({ portalToken: grant.portalToken })
      .expect(200);
    return {
      grant,
      response,
      cookie: cookie(response),
      dto: patientPortalAppointmentSchema.parse(response.body),
    };
  };
  return {
    ...s,
    aid,
    grants,
    sessions,
    read,
    security,
    app,
    application,
    issue,
    exchange,
  };
}

describe('public Firebase patient portal reads', () => {
  it('returns a redacted current DTO and a secure host-only cookie without credentials in JSON', async () => {
    const s = await setup();
    const appointment = (await s.col('appointments').doc(s.aid).get()).data();
    await s
      .col('patients')
      .doc(appointment?.patientId as string)
      .update({
        name: 'Synthetic Private Patient',
        email: 'private@synthetic.example',
      });
    const result = await s.exchange(),
      text = JSON.stringify(result.dto);
    expect(result.response.headers['cache-control']).toBe('no-store');
    expect(result.dto.appointment.patient).toEqual({
      displayName: 'Synthetic P.',
      maskedWhatsapp: '••••••0101',
    });
    const header =
      z.array(z.string()).parse(result.response.headers['set-cookie'])[0] ?? '';
    for (const flag of [
      '__Host-clinic_portal_session=',
      'HttpOnly',
      'Secure',
      'SameSite=Strict',
      'Path=/',
    ])
      expect(header).toContain(flag);
    expect(header).not.toContain('Domain=');
    for (const secret of [
      result.grant.portalToken,
      result.cookie.split('=')[1],
      s.aid,
      s.c.clinicId,
      'private@synthetic.example',
      '+14155550101',
    ])
      if (secret) expect(text).not.toContain(secret);
    expect(result.dto.capabilities).toEqual({
      canCancel: false,
      canReschedule: false,
      requiresStepUp: false,
    });
    const next = await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .expect(200);
    expect(
      patientPortalAppointmentSchema.parse(next.body).appointment
        .bookingReference,
    ).toBe(result.dto.appointment.bookingReference);
  });

  it('uses appointment-local times and quoted fees after catalog terms and clinic contact change', async () => {
    const s = await setup();
    await s.col('appointments').doc(s.aid).update({ timezone: 'Asia/Kolkata' });
    await s.catalog.updateService(s.c.actor, s.c.clinicId, s.service.id, {
      feeMinor: 90000,
    });
    await s.root.update({
      name: 'Current configured clinic',
      phone: '+14155550999',
      addressLine1: 'Configured address',
      city: 'Configured city',
    });
    const result = await s.exchange();
    expect(result.dto.appointment).toMatchObject({
      bookingMode: 'TIME_SLOT',
      timeSlot: { startLocalTime: '14:30', endLocalTime: '15:00' },
      service: { feeMinor: 35000, currency: 'INR' },
      clinic: {
        name: 'Current configured clinic',
        phone: '+14155550999',
        address: 'Configured address, Configured city',
      },
    });
  });

  it('does not use a bearer or client clinic header to select the appointment', async () => {
    const s = await setup(),
      result = await s.exchange();
    await request(s.app)
      .get(base + '/appointment')
      .set('Authorization', 'Bearer synthetic')
      .expect(401);
    const response = await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .set('X-Clinic-Id', randomUUID())
      .expect(200);
    expect(
      patientPortalAppointmentSchema.parse(response.body).appointment
        .bookingReference,
    ).toBe(result.dto.appointment.bookingReference);
    await request(s.app)
      .get(base + '/appointment?clinicId=' + randomUUID())
      .set('Cookie', result.cookie)
      .expect(400);
  });

  it('rejects missing, malformed and duplicate portal cookies', async () => {
    const s = await setup(),
      result = await s.exchange();
    await request(s.app)
      .get(base + '/appointment')
      .expect(401);
    await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', '__Host-clinic_portal_session=invalid')
      .expect(401);
    await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie + '; ' + result.cookie)
      .expect(401);
  });

  it('checks exact portal origin even when another admin origin is globally allowed', async () => {
    const s = await setup(),
      result = await s.exchange();
    await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .set('Origin', 'https://admin.synthetic.example')
      .expect(403);
    await request(s.app)
      .get(base + '/csrf')
      .set('Cookie', result.cookie)
      .expect(403);
    await request(s.app)
      .post(base + '/exchange')
      .send({ portalToken: result.grant.portalToken })
      .expect(403);
  });

  it('rejects non-JSON and extra authority input during exchange without setting a cookie', async () => {
    const s = await setup(),
      grant = await s.issue();
    const extra = await request(s.app)
      .post(base + '/exchange')
      .set('Origin', origin)
      .send({ portalToken: grant.portalToken, patientId: randomUUID() })
      .expect(400);
    expect(extra.headers['set-cookie']).toBeUndefined();
    await request(s.app)
      .post(base + '/exchange')
      .set('Origin', origin)
      .set('Content-Type', 'text/plain')
      .send(grant.portalToken)
      .expect(403);
  });

  it('authenticates CSRF-protected logout atomically and clears the matching cookie', async () => {
    const s = await setup(),
      result = await s.exchange();
    await request(s.app)
      .post(base + '/logout')
      .set('Cookie', result.cookie)
      .set('Origin', origin)
      .send({})
      .expect(403);
    await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .expect(200);
    const csrf = await request(s.app)
      .get(base + '/csrf')
      .set('Cookie', result.cookie)
      .set('Origin', origin)
      .expect(200);
    const token = z
      .object({ csrfToken: z.string() })
      .parse(csrf.body).csrfToken;
    const out = await request(s.app)
      .post(base + '/logout')
      .set('Cookie', result.cookie)
      .set('Origin', origin)
      .set('X-Portal-Csrf', token)
      .send({})
      .expect(204);
    expect(z.array(z.string()).parse(out.headers['set-cookie'])[0]).toContain(
      '__Host-clinic_portal_session=;',
    );
    await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .expect(401);
  });

  it('supports credentialed CSRF preflight and returns a stable unconfigured response', async () => {
    const s = await setup();
    const preflight = await request(s.app)
      .options(base + '/logout')
      .set('Origin', origin)
      .set('Access-Control-Request-Headers', 'x-portal-csrf')
      .expect(204);
    expect(preflight.headers['access-control-allow-headers']).toContain(
      'X-Portal-Csrf',
    );
    expect(preflight.headers['access-control-allow-credentials']).toBe('true');
    const response = await request(s.application(false))
      .get(base + '/appointment')
      .expect(503);
    expect(z.object({ code: z.string() }).parse(response.body).code).toBe(
      'PORTAL_NOT_CONFIGURED',
    );
  });

  it('does not create a session or cookie when the current read model has a foreign reference', async () => {
    const s = await setup(),
      grant = await s.issue();
    await s.col('doctors').doc(s.doctor.id).update({ clinicId: randomUUID() });
    const response = await request(s.app)
      .post(base + '/exchange')
      .set('Origin', origin)
      .send({ portalToken: grant.portalToken })
      .expect(503);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(
      (
        await db
          .collection('portalSessions')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
  });

  it('applies durable exchange throttling using transport address despite spoofed forwarded headers', async () => {
    const s = await setup(),
      grant = await s.issue();
    for (let index = 0; index < 10; index++)
      await request(s.app)
        .post(base + '/exchange')
        .set('Origin', origin)
        .set('X-Forwarded-For', '192.0.2.' + String(index))
        .send({ portalToken: grant.portalToken })
        .expect(200);
    await request(s.app)
      .post(base + '/exchange')
      .set('Origin', origin)
      .set('X-Forwarded-For', '192.0.2.200')
      .send({ portalToken: grant.portalToken })
      .expect(429);
    expect(
      (
        await db
          .collection('portalSessions')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).size,
    ).toBe(10);
  });

  it('shows cancellation and supports historical inactive doctors or absent services', async () => {
    const s = await setup(),
      result = await s.exchange();
    await s.appointments.cancel(s.c.actor, s.c.clinicId, s.aid, {});
    await s.col('doctors').doc(s.doctor.id).update({ isActive: false });
    await s.col('appointments').doc(s.aid).update({ serviceId: null });
    const response = await request(s.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .expect(200);
    expect(
      patientPortalAppointmentSchema.parse(response.body).appointment,
    ).toMatchObject({
      status: 'CANCELLED',
      service: null,
      doctor: { name: s.doctor.name },
    });
  });

  it('reads current queue counts without cancelled entries or other patients details', async () => {
    const s = await configured(true, true, true),
      confirmation = await s.confirmation();
    await s.pick(confirmation.message, 'Confirm booking');
    const first = (await s.col('appointments').get()).docs[0];
    if (!first) throw new Error('TEST_QUEUE_APPOINTMENT_REQUIRED');
    const sessionId = first.data().tokenQueueSessionId as string,
      booked = [];
    for (const phone of ['14155550102', '14155550103']) {
      const source = await s.ingest(phone);
      const patientId = (
        await s.col('conversations').doc(source.conversationId).get()
      ).data()?.patientId as string;
      booked.push(
        await s.queues.book(s.c.actor, s.c.clinicId, {
          patientId,
          queueSessionId: sessionId,
          serviceId: s.service.id,
        }),
      );
    }
    const second = booked[0],
      third = booked[1];
    if (!second || !third) throw new Error('TEST_QUEUE_BOOKINGS_REQUIRED');
    await s.queues.callFirst(s.c.actor, s.c.clinicId, sessionId);
    const q = attach(s, third.appointmentId),
      result = await q.exchange();
    expect(result.dto.appointment).toMatchObject({
      bookingMode: 'TOKEN_QUEUE',
      token: { currentTokenNumber: 1, patientsAhead: 2, yourTokenNumber: 3 },
    });
    await s.appointments.cancel(
      s.c.actor,
      s.c.clinicId,
      second.appointmentId,
      {},
    );
    const response = await request(q.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .expect(200);
    const dto = patientPortalAppointmentSchema.parse(response.body);
    expect(dto.appointment).toMatchObject({
      token: { currentTokenNumber: 1, patientsAhead: 1, yourTokenNumber: 3 },
    });
    expect(JSON.stringify(dto)).not.toContain(first.id);
    expect(JSON.stringify(dto)).not.toContain('+14155550102');
    const secondEntry = (
      await s
        .col('tokenQueueEntries')
        .where('appointmentId', '==', second.appointmentId)
        .get()
    ).docs[0];
    if (!secondEntry) throw new Error('TEST_SECOND_QUEUE_ENTRY_REQUIRED');
    await secondEntry.ref.update({ status: 'CURRENT' });
    await request(q.app)
      .get(base + '/appointment')
      .set('Cookie', result.cookie)
      .expect(503);
  });
});
