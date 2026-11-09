import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  appointmentSchema,
  authResponseSchema,
  doctorSchema,
  teamMemberSchema,
  tokenQueueSessionSchema,
  tokenQueueSnapshotSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for doctor identity tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('Doctor identity and own-resource scope', () => {
  let app: INestApplication;
  let auth: AuthService;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let ownerToken: string;
  let doctorProfileId: string;
  let otherDoctorProfileId: string;
  let crossClinicDoctorId: string;
  let patientId: string;
  let doctorUserId: string | undefined;
  let doctorMembershipId: string | undefined;
  let doctorToken: string | undefined;
  let unlinkedUserId: string;
  const suffix = randomUUID();
  const ownerPassword = 'owner-password-is-secure';
  const temporaryPassword = 'doctor-temporary-password';
  const privatePassword = 'doctor-private-password';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    auth = app.get(AuthService);
    database = app.get(DatabaseService);
    const passwordHash = await new PasswordHasher().hash(ownerPassword);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Doctor Identity Clinic',
          slug: `doctor-identity-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Doctor Identity Clinic',
          slug: `other-doctor-identity-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `doctor-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Doctor Clinic Owner',
          passwordHash,
          memberships: { create: { clinicId: clinic.id, role: 'OWNER' } },
        },
      });
      const unlinkedUser = await transaction.user.create({
        data: {
          loginId: `unlinked@doctor-${suffix}`,
          name: 'Unlinked Doctor',
          passwordHash,
          memberships: { create: { clinicId: clinic.id, role: 'DOCTOR' } },
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 5_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Doctor Linked',
        },
      });
      const otherDoctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 5_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Doctor Other',
        },
      });
      const crossClinicDoctor = await transaction.doctor.create({
        data: {
          clinicId: otherClinic.id,
          consultationFeeMinor: 5_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Cross Clinic Doctor',
        },
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          name: 'Scoped Patient',
          whatsappE164: `+1555${suffix.replaceAll('-', '').slice(0, 7)}`,
        },
      });
      return {
        clinic,
        crossClinicDoctor,
        doctor,
        otherClinic,
        otherDoctor,
        owner,
        patient,
        unlinkedUser,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    doctorProfileId = created.doctor.id;
    otherDoctorProfileId = created.otherDoctor.id;
    crossClinicDoctorId = created.crossClinicDoctor.id;
    patientId = created.patient.id;
    unlinkedUserId = created.unlinkedUser.id;
    ownerToken = (await auth.login(created.owner.email ?? '', ownerPassword))
      .accessToken;
  }, 20_000);

  afterAll(async () => {
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.tokenQueueSession.deleteMany({ where: { clinicId } });
    await database.client.doctorWeeklySchedule.deleteMany({
      where: { clinicId },
    });
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.patient.deleteMany({ where: { clinicId } });
    await database.client.doctor.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.deleteMany({
      where: {
        id: {
          in: [
            ownerId,
            unlinkedUserId,
            ...(doctorUserId === undefined ? [] : [doctorUserId]),
          ],
        },
      },
    });
    await app.close();
  });

  function api(
    method: 'get' | 'patch' | 'post' | 'put',
    path: string,
    token = ownerToken,
    selectedClinic = clinicId,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', selectedClinic);
  }

  it('atomically creates a login-only Doctor identity and tenant-bound link', async () => {
    const created = teamMemberSchema.parse(
      (
        await api('post', '/api/v1/team')
          .send({
            doctorId: doctorProfileId,
            initialPassword: temporaryPassword,
            loginId: `Dr.Linked@${suffix}`,
            role: 'DOCTOR',
          })
          .expect(201)
      ).body,
    );
    doctorUserId = created.userId;
    doctorMembershipId = created.id;
    expect(created).toMatchObject({
      doctorProfile: {
        id: doctorProfileId,
        isActive: true,
        name: 'Doctor Linked',
      },
      email: null,
      initialPasswordApplied: true,
      loginId: `dr.linked@${suffix}`,
      mustChangePassword: true,
      name: 'Doctor Linked',
      role: 'DOCTOR',
    });
    await expect(
      database.client.doctor.findUniqueOrThrow({
        where: { id: doctorProfileId },
      }),
    ).resolves.toMatchObject({ userId: created.userId });
    const audit = await database.client.auditLog.findFirstOrThrow({
      where: { action: 'DOCTOR_USER_LINKED', clinicId },
    });
    expect(JSON.stringify(audit)).not.toContain(temporaryPassword);

    const duplicateLink = await api('post', '/api/v1/team')
      .send({
        doctorId: doctorProfileId,
        initialPassword: temporaryPassword,
        loginId: `another@${suffix}`,
        role: 'DOCTOR',
      })
      .expect(409);
    expect(duplicateLink.body).toMatchObject({
      code: 'DOCTOR_PROFILE_LINK_CONFLICT',
    });
    const duplicateLoginId = await api('post', '/api/v1/team')
      .send({
        doctorId: otherDoctorProfileId,
        initialPassword: temporaryPassword,
        loginId: `dr.linked@${suffix}`,
        role: 'DOCTOR',
      })
      .expect(409);
    expect(duplicateLoginId.body).toMatchObject({
      code: 'STAFF_LOGIN_ID_CONFLICT',
    });
    const roleChange = await api('patch', `/api/v1/team/${doctorMembershipId}`)
      .send({ role: 'RECEPTIONIST' })
      .expect(409);
    expect(roleChange.body).toMatchObject({
      code: 'DOCTOR_ROLE_CHANGE_NOT_ALLOWED',
    });
    await api('post', '/api/v1/team')
      .send({
        doctorId: crossClinicDoctorId,
        initialPassword: temporaryPassword,
        loginId: `cross@${suffix}`,
        role: 'DOCTOR',
      })
      .expect(404);
  });

  it('resolves the Doctor from the authenticated identity and ignores no client-selected scope', async () => {
    if (doctorUserId === undefined)
      throw new Error('Doctor login not created.');
    const temporarySession = authResponseSchema.parse(
      (
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({
            identifier: `dr.linked@${suffix}`,
            password: temporaryPassword,
          })
          .expect(200)
      ).body,
    );
    await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${temporarySession.accessToken}`)
      .send({ password: privatePassword })
      .expect(200);
    doctorToken = (await auth.login(`dr.linked@${suffix}`, privatePassword))
      .accessToken;

    const [ownAppointment, otherAppointment] = await Promise.all([
      database.client.appointment.create({
        data: {
          bookingReference: `DOC-OWN-${suffix}`,
          clinicId,
          currency: 'USD',
          doctorId: doctorProfileId,
          endAt: new Date('2026-09-14T10:30:00.000Z'),
          feeMinor: 5_000,
          patientId,
          source: 'ADMIN',
          startAt: new Date('2026-09-14T10:00:00.000Z'),
          timezone: 'UTC',
        },
      }),
      database.client.appointment.create({
        data: {
          bookingReference: `DOC-OTHER-${suffix}`,
          clinicId,
          currency: 'USD',
          doctorId: otherDoctorProfileId,
          endAt: new Date('2026-09-14T11:30:00.000Z'),
          feeMinor: 5_000,
          patientId,
          source: 'ADMIN',
          startAt: new Date('2026-09-14T11:00:00.000Z'),
          timezone: 'UTC',
        },
      }),
    ]);

    const profile = doctorSchema.parse(
      (await api('get', '/api/v1/doctor/me', doctorToken).expect(200)).body,
    );
    expect(profile.id).toBe(doctorProfileId);
    const appointments = appointmentSchema
      .array()
      .parse(
        (
          await api(
            'get',
            '/api/v1/doctor/me/appointments',
            doctorToken,
          ).expect(200)
        ).body,
      );
    expect(appointments.map(({ id }) => id)).toEqual([ownAppointment.id]);
    expect(appointments.map(({ id }) => id)).not.toContain(otherAppointment.id);
    await api(
      'get',
      `/api/v1/doctor/me/appointments?doctorId=${otherDoctorProfileId}`,
      doctorToken,
    ).expect(400);
    await api('get', '/api/v1/doctor/me', doctorToken, otherClinicId).expect(
      403,
    );

    await database.client.doctor.update({
      data: { scheduleMode: 'CUSTOM' },
      where: { id: doctorProfileId },
    });
    await api('put', '/api/v1/doctor/me/schedule', doctorToken)
      .send({
        breaks: [],
        scheduleMode: 'INHERIT_CLINIC',
        weeklySchedules: [
          {
            endLocalTime: '12:00',
            startLocalTime: '09:00',
            weekday: 1,
          },
        ],
      })
      .expect(400);
    await api('put', '/api/v1/doctor/me/schedule', doctorToken)
      .send({
        breaks: [],
        weeklySchedules: [
          {
            endLocalTime: '12:00',
            startLocalTime: '09:00',
            weekday: 1,
          },
        ],
      })
      .expect(200);
    expect(
      (
        await database.client.doctor.findUniqueOrThrow({
          where: { id: doctorProfileId },
        })
      ).scheduleMode,
    ).toBe('CUSTOM');
    expect(
      await database.client.doctorWeeklySchedule.count({
        where: { doctorId: doctorProfileId },
      }),
    ).toBe(1);
    expect(
      await database.client.doctorWeeklySchedule.count({
        where: { doctorId: otherDoctorProfileId },
      }),
    ).toBe(0);

    const completed = appointmentSchema.parse(
      (
        await api(
          'post',
          `/api/v1/doctor/me/appointments/${ownAppointment.id}/transition`,
          doctorToken,
        )
          .send({ status: 'COMPLETED' })
          .expect(201)
      ).body,
    );
    expect(completed.status).toBe('COMPLETED');
    const deniedTransition = await api(
      'post',
      `/api/v1/doctor/me/appointments/${otherAppointment.id}/transition`,
      doctorToken,
    )
      .send({ status: 'NO_SHOW' })
      .expect(404);
    expect(deniedTransition.body).toMatchObject({
      code: 'APPOINTMENT_NOT_FOUND',
    });
  });

  it('limits Doctor queue reads and operations to the linked Doctor profile', async () => {
    if (doctorToken === undefined) throw new Error('Doctor login not ready.');
    await database.client.doctor.update({
      data: { bookingMode: 'TOKEN_QUEUE' },
      where: { id: doctorProfileId },
    });

    const sessions = tokenQueueSessionSchema
      .array()
      .parse(
        (
          await api(
            'get',
            '/api/v1/doctor/me/queue?localDate=2026-09-14',
            doctorToken,
          ).expect(200)
        ).body,
      );
    const ownSession = sessions.at(0);
    expect(ownSession?.doctorId).toBe(doctorProfileId);
    if (ownSession === undefined)
      throw new Error('Own queue not materialized.');

    const snapshot = tokenQueueSnapshotSchema.parse(
      (
        await api(
          'get',
          `/api/v1/doctor/me/queue/${ownSession.id}`,
          doctorToken,
        ).expect(200)
      ).body,
    );
    expect(snapshot.session.doctorId).toBe(doctorProfileId);
    await api(
      'post',
      `/api/v1/doctor/me/queue/${ownSession.id}/call-first`,
      doctorToken,
    ).expect(201);

    const otherSession = await database.client.tokenQueueSession.create({
      data: {
        clinicId,
        doctorId: otherDoctorProfileId,
        endsAt: new Date('2026-09-14T14:00:00.000Z'),
        localDate: new Date('2026-09-14T00:00:00.000Z'),
        startsAt: new Date('2026-09-14T13:00:00.000Z'),
        timezone: 'UTC',
      },
    });
    const denied = await api(
      'get',
      `/api/v1/doctor/me/queue/${otherSession.id}`,
      doctorToken,
    ).expect(404);
    expect(denied.body).toMatchObject({
      code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND',
    });
    await api(
      'post',
      `/api/v1/doctor/me/queue/${otherSession.id}/close`,
      doctorToken,
    ).expect(404);
  });

  it('denies a DOCTOR membership without an active same-clinic profile link', async () => {
    const token = (await auth.login(`unlinked@doctor-${suffix}`, ownerPassword))
      .accessToken;
    const response = await api('get', '/api/v1/doctor/me', token).expect(403);
    expect(response.body).toMatchObject({
      code: 'DOCTOR_PROFILE_ACCESS_DENIED',
    });
  });
});
