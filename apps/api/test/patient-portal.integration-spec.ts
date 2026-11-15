import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { patientPortalAppointmentSchema } from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import { PORTAL_SESSION_COOKIE_NAME } from '../src/patient-portal/patient-portal.constants.js';
import { hashPortalCredential } from '../src/patient-portal/portal-credential.js';
import { PortalGrantService } from '../src/patient-portal/portal-grant.service.js';
import { PortalSessionService } from '../src/patient-portal/portal-session.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for patient portal integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.PATIENT_PORTAL_BASE_URL = 'https://portal.example.test';
process.env.TRUST_PROXY_HOPS = '1';

describe('patient portal grant and session security', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let grants: PortalGrantService;
  let sessions: PortalSessionService;
  let clinicId: string;
  let otherClinicId: string;
  let doctorId: string;
  let serviceId: string;
  let patientId: string;
  const suffix = randomUUID();
  let sourceSequence = 10;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    grants = app.get(PortalGrantService);
    sessions = app.get(PortalSessionService);

    const fixture = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          addressLine1: '11 Privacy Avenue',
          city: 'Seattle',
          country: 'US',
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          email: 'private-clinic-email@example.test',
          latitude: 47.6062,
          longitude: -122.3321,
          name: 'Portal Security Clinic',
          phone: '+12065550100',
          slug: `portal-security-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Unrelated Clinic Secret',
          slug: `portal-security-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 12500,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Dr. Portal',
          specialization: 'Family Medicine',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          feeMinor: 12500,
          name: 'Standard Visit',
        },
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          email: 'rahul.private@example.test',
          name: 'Rahul Sharma',
          whatsappE164: '+12065551234',
        },
      });
      const unrelatedPatient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          email: 'unrelated-secret@example.test',
          name: 'Unrelated Patient Secret',
          whatsappE164: '+12065559999',
        },
      });
      await transaction.appointment.create({
        data: {
          bookingReference: `UNRELATED-${suffix}`,
          clinicId: clinic.id,
          currency: 'USD',
          doctorId: doctor.id,
          endAt: future(4, 11),
          feeMinor: 12500,
          patientId: unrelatedPatient.id,
          serviceId: service.id,
          source: 'ADMIN',
          startAt: future(4, 10),
          status: 'CONFIRMED',
          timezone: 'America/Los_Angeles',
        },
      });
      return { clinic, doctor, otherClinic, patient, service };
    });
    clinicId = fixture.clinic.id;
    otherClinicId = fixture.otherClinic.id;
    doctorId = fixture.doctor.id;
    serviceId = fixture.service.id;
    patientId = fixture.patient.id;
  });

  afterAll(async () => {
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  it('issues hash-only fragment grants and exchanges them for hardened hash-only sessions', async () => {
    const appointmentId = await createAppointment('TIME_SLOT');
    const issued = await grants.issueForAppointment(clinicId, appointmentId, {
      actorType: 'SYSTEM',
    });
    const url = new URL(issued.portalUrl);

    expect(url.origin + url.pathname).toBe('https://portal.example.test/a');
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#p=${issued.portalToken}`);
    expect(Buffer.from(issued.portalToken, 'base64url')).toHaveLength(32);

    const storedGrant =
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: issued.grantId },
      });
    expect(storedGrant.tokenHash.trim()).toBe(
      hashPortalCredential(issued.portalToken),
    );
    expect(JSON.stringify(storedGrant)).not.toContain(issued.portalToken);
    const audit = await database.client.auditLog.findFirstOrThrow({
      where: { entityId: issued.grantId },
    });
    expect(JSON.stringify(audit)).not.toContain(issued.portalToken);

    const exchange = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/exchange')
      .set('X-Clinic-Id', otherClinicId)
      .send({ portalToken: issued.portalToken })
      .expect(200);

    const exchangeBody = patientPortalAppointmentSchema.parse(
      exchange.body as unknown,
    );
    expect(exchangeBody.appointment).toMatchObject({
      bookingMode: 'TIME_SLOT',
      patient: { displayName: 'Rahul S.', maskedWhatsapp: '••••••1234' },
    });
    expect(exchangeBody.appointment.bookingReference).toContain('PORTAL-');
    const serialized = JSON.stringify(exchangeBody);
    for (const secret of [
      patientId,
      '+12065551234',
      'rahul.private@example.test',
      'Unrelated Patient Secret',
      'unrelated-secret@example.test',
      'UNRELATED-',
      'private-clinic-email@example.test',
    ]) {
      expect(serialized).not.toContain(secret);
    }

    expect(exchange.headers['cache-control']).toBe(
      'no-store, private, max-age=0',
    );
    expect(exchange.headers.pragma).toBe('no-cache');
    expect(exchange.headers['x-robots-tag']).toBe(
      'noindex, nofollow, noarchive',
    );
    expect(exchange.headers['referrer-policy']).toBe('no-referrer');
    const cookie = setCookie(exchange);
    expect(cookie).toContain(`${PORTAL_SESSION_COOKIE_NAME}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain=');

    const rawSessionToken = cookieValue(cookie);
    const storedSession =
      await database.client.appointmentPortalSession.findFirstOrThrow({
        where: { grantId: issued.grantId },
      });
    expect(storedSession.sessionTokenHash.trim()).toBe(
      hashPortalCredential(rawSessionToken),
    );
    expect(JSON.stringify(storedSession)).not.toContain(rawSessionToken);

    const read = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/appointment')
      .set('Cookie', `${PORTAL_SESSION_COOKIE_NAME}=${rawSessionToken}`)
      .set('X-Clinic-Id', otherClinicId)
      .expect(200);
    expect(
      patientPortalAppointmentSchema.parse(read.body as unknown).appointment
        .bookingReference,
    ).toBe(exchangeBody.appointment.bookingReference);
  });

  it('uses one generic response for unknown, revoked, and expired grants', async () => {
    const revoked = await grants.issueForAppointment(
      clinicId,
      await createAppointment('TIME_SLOT'),
      { actorType: 'SYSTEM' },
    );
    await database.client.appointmentPortalGrant.update({
      data: { revokedAt: new Date(), status: 'REVOKED' },
      where: { id: revoked.grantId },
    });
    const expired = await grants.issueForAppointment(
      clinicId,
      await createAppointment('TIME_SLOT'),
      { actorType: 'SYSTEM' },
    );
    const oldCreatedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await database.client.appointmentPortalGrant.update({
      data: {
        createdAt: oldCreatedAt,
        expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
      where: { id: expired.grantId },
    });

    const unknownToken = 'A'.repeat(42) + 'E';
    const responses = [];
    for (const portalToken of [
      unknownToken,
      revoked.portalToken,
      expired.portalToken,
    ]) {
      responses.push(
        await request(app.getHttpServer())
          .post('/api/v1/patient-portal/exchange')
          .send({ portalToken })
          .expect(401),
      );
    }
    for (const response of responses) {
      expect(response.body).toEqual({
        code: 'PORTAL_LINK_INVALID',
        message: 'This appointment link is invalid or no longer available.',
        statusCode: 401,
      });
    }
    expect(
      (
        await database.client.appointmentPortalGrant.findUniqueOrThrow({
          where: { id: expired.grantId },
        })
      ).status,
    ).toBe('EXPIRED');

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/exchange')
      .send({ clinicId: otherClinicId, portalToken: unknownToken })
      .expect(400);
  });

  it('rotates a grant atomically and invalidates its existing link and sessions', async () => {
    const appointmentId = await createAppointment('TIME_SLOT');
    const first = await grants.issueForAppointment(clinicId, appointmentId, {
      actorType: 'SYSTEM',
    });
    const firstExchange = await exchange(first.portalToken);
    const firstSession = cookieValue(setCookie(firstExchange));
    const second = await grants.issueForAppointment(clinicId, appointmentId, {
      actorType: 'SYSTEM',
    });

    const [firstGrant, oldSession, activeCount] = await Promise.all([
      database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: first.grantId },
      }),
      database.client.appointmentPortalSession.findFirstOrThrow({
        where: { grantId: first.grantId },
      }),
      database.client.appointmentPortalGrant.count({
        where: { appointmentId, status: 'ACTIVE' },
      }),
    ]);
    expect(firstGrant.status).toBe('REVOKED');
    expect(firstGrant.revokedAt).not.toBeNull();
    expect(oldSession.revokedAt).not.toBeNull();
    expect(activeCount).toBe(1);

    await read(firstSession, 401);
    await exchange(second.portalToken, 200);
  });

  it('rate limits repeated exchange attempts without dropping privacy headers', async () => {
    const portalToken = 'B'.repeat(42) + 'E';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/patient-portal/exchange')
        .set('X-Forwarded-For', '203.0.113.200')
        .send({ portalToken })
        .expect(401);
    }
    const limited = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/exchange')
      .set('X-Forwarded-For', '203.0.113.200')
      .send({ portalToken })
      .expect(429);
    expect(limited.headers['cache-control']).toBe(
      'no-store, private, max-age=0',
    );
    expect(limited.headers['x-robots-tag']).toBe(
      'noindex, nofollow, noarchive',
    );
  });

  it('enforces idle and absolute session expiry and persists revocation', async () => {
    const idleGrant = await grants.issueForAppointment(
      clinicId,
      await createAppointment('TIME_SLOT'),
      { actorType: 'SYSTEM' },
    );
    const idleToken = cookieValue(
      setCookie(await exchange(idleGrant.portalToken)),
    );
    await database.client.appointmentPortalSession.update({
      data: { lastSeenAt: new Date(Date.now() - 31 * 60 * 1000) },
      where: { sessionTokenHash: hashPortalCredential(idleToken) },
    });
    expect(errorCode(await read(idleToken, 401))).toBe(
      'PORTAL_SESSION_EXPIRED',
    );
    expect(
      (
        await database.client.appointmentPortalSession.findUniqueOrThrow({
          where: { sessionTokenHash: hashPortalCredential(idleToken) },
        })
      ).revokedAt,
    ).not.toBeNull();

    const absoluteGrant = await grants.issueForAppointment(
      clinicId,
      await createAppointment('TIME_SLOT'),
      { actorType: 'SYSTEM' },
    );
    const absoluteToken = cookieValue(
      setCookie(await exchange(absoluteGrant.portalToken)),
    );
    await database.client.appointmentPortalSession.update({
      data: {
        absoluteExpiresAt: new Date(Date.now() - 60 * 60 * 1000),
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
      where: { sessionTokenHash: hashPortalCredential(absoluteToken) },
    });
    expect(errorCode(await read(absoluteToken, 401))).toBe(
      'PORTAL_SESSION_EXPIRED',
    );
  });

  it('revokes logout sessions and returns the queue-only token read model', async () => {
    const timeGrant = await grants.issueForAppointment(
      clinicId,
      await createAppointment('TIME_SLOT'),
      { actorType: 'SYSTEM' },
    );
    const timeToken = cookieValue(
      setCookie(await exchange(timeGrant.portalToken)),
    );
    const csrfResponse = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/csrf')
      .set('Cookie', `${PORTAL_SESSION_COOKIE_NAME}=${timeToken}`)
      .set('Origin', 'https://portal.example.test')
      .expect(200);
    const csrfToken = (csrfResponse.body as { csrfToken: string }).csrfToken;
    const logout = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/logout')
      .set('Cookie', `${PORTAL_SESSION_COOKIE_NAME}=${timeToken}`)
      .set('Origin', 'https://portal.example.test')
      .set('X-Portal-CSRF', csrfToken)
      .send({})
      .expect(204);
    expect(setCookie(logout)).toContain(`${PORTAL_SESSION_COOKIE_NAME}=;`);
    await read(timeToken, 401);

    const queueTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Los_Angeles',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const tokenAppointmentId = await createAppointment('TOKEN_QUEUE');
    const tokenGrant = await grants.issueForAppointment(
      clinicId,
      tokenAppointmentId,
      {
        actorType: 'SYSTEM',
      },
    );
    const response = await sessions.exchange({
      portalToken: tokenGrant.portalToken,
    });
    expect(
      patientPortalAppointmentSchema.parse(response.appointment).appointment,
    ).toMatchObject({
      bookingMode: 'TOKEN_QUEUE',
      timeSlot: null,
      token: {
        currentTokenNumber: null,
        patientsAhead: 0,
        queueStatus: 'OPEN',
        yourTokenNumber: 1,
      },
      tokenSession: {
        endLocalTime: queueTime.format(future(3, 20)),
        startLocalTime: queueTime.format(future(3, 17)),
      },
    });
  });

  async function createAppointment(
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE',
  ): Promise<string> {
    return database.client.$transaction(async (transaction) => {
      const startAt = future(3, 17);
      const endAt = future(3, 17, 30);
      const appointment = await transaction.appointment.create({
        data: {
          bookingMode,
          bookingReference: `PORTAL-${randomUUID()}`,
          clinicId,
          currency: 'USD',
          doctorId,
          endAt,
          feeMinor: 12500,
          patientId,
          serviceId,
          source: 'ADMIN',
          startAt,
          status: 'CONFIRMED',
          timezone: 'America/Los_Angeles',
        },
      });
      if (bookingMode === 'TOKEN_QUEUE') {
        const queueSession = await transaction.tokenQueueSession.create({
          data: {
            clinicId,
            doctorId,
            endsAt: future(3, 20),
            localDate: future(3, 0),
            startsAt: future(3, 17),
            timezone: 'America/Los_Angeles',
          },
        });
        await transaction.tokenQueueEntry.create({
          data: {
            appointmentId: appointment.id,
            clinicId,
            queueSessionId: queueSession.id,
            tokenNumber: 1,
          },
        });
      }
      return appointment.id;
    });
  }

  function exchange(portalToken: string, status = 200) {
    sourceSequence += 1;
    return request(app.getHttpServer())
      .post('/api/v1/patient-portal/exchange')
      .set('X-Forwarded-For', `203.0.113.${sourceSequence.toString()}`)
      .send({ portalToken })
      .expect(status);
  }

  function read(sessionToken: string, status = 200) {
    return request(app.getHttpServer())
      .get('/api/v1/patient-portal/appointment')
      .set('Cookie', `${PORTAL_SESSION_COOKIE_NAME}=${sessionToken}`)
      .expect(status);
  }
});

function future(days: number, hour: number, minute = 0): Date {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, minute, 0, 0);
  return value;
}

function setCookie(response: request.Response): string {
  const headers = response.headers as unknown as Record<string, unknown>;
  const value = headers['set-cookie'];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    typeof value[0] !== 'string'
  ) {
    throw new Error('Expected a Set-Cookie response header.');
  }
  return value[0];
}

function errorCode(response: request.Response): unknown {
  const body = response.body as unknown;
  if (typeof body !== 'object' || body === null || !('code' in body))
    return undefined;
  return body.code;
}

function cookieValue(cookie: string): string {
  const pair = cookie.split(';', 1)[0];
  const separator = pair?.indexOf('=') ?? -1;
  if (pair === undefined || separator < 0) throw new Error('Invalid cookie.');
  return pair.slice(separator + 1);
}
