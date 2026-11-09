import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  portalActionIntentSchema,
  portalCsrfSchema,
  portalRescheduleOptionsSchema,
  portalStepUpSchema,
  portalVerificationChallengeSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  PORTAL_GRANT_RETENTION_DAYS,
  PORTAL_SESSION_COOKIE_NAME,
} from '../src/patient-portal/patient-portal.constants.js';
import { PortalGrantService } from '../src/patient-portal/portal-grant.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';
import { outboundMessageContentSchema } from '../src/whatsapp/outbound/outbound-message.types.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for portal security integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.PATIENT_PORTAL_BASE_URL = 'https://portal.example.test';
const portalOtpPepper = randomBytes(32);
process.env.PORTAL_OTP_PEPPER = portalOtpPepper.toString('base64url');
process.env.PORTAL_OTP_TEMPLATE_NAME = 'portal_verification';
process.env.PORTAL_OTP_TEMPLATE_LANGUAGE = 'en_US';
process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64url');
process.env.QUEUE_WORKERS_ENABLED = 'false';

class RecordingQueue implements OutboundMessageQueue {
  readonly jobs: OutboundMessageJobData[] = [];

  enqueue(data: OutboundMessageJobData): Promise<void> {
    this.jobs.push(data);
    return Promise.resolve();
  }
}

describe('patient portal mutation security', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let cipher: CredentialCipher;
  let grants: PortalGrantService;
  let queue: RecordingQueue;
  let clinicId: string;
  let appointmentId: string;
  const origin = 'https://portal.example.test';

  beforeAll(async () => {
    queue = new RecordingQueue();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(queue)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    cipher = app.get(CredentialCipher);
    grants = app.get(PortalGrantService);

    const suffix = randomUUID();
    const fixture = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Mutation Security Clinic',
          slug: `portal-mutation-${suffix}`,
          timezone: 'UTC',
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 9000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Dr. Secure',
        },
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          name: 'Secure Patient',
          whatsappE164: '+12065551234',
        },
      });
      const appointment = await transaction.appointment.create({
        data: {
          bookingReference: `SEC-${suffix}`,
          clinicId: clinic.id,
          currency: 'USD',
          doctorId: doctor.id,
          endAt: new Date(Date.now() + 48 * 60 * 60_000),
          feeMinor: 9000,
          patientId: patient.id,
          source: 'ADMIN',
          startAt: new Date(Date.now() + 47.5 * 60 * 60_000),
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      await transaction.reminderRecord.create({
        data: {
          appointmentId: appointment.id,
          clinicId: clinic.id,
          reminderType: '24_HOUR',
          scheduledFor: new Date(Date.now() + 23 * 60 * 60_000),
        },
      });
      const access = cipher.encrypt('test-provider-access-token');
      const verify = cipher.encrypt('test-provider-verify-token');
      await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: access.ciphertext,
          clinicId: clinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+12065550000',
          phoneNumberId: `99${Date.now().toString()}`,
          provider: 'META',
          tokenKeyVersion: access.keyVersion,
          verifyTokenCiphertext: verify.ciphertext,
          wabaId: `88${Date.now().toString()}`,
        },
      });
      return { appointmentId: appointment.id, clinicId: clinic.id };
    });
    appointmentId = fixture.appointmentId;
    clinicId = fixture.clinicId;
  });

  afterAll(async () => {
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.message.deleteMany({ where: { clinicId } });
    await database.client.conversation.deleteMany({ where: { clinicId } });
    await database.client.patient.deleteMany({ where: { clinicId } });
    await database.client.tokenQueueSession.deleteMany({ where: { clinicId } });
    await database.client.doctor.deleteMany({ where: { clinicId } });
    await database.client.service.deleteMany({ where: { clinicId } });
    await database.client.whatsAppConnection.deleteMany({
      where: { clinicId },
    });
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.clinic.delete({ where: { id: clinicId } });
    await app.close();
  });

  it('enforces Origin and CSRF, delivers an encrypted OTP, and gates one-use intents on fresh step-up', async () => {
    const issued = await grants.issueForAppointment(clinicId, appointmentId, {
      actorType: 'SYSTEM',
    });
    const exchange = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/exchange')
      .send({ portalToken: issued.portalToken })
      .expect(200);
    const cookie = portalCookie(exchange.headers['set-cookie']);

    await request(app.getHttpServer())
      .get('/api/v1/patient-portal/csrf')
      .set('Cookie', cookie)
      .expect(403);
    const csrfResponse = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/csrf')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .expect(200);
    const csrf = portalCsrfSchema.parse(csrfResponse.body as unknown);
    expect(
      JSON.stringify(
        await database.client.appointmentPortalSession.findFirstOrThrow({
          where: { appointmentId },
        }),
      ),
    ).not.toContain(csrf.csrfToken);

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(403);

    const requested = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/verification/request')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(201);
    const challenge = portalVerificationChallengeSchema.parse(
      requested.body as unknown,
    );
    expect(challenge.maskedDestination).toMatch(/•{6,}1234$/);
    expect(queue.jobs).toHaveLength(1);
    const queued = queue.jobs[0];
    if (queued === undefined) throw new Error('OTP job missing.');
    const message = await database.client.message.findUniqueOrThrow({
      where: { id: queued.messageId },
    });
    const content = outboundMessageContentSchema.parse(
      message.structuredPayloadJson,
    );
    if (content.type !== 'AUTHENTICATION_TEMPLATE') {
      throw new Error('Expected encrypted authentication content.');
    }
    const code = cipher.decrypt(content.encryptedCode, content.keyVersion);
    expect(code).toMatch(/^\d{6}$/);
    const storedChallenge =
      await database.client.appointmentPortalVerificationChallenge.findUniqueOrThrow(
        {
          where: { id: challenge.challengeId },
        },
      );
    expect(storedChallenge.codeDigest).not.toContain(code);
    expect(JSON.stringify(message.structuredPayloadJson)).not.toContain(code);

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/verification/request')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(429);

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/verification/verify')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({ challengeId: challenge.challengeId, code: '999999' })
      .expect(400);
    expect(
      await database.client.appointmentPortalVerificationChallenge.findUniqueOrThrow(
        {
          where: { id: challenge.challengeId },
        },
      ),
    ).toMatchObject({ attempts: 1, status: 'PENDING' });

    const verified = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/verification/verify')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({ challengeId: challenge.challengeId, code })
      .expect(200);
    expect(portalStepUpSchema.parse(verified.body as unknown).verified).toBe(
      true,
    );

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/verification/verify')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({ challengeId: challenge.challengeId, code })
      .expect(400);

    const exhaustedChallengeId = randomUUID();
    const exhaustedCode = '123456';
    await database.client.appointmentPortalVerificationChallenge.create({
      data: {
        clinicId,
        codeDigest: createHmac('sha256', portalOtpPepper)
          .update(`${exhaustedChallengeId}:${exhaustedCode}`, 'utf8')
          .digest('hex'),
        expiresAt: new Date(Date.now() + 5 * 60_000),
        id: exhaustedChallengeId,
        messageId: message.id,
        portalSessionId: storedChallenge.portalSessionId,
      },
    });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/patient-portal/verification/verify')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .set('X-Portal-CSRF', csrf.csrfToken)
        .send({ challengeId: exhaustedChallengeId, code: '654321' })
        .expect(400);
    }
    expect(
      await database.client.appointmentPortalVerificationChallenge.findUniqueOrThrow(
        { where: { id: exhaustedChallengeId } },
      ),
    ).toMatchObject({ attempts: 5, status: 'FAILED' });
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/verification/verify')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({ challengeId: exhaustedChallengeId, code: exhaustedCode })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .expect(403);

    const prepared = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(201);
    const intent = portalActionIntentSchema.parse(prepared.body as unknown);
    expect(
      await database.client.appointmentPortalActionIntent.findUniqueOrThrow({
        where: { id: intent.intentId },
      }),
    ).toMatchObject({ appointmentId, clinicId, usedAt: null });

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set('Cookie', cookie)
      .set('Origin', 'https://attacker.example')
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(403);

    const key = randomUUID();
    const commit = () =>
      request(app.getHttpServer())
        .post('/api/v1/patient-portal/actions/cancel/commit')
        .set('Cookie', cookie)
        .set('Idempotency-Key', key)
        .set('Origin', origin)
        .set('X-Portal-CSRF', csrf.csrfToken)
        .send({ intentId: intent.intentId });
    expect((await commit().expect(200)).body).toEqual({
      action: 'CANCEL',
      status: 'CANCELLED',
    });
    expect((await commit().expect(200)).body).toEqual({
      action: 'CANCEL',
      status: 'CANCELLED',
    });
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/commit')
      .set('Cookie', cookie)
      .set('Idempotency-Key', randomUUID())
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({ intentId: intent.intentId })
      .expect(409);
    expect(
      await database.client.appointment.findUniqueOrThrow({
        where: { id: appointmentId },
      }),
    ).toMatchObject({ status: 'CANCELLED' });
    expect(
      await database.client.reminderRecord.findFirstOrThrow({
        where: { appointmentId },
      }),
    ).toMatchObject({ status: 'CANCELLED' });
    expect(
      await database.client.auditLog.findFirstOrThrow({
        where: { action: 'APPOINTMENT_CANCELLED', entityId: appointmentId },
      }),
    ).toMatchObject({ actorType: 'PATIENT' });
    expect(
      await database.client.appointmentPortalIdempotencyResult.count({
        where: { intentId: intent.intentId },
      }),
    ).toBe(1);

    const cancelledRead = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/appointment')
      .set('Cookie', cookie)
      .expect(200);
    expect(
      (cancelledRead.body as { appointment: { status: string } }).appointment
        .status,
    ).toBe('CANCELLED');
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/logout')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Portal-CSRF', csrf.csrfToken)
      .send({})
      .expect(204);
  });

  it('commits TIME_SLOT and TOKEN_QUEUE reschedules atomically with reminders, queue state, and replay safety', async () => {
    const patient = await database.client.patient.findFirstOrThrow({
      where: { clinicId },
    });
    const targetTime = futureUtc(3, 10);
    const oldTime = futureUtc(2, 10);
    const targetQueueStart = futureUtc(4, 9);
    const targetQueueEnd = futureUtc(4, 17);
    const oldQueueStart = futureUtc(2, 9);
    const oldQueueEnd = futureUtc(2, 17);
    const fixture = await database.client.$transaction(async (transaction) => {
      const timeDoctor = await transaction.doctor.create({
        data: {
          bookingHorizonDays: 30,
          clinicId,
          consultationFeeMinor: 10000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          leadTimeMinutes: 0,
          name: `Dr. Time ${randomUUID()}`,
          scheduleMode: 'CUSTOM',
        },
      });
      const tokenDoctor = await transaction.doctor.create({
        data: {
          bookingHorizonDays: 30,
          bookingMode: 'TOKEN_QUEUE',
          clinicId,
          consultationFeeMinor: 11000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          leadTimeMinutes: 0,
          name: `Dr. Token ${randomUUID()}`,
          scheduleMode: 'CUSTOM',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId,
          currency: 'USD',
          durationMinutes: 30,
          feeMinor: 11000,
          name: `Queue service ${randomUUID()}`,
        },
      });
      await transaction.doctorService.create({
        data: { clinicId, doctorId: tokenDoctor.id, serviceId: service.id },
      });
      for (const [doctorId, date] of [
        [timeDoctor.id, targetTime],
        [tokenDoctor.id, targetQueueStart],
      ] as const) {
        await transaction.doctorWeeklySchedule.create({
          data: {
            clinicId,
            doctorId,
            endLocalTime: timeOnly(17),
            startLocalTime: timeOnly(9),
            weekday: date.getUTCDay(),
          },
        });
      }
      const timeAppointment = await transaction.appointment.create({
        data: {
          bookingReference: `TIME-${randomUUID()}`,
          clinicId,
          currency: 'USD',
          doctorId: timeDoctor.id,
          endAt: new Date(oldTime.getTime() + 30 * 60_000),
          feeMinor: 10000,
          patientId: patient.id,
          source: 'ADMIN',
          startAt: oldTime,
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      const oldSession = await transaction.tokenQueueSession.create({
        data: {
          clinicId,
          doctorId: tokenDoctor.id,
          endsAt: oldQueueEnd,
          localDate: midnight(oldQueueStart),
          nextTokenNumber: 2,
          startsAt: oldQueueStart,
          timezone: 'UTC',
        },
      });
      const targetSession = await transaction.tokenQueueSession.create({
        data: {
          clinicId,
          doctorId: tokenDoctor.id,
          endsAt: targetQueueEnd,
          localDate: midnight(targetQueueStart),
          nextTokenNumber: 5,
          startsAt: targetQueueStart,
          timezone: 'UTC',
        },
      });
      const tokenAppointment = await transaction.appointment.create({
        data: {
          bookingMode: 'TOKEN_QUEUE',
          bookingReference: `TOKEN-${randomUUID()}`,
          clinicId,
          currency: 'USD',
          doctorId: tokenDoctor.id,
          endAt: new Date(oldQueueStart.getTime() + 30 * 60_000),
          feeMinor: 11000,
          patientId: patient.id,
          serviceId: service.id,
          source: 'ADMIN',
          startAt: oldQueueStart,
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      await transaction.tokenQueueEntry.create({
        data: {
          appointmentId: tokenAppointment.id,
          clinicId,
          queueSessionId: oldSession.id,
          tokenNumber: 1,
        },
      });
      for (const appointment of [timeAppointment, tokenAppointment]) {
        await transaction.reminderRecord.create({
          data: {
            appointmentId: appointment.id,
            clinicId,
            reminderType: '24_HOUR',
            scheduledFor: new Date(appointment.startAt.getTime() - 86_400_000),
          },
        });
      }
      return { targetSession, timeAppointment, timeDoctor, tokenAppointment };
    });

    const timeAccess = await steppedUpAccess(fixture.timeAppointment.id);
    const timeOptionsResponse = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/reschedule/options')
      .query({ localDate: targetTime.toISOString().slice(0, 10) })
      .set({ Cookie: timeAccess.cookie })
      .expect(200);
    const timeOptions = portalRescheduleOptionsSchema.parse(
      timeOptionsResponse.body as unknown,
    );
    expect(timeOptions.bookingMode).toBe('TIME_SLOT');
    expect(timeOptions.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ startAt: targetTime.toISOString() }),
      ]),
    );
    const timePrepare = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/prepare')
      .set(portalHeaders(timeAccess))
      .send({
        target: { bookingMode: 'TIME_SLOT', startAt: targetTime.toISOString() },
      })
      .expect(201);
    const timeIntent = portalActionIntentSchema.parse(
      timePrepare.body as unknown,
    );
    const timeKey = randomUUID();
    const commitTime = () =>
      request(app.getHttpServer())
        .post('/api/v1/patient-portal/actions/reschedule/commit')
        .set({ ...portalHeaders(timeAccess), 'Idempotency-Key': timeKey })
        .send({ intentId: timeIntent.intentId });
    const blockingAppointment = await database.client.appointment.create({
      data: {
        bookingReference: `BLOCK-${randomUUID()}`,
        clinicId,
        currency: 'USD',
        doctorId: fixture.timeDoctor.id,
        endAt: new Date(targetTime.getTime() + 30 * 60_000),
        feeMinor: 10000,
        patientId: (
          await database.client.patient.findFirstOrThrow({
            where: { clinicId },
          })
        ).id,
        source: 'ADMIN',
        startAt: targetTime,
        status: 'CONFIRMED',
        timezone: 'UTC',
      },
    });
    await commitTime().expect(409);
    expect(
      await database.client.appointment.findUniqueOrThrow({
        where: { id: fixture.timeAppointment.id },
      }),
    ).toMatchObject({ startAt: oldTime, status: 'CONFIRMED' });
    expect(
      await database.client.appointmentPortalActionIntent.findUniqueOrThrow({
        where: { id: timeIntent.intentId },
      }),
    ).toMatchObject({ usedAt: null });
    await database.client.appointment.delete({
      where: { id: blockingAppointment.id },
    });
    const [firstTime, replayTime] = await Promise.all([
      commitTime().expect(200),
      commitTime().expect(200),
    ]);
    expect(firstTime.body).toEqual(replayTime.body);
    expect(
      await database.client.appointment.findUniqueOrThrow({
        where: { id: fixture.timeAppointment.id },
      }),
    ).toMatchObject({ startAt: targetTime, status: 'CONFIRMED' });
    expect(
      await database.client.appointmentPortalIdempotencyResult.count({
        where: { intentId: timeIntent.intentId },
      }),
    ).toBe(1);
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: timeAccess.grantId },
      }),
    ).toMatchObject({
      expiresAt: new Date(
        targetTime.getTime() +
          30 * 60_000 +
          PORTAL_GRANT_RETENTION_DAYS * 86_400_000,
      ),
    });

    const tokenAccess = await steppedUpAccess(fixture.tokenAppointment.id);
    const tokenOptionsResponse = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/reschedule/options')
      .query({ localDate: targetQueueStart.toISOString().slice(0, 10) })
      .set({ Cookie: tokenAccess.cookie })
      .expect(200);
    const tokenOptions = portalRescheduleOptionsSchema.parse(
      tokenOptionsResponse.body as unknown,
    );
    expect(tokenOptions.bookingMode).toBe('TOKEN_QUEUE');
    expect(tokenOptions.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ queueSessionId: fixture.targetSession.id }),
      ]),
    );
    const expiredTokenPrepare = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/prepare')
      .set(portalHeaders(tokenAccess))
      .send({
        target: {
          bookingMode: 'TOKEN_QUEUE',
          queueSessionId: fixture.targetSession.id,
        },
      })
      .expect(201);
    const expiredTokenIntent = portalActionIntentSchema.parse(
      expiredTokenPrepare.body as unknown,
    );
    await database.client.appointmentPortalActionIntent.update({
      data: {
        createdAt: new Date(Date.now() - 10 * 60_000),
        expiresAt: new Date(Date.now() - 1_000),
      },
      where: { id: expiredTokenIntent.intentId },
    });
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/commit')
      .set({
        ...portalHeaders(tokenAccess),
        'Idempotency-Key': randomUUID(),
      })
      .send({ intentId: expiredTokenIntent.intentId })
      .expect(409);
    expect(
      (
        await database.client.tokenQueueEntry.findFirstOrThrow({
          where: { appointmentId: fixture.tokenAppointment.id },
        })
      ).queueSessionId,
    ).not.toBe(fixture.targetSession.id);

    const tokenPrepare = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/prepare')
      .set(portalHeaders(tokenAccess))
      .send({
        target: {
          bookingMode: 'TOKEN_QUEUE',
          queueSessionId: fixture.targetSession.id,
        },
      })
      .expect(201);
    const tokenIntent = portalActionIntentSchema.parse(
      tokenPrepare.body as unknown,
    );
    const cancelPrepare = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set(portalHeaders(tokenAccess))
      .send({})
      .expect(201);
    const cancelIntent = portalActionIntentSchema.parse(
      cancelPrepare.body as unknown,
    );
    const existingToken =
      await database.client.tokenQueueEntry.findFirstOrThrow({
        where: { appointmentId: fixture.tokenAppointment.id },
      });
    await database.client.tokenQueueEntry.update({
      data: { status: 'CURRENT' },
      where: { id: existingToken.id },
    });

    const currentRead = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/appointment')
      .set({ Cookie: tokenAccess.cookie })
      .expect(200);
    expect(currentRead.body).toMatchObject({
      capabilities: {
        canCancel: false,
        canReschedule: false,
        requiresStepUp: false,
      },
    });
    await request(app.getHttpServer())
      .get('/api/v1/patient-portal/reschedule/options')
      .query({ localDate: targetQueueStart.toISOString().slice(0, 10) })
      .set({ Cookie: tokenAccess.cookie })
      .expect(409);
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/prepare')
      .set(portalHeaders(tokenAccess))
      .send({})
      .expect(409);
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/prepare')
      .set(portalHeaders(tokenAccess))
      .send({
        target: {
          bookingMode: 'TOKEN_QUEUE',
          queueSessionId: fixture.targetSession.id,
        },
      })
      .expect(409);
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/commit')
      .set({
        ...portalHeaders(tokenAccess),
        'Idempotency-Key': randomUUID(),
      })
      .send({ intentId: tokenIntent.intentId })
      .expect(409);
    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/cancel/commit')
      .set({
        ...portalHeaders(tokenAccess),
        'Idempotency-Key': randomUUID(),
      })
      .send({ intentId: cancelIntent.intentId })
      .expect(409);
    expect(
      await database.client.appointmentPortalActionIntent.findMany({
        orderBy: { createdAt: 'asc' },
        where: { id: { in: [tokenIntent.intentId, cancelIntent.intentId] } },
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: tokenIntent.intentId, usedAt: null }),
        expect.objectContaining({ id: cancelIntent.intentId, usedAt: null }),
      ]),
    );
    await database.client.tokenQueueEntry.update({
      data: { status: 'WAITING' },
      where: { id: existingToken.id },
    });

    await request(app.getHttpServer())
      .post('/api/v1/patient-portal/actions/reschedule/commit')
      .set({
        ...portalHeaders(tokenAccess),
        'Idempotency-Key': randomUUID(),
      })
      .send({ intentId: tokenIntent.intentId })
      .expect(200);
    const moved = await database.client.tokenQueueEntry.findFirstOrThrow({
      where: { appointmentId: fixture.tokenAppointment.id },
    });
    expect(moved).toMatchObject({
      queueSessionId: fixture.targetSession.id,
      status: 'WAITING',
      tokenNumber: 5,
    });
    expect(
      await database.client.tokenQueueSession.findUniqueOrThrow({
        where: { id: fixture.targetSession.id },
      }),
    ).toMatchObject({ nextTokenNumber: 6 });
    expect(
      await database.client.reminderRecord.findFirstOrThrow({
        orderBy: { scheduledFor: 'desc' },
        where: {
          appointmentId: fixture.tokenAppointment.id,
          status: 'SCHEDULED',
        },
      }),
    ).toMatchObject({
      scheduledFor: new Date(targetQueueStart.getTime() - 86_400_000),
    });
    expect(
      await database.client.auditLog.findFirstOrThrow({
        where: {
          action: 'APPOINTMENT_RESCHEDULED',
          entityId: fixture.tokenAppointment.id,
        },
      }),
    ).toMatchObject({ actorType: 'PATIENT' });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: tokenAccess.grantId },
      }),
    ).toMatchObject({
      expiresAt: new Date(
        targetQueueEnd.getTime() + PORTAL_GRANT_RETENTION_DAYS * 86_400_000,
      ),
    });
  });

  async function steppedUpAccess(appointment: string) {
    const issued = await grants.issueForAppointment(clinicId, appointment, {
      actorType: 'SYSTEM',
    });
    const exchange = await request(app.getHttpServer())
      .post('/api/v1/patient-portal/exchange')
      .send({ portalToken: issued.portalToken })
      .expect(200);
    const cookie = portalCookie(exchange.headers['set-cookie']);
    const csrfResponse = await request(app.getHttpServer())
      .get('/api/v1/patient-portal/csrf')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .expect(200);
    const csrf = portalCsrfSchema.parse(csrfResponse.body as unknown);
    await database.client.appointmentPortalSession.updateMany({
      data: { stepUpVerifiedAt: new Date() },
      where: { grantId: issued.grantId },
    });
    return { cookie, csrfToken: csrf.csrfToken, grantId: issued.grantId };
  }
});

function portalHeaders(access: { cookie: string; csrfToken: string }) {
  return {
    Cookie: access.cookie,
    Origin: 'https://portal.example.test',
    'X-Portal-CSRF': access.csrfToken,
  };
}

function futureUtc(days: number, hour: number): Date {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, 0, 0, 0);
  return value;
}

function midnight(value: Date): Date {
  const result = new Date(value);
  result.setUTCHours(0, 0, 0, 0);
  return result;
}

function timeOnly(hour: number): Date {
  return new Date(Date.UTC(1970, 0, 1, hour));
}

function portalCookie(raw: string | string[] | undefined): string {
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const cookie = values.find((value) =>
    value.startsWith(`${PORTAL_SESSION_COOKIE_NAME}=`),
  );
  if (cookie === undefined) throw new Error('Portal session cookie missing.');
  const pair = cookie.split(';')[0];
  if (pair === undefined) throw new Error('Portal cookie pair missing.');
  return pair;
}
