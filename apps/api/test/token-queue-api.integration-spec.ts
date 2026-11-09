import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  appointmentSchema,
  authResponseSchema,
  dashboardAnalyticsSchema,
  doctorSchema,
  patientDetailSchema,
  tokenQueueAvailabilitySchema,
  tokenQueueActionResultSchema,
  tokenQueueBookingResultSchema,
  tokenQueueEntrySchema,
  tokenQueueSessionSchema,
  tokenQueueSnapshotSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for token queue API integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('token queue staff API', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let receptionistId: string;
  let tokenDoctorId: string;
  let blockedDoctorId: string;
  let serviceId: string;
  let patientIds: string[];
  let ownerToken: string;
  let receptionistToken: string;
  let queueSessionId: string;
  let firstAppointmentId: string;
  const suffix = randomUUID();
  const localDate = DateTime.utc().plus({ days: 3 }).toISODate();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);

    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordHasher().hash(password);
    const weekday = DateTime.fromISO(localDate, { zone: 'UTC' }).weekday % 7;
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultLeadTimeMinutes: 0,
          name: 'Token Queue API Clinic',
          reminder24HourEnabled: true,
          slug: `token-queue-api-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Token Queue Clinic',
          slug: `other-token-queue-api-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `queue-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Queue Owner',
          passwordHash,
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          email: `queue-reception-${suffix}@example.test`,
          name: 'Queue Receptionist',
          passwordHash,
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
          {
            clinicId: clinic.id,
            role: 'RECEPTIONIST',
            userId: receptionist.id,
          },
        ],
      });
      const tokenDoctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 5000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Queue Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const blockedDoctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 5000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Busy Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Queue Consultation',
        },
      });
      await transaction.doctorService.create({
        data: {
          clinicId: clinic.id,
          doctorId: tokenDoctor.id,
          serviceId: service.id,
        },
      });
      await transaction.doctorWeeklySchedule.create({
        data: {
          clinicId: clinic.id,
          doctorId: tokenDoctor.id,
          endLocalTime: new Date('1970-01-01T11:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        },
      });
      await transaction.doctorScheduleBreak.create({
        data: {
          clinicId: clinic.id,
          doctorId: tokenDoctor.id,
          endLocalTime: new Date('1970-01-01T09:30:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        },
      });
      const patients = await Promise.all(
        [1, 2, 3].map((number) =>
          transaction.patient.create({
            data: {
              clinicId: clinic.id,
              name: `Queue Patient ${number.toString()}`,
              whatsappE164: `+1555000${number.toString()}${suffix.slice(0, 4)}`,
            },
          }),
        ),
      );
      await transaction.appointment.create({
        data: {
          bookingReference: `BLOCK-${suffix}`,
          clinicId: clinic.id,
          currency: 'USD',
          doctorId: blockedDoctor.id,
          endAt: new Date(`${localDate}T10:30:00.000Z`),
          feeMinor: 5000,
          patientId: patients[0]?.id ?? '',
          source: 'ADMIN',
          startAt: new Date(`${localDate}T10:00:00.000Z`),
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      return {
        blockedDoctor,
        clinic,
        otherClinic,
        owner,
        patients,
        receptionist,
        service,
        tokenDoctor,
      };
    });

    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    receptionistId = created.receptionist.id;
    tokenDoctorId = created.tokenDoctor.id;
    blockedDoctorId = created.blockedDoctor.id;
    serviceId = created.service.id;
    patientIds = created.patients.map((patient) => patient.id);
    const [ownerLogin, receptionistLogin] = await Promise.all([
      request(app.getHttpServer()).post('/api/v1/auth/login').send({
        identifier: created.owner.email,
        password,
      }),
      request(app.getHttpServer()).post('/api/v1/auth/login').send({
        identifier: created.receptionist.email,
        password,
      }),
    ]);
    ownerToken = authResponseSchema.parse(ownerLogin.body).accessToken;
    receptionistToken = authResponseSchema.parse(
      receptionistLogin.body,
    ).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.user.deleteMany({
      where: { id: { in: [ownerId, receptionistId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  function api(
    method: 'get' | 'patch' | 'post',
    path: string,
    token = receptionistToken,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', clinicId);
  }

  it('changes an idle doctor mode and blocks a doctor with future active work', async () => {
    const changed = await api(
      'patch',
      `/api/v1/doctors/${tokenDoctorId}/booking-mode`,
      ownerToken,
    )
      .send({ bookingMode: 'TOKEN_QUEUE' })
      .expect(200);
    expect(doctorSchema.parse(changed.body).bookingMode).toBe('TOKEN_QUEUE');

    const blocked = await api(
      'patch',
      `/api/v1/doctors/${blockedDoctorId}/booking-mode`,
      ownerToken,
    )
      .send({ bookingMode: 'TOKEN_QUEUE' })
      .expect(409);
    expect(blocked.body).toMatchObject({
      code: 'DOCTOR_BOOKING_MODE_CHANGE_BLOCKED',
    });
  });

  it('returns session ranges and creates sequential reception tokens without exposing slots', async () => {
    const availabilityResponse = await api(
      'get',
      '/api/v1/token-queue/availability',
    )
      .query({
        doctorId: tokenDoctorId,
        localDate,
        patientId: patientIds[0],
        serviceId,
      })
      .expect(200);
    const availability = tokenQueueAvailabilitySchema.parse(
      availabilityResponse.body,
    );
    expect(availability.sessions).toHaveLength(1);
    expect(availability.sessions[0]?.available).toBe(true);
    expect(availability.sessions[0]).not.toHaveProperty('nextTokenNumber');
    expect(availabilityResponse.body).not.toHaveProperty('slots');
    queueSessionId = availability.sessions[0]?.id ?? '';

    const sessionListResponse = await api('get', '/api/v1/token-queue/sessions')
      .query({ doctorId: tokenDoctorId, localDate })
      .expect(200);
    const sessions = tokenQueueSessionSchema
      .array()
      .parse(sessionListResponse.body);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      doctorId: tokenDoctorId,
      id: queueSessionId,
      localDate,
      status: 'OPEN',
    });

    const ordinaryBooking = await api('post', '/api/v1/appointments')
      .send({
        doctorId: tokenDoctorId,
        patientId: patientIds[0],
        serviceId,
        startAt: `${localDate}T09:30:00.000Z`,
      })
      .expect(409);
    expect(ordinaryBooking.body).toMatchObject({
      code: 'TOKEN_QUEUE_ACTION_REQUIRED',
    });

    const firstResponse = await api('post', '/api/v1/token-queue/bookings')
      .send({ patientId: patientIds[0], queueSessionId, serviceId })
      .expect(201);
    const secondResponse = await api('post', '/api/v1/token-queue/bookings')
      .send({ patientId: patientIds[1], queueSessionId, serviceId })
      .expect(201);
    const first = tokenQueueBookingResultSchema.parse(firstResponse.body);
    const second = tokenQueueBookingResultSchema.parse(secondResponse.body);
    firstAppointmentId = first.appointmentId;
    expect([first.entry.tokenNumber, second.entry.tokenNumber]).toEqual([1, 2]);

    const patientDetailResponse = await api(
      'get',
      `/api/v1/patients/${patientIds[0] ?? ''}`,
    ).expect(200);
    const patientDetail = patientDetailSchema.parse(patientDetailResponse.body);
    expect(patientDetail.upcomingAppointments[0]?.tokenQueue).toMatchObject({
      queueSessionId,
      tokenNumber: 1,
    });
    expect(patientDetail.nextAppointmentAt).toBe(first.session.startsAt);

    const dashboardResponse = await api(
      'get',
      `/api/v1/analytics/dashboard?date=${localDate}`,
      ownerToken,
    ).expect(200);
    const dashboard = dashboardAnalyticsSchema.parse(dashboardResponse.body);
    expect(
      dashboard.upcomingAppointments.find(
        ({ id }) => id === first.appointmentId,
      )?.tokenQueue,
    ).toMatchObject({ queueSessionId, tokenNumber: 1 });

    const appointment = await database.client.appointment.findUniqueOrThrow({
      where: { id: first.appointmentId },
    });
    expect(appointment.bookingMode).toBe('TOKEN_QUEUE');
    expect(appointment.source).toBe('ADMIN');
    expect(appointment.startAt.toISOString()).toBe(
      `${localDate}T09:30:00.000Z`,
    );
    const reminder = await database.client.reminderRecord.findFirstOrThrow({
      where: { appointmentId: first.appointmentId, status: 'SCHEDULED' },
    });
    expect(reminder.scheduledFor.toISOString()).toBe(
      new Date(
        Date.parse(`${localDate}T09:00:00.000Z`) - 24 * 60 * 60 * 1000,
      ).toISOString(),
    );
  });

  it('reconciles cancellation and queue actions through authenticated staff routes', async () => {
    const calledResponse = await api(
      'post',
      `/api/v1/token-queue/sessions/${queueSessionId}/call-first`,
    ).expect(201);
    expect(calledResponse.body).toMatchObject({
      status: 'CURRENT',
      tokenNumber: 1,
    });

    const cancelledResponse = await api(
      'post',
      `/api/v1/appointments/${firstAppointmentId}/cancel`,
    )
      .send({ reason: 'Patient requested cancellation' })
      .expect(201);
    expect(appointmentSchema.parse(cancelledResponse.body).status).toBe(
      'CANCELLED',
    );

    const snapshotResponse = await api(
      'get',
      `/api/v1/token-queue/sessions/${queueSessionId}`,
    ).expect(200);
    const snapshot = tokenQueueSnapshotSchema.parse(snapshotResponse.body);
    expect(snapshot.entries[0]?.status).toBe('CANCELLED');
    expect(snapshot.current).toBeNull();
    expect(snapshot.nextWaitingTokenNumber).toBe(2);

    const nextResponse = await api(
      'post',
      `/api/v1/token-queue/sessions/${queueSessionId}/call-first`,
    ).expect(201);
    const next = tokenQueueEntrySchema.parse(nextResponse.body);
    expect(next).toMatchObject({ status: 'CURRENT', tokenNumber: 2 });

    const genericComplete = await api(
      'post',
      `/api/v1/appointments/${next.appointmentId}/complete`,
    ).expect(409);
    expect(genericComplete.body).toMatchObject({
      code: 'TOKEN_QUEUE_ACTION_REQUIRED',
    });

    const advanced = await api(
      'post',
      `/api/v1/token-queue/sessions/${queueSessionId}/complete-next`,
    )
      .send({ expectedCurrentEntryId: next.id })
      .expect(201);
    expect(tokenQueueActionResultSchema.parse(advanced.body)).toMatchObject({
      current: null,
      finished: { status: 'COMPLETED' },
    });
  });

  it('rejects a clinic context outside the authenticated membership', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/token-queue/sessions/${queueSessionId}`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .set('X-Clinic-Id', otherClinicId)
      .expect(403);
  });
});
