import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  doctorSchema,
  patientDetailSchema,
  patientSummarySchema,
  serviceSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for catalog integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('doctor and service catalog', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let otherDoctorId: string;
  let otherServiceId: string;
  let doctorId: string;
  let serviceId: string;
  let accessToken: string;
  const suffix = randomUUID();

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
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Catalog Clinic A',
          slug: `catalog-a-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Catalog Clinic B',
          slug: `catalog-b-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `catalog-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Catalog Owner',
          passwordHash,
        },
      });
      await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
      });
      const otherDoctor = await transaction.doctor.create({
        data: {
          clinicId: otherClinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Other Tenant Doctor',
        },
      });
      const otherService = await transaction.service.create({
        data: {
          clinicId: otherClinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Other Tenant Service',
        },
      });
      return { clinic, otherClinic, otherDoctor, otherService, owner };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    otherDoctorId = created.otherDoctor.id;
    otherServiceId = created.otherService.id;

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.owner.email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.delete({ where: { id: ownerId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  function api(
    method: 'delete' | 'get' | 'patch' | 'post' | 'put',
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId);
  }

  it('creates tenant-scoped doctors and services from validated configuration', async () => {
    const doctorResponse = await api('post', '/api/v1/doctors')
      .send({
        bookingHorizonDays: 45,
        consultationFeeMinor: 20_000,
        defaultSlotDurationMinutes: 30,
        leadTimeMinutes: 120,
        name: 'Dr Integration',
        specialization: 'General Practice',
      })
      .expect(201);
    const doctor = doctorSchema.parse(doctorResponse.body);
    doctorId = doctor.id;

    const serviceResponse = await api('post', '/api/v1/services')
      .send({
        description: 'Initial consultation',
        durationMinutes: 30,
        feeMinor: 18_000,
        name: 'Consultation',
      })
      .expect(201);
    const service = serviceSchema.parse(serviceResponse.body);
    serviceId = service.id;

    const doctors = await api('get', '/api/v1/doctors').expect(200);
    expect(
      doctorSchema
        .array()
        .parse(doctors.body)
        .map((item) => item.id),
    ).toEqual([doctorId]);
  });

  it('atomically assigns owned doctors and exposes fee/duration overrides', async () => {
    const response = await api('put', `/api/v1/services/${serviceId}/doctors`)
      .send({
        doctors: [
          {
            doctorId,
            durationOverrideMinutes: 45,
            feeOverrideMinor: 22_000,
          },
        ],
      })
      .expect(200);
    const service = serviceSchema.parse(response.body);
    expect(service.doctors).toEqual([
      expect.objectContaining({
        durationOverrideMinutes: 45,
        feeOverrideMinor: 22_000,
        id: doctorId,
      }),
    ]);

    const doctorResponse = await api(
      'get',
      `/api/v1/doctors/${doctorId}`,
    ).expect(200);
    expect(doctorSchema.parse(doctorResponse.body).services).toEqual([
      expect.objectContaining({ id: serviceId }),
    ]);

    const doctorAssignment = await api(
      'put',
      `/api/v1/doctors/${doctorId}/services`,
    )
      .send({ services: [{ serviceId }] })
      .expect(200);
    expect(doctorSchema.parse(doctorAssignment.body).services).toEqual([
      expect.objectContaining({ id: serviceId }),
    ]);
  });

  it('serializes concurrent DoctorService writes through both compatibility endpoints', async () => {
    const secondService = serviceSchema.parse(
      (
        await api('post', '/api/v1/services')
          .send({
            durationMinutes: 60,
            feeMinor: 30_000,
            name: 'Concurrent Follow-up',
          })
          .expect(201)
      ).body,
    );
    const auditCountBefore = await database.client.auditLog.count({
      where: {
        action: {
          in: ['DOCTOR_SERVICES_UPDATED', 'SERVICE_DOCTORS_UPDATED'],
        },
        clinicId,
      },
    });

    const [serviceWrite, doctorWrite] = await Promise.all([
      api('put', `/api/v1/services/${serviceId}/doctors`).send({
        doctors: [{ doctorId, feeOverrideMinor: 23_000 }],
      }),
      api('put', `/api/v1/doctors/${doctorId}/services`).send({
        services: [{ serviceId }, { serviceId: secondService.id }],
      }),
    ]);

    expect(serviceWrite.status).toBe(200);
    expect(doctorWrite.status).toBe(200);
    const persisted = await database.client.doctorService.findMany({
      orderBy: { serviceId: 'asc' },
      where: { clinicId, doctorId },
    });
    expect(persisted.map(({ serviceId: id }) => id).sort()).toEqual(
      [serviceId, secondService.id].sort(),
    );
    expect([null, 23_000]).toContain(
      persisted.find((assignment) => assignment.serviceId === serviceId)
        ?.feeOverrideMinor,
    );
    expect(
      await database.client.auditLog.count({
        where: {
          action: {
            in: ['DOCTOR_SERVICES_UPDATED', 'SERVICE_DOCTORS_UPDATED'],
          },
          clinicId,
        },
      }),
    ).toBe(auditCountBefore + 2);
  });

  it('rejects a cross-tenant assignment and preserves the existing mapping', async () => {
    const denied = await api('put', `/api/v1/services/${serviceId}/doctors`)
      .send({ doctors: [{ doctorId: otherDoctorId }] })
      .expect(403);
    expect(denied.body).toMatchObject({ code: 'TENANT_MISMATCH' });

    const persisted = await database.client.doctorService.findMany({
      where: { serviceId },
    });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.doctorId).toBe(doctorId);

    const deniedService = await api(
      'put',
      `/api/v1/doctors/${doctorId}/services`,
    )
      .send({ services: [{ serviceId: otherServiceId }] })
      .expect(403);
    expect(deniedService.body).toMatchObject({ code: 'TENANT_MISMATCH' });
  });

  it('returns a stable conflict for duplicate service names', async () => {
    const duplicate = await api('post', '/api/v1/services')
      .send({
        durationMinutes: 30,
        name: 'Consultation',
      })
      .expect(409);
    expect(duplicate.body).toMatchObject({ code: 'RESOURCE_CONFLICT' });
  });

  it('lists and searches only patients from the authenticated clinic', async () => {
    await database.client.patient.createMany({
      data: [
        {
          clinicId,
          email: 'pilot-patient@example.test',
          name: 'Pilot Patient',
          whatsappE164: '+14155550151',
        },
        {
          clinicId: otherClinicId,
          name: 'Other Tenant Patient',
          whatsappE164: '+14155550152',
        },
      ],
    });
    const response = await api('get', '/api/v1/patients?search=pilot').expect(
      200,
    );
    expect(patientSummarySchema.array().parse(response.body)).toEqual([
      expect.objectContaining({
        appointmentCount: 0,
        name: 'Pilot Patient',
        whatsappE164: '+14155550151',
      }),
    ]);

    const listedPatient = patientSummarySchema.array().parse(response.body)[0];
    if (listedPatient === undefined) {
      throw new Error('Expected the clinic patient to be listed.');
    }
    const detailResponse = await api(
      'get',
      `/api/v1/patients/${listedPatient.id}`,
    ).expect(200);
    expect(patientDetailSchema.parse(detailResponse.body)).toMatchObject({
      appointmentCount: 0,
      conversationId: null,
      doctorsSeen: [],
      previousAppointments: [],
      servicesUsed: [],
      upcomingAppointments: [],
    });

    const otherPatient = await database.client.patient.findUniqueOrThrow({
      where: {
        clinicId_whatsappE164: {
          clinicId: otherClinicId,
          whatsappE164: '+14155550152',
        },
      },
    });
    await api('get', `/api/v1/patients/${otherPatient.id}`).expect(404);
  });

  it('deactivates records without deleting history and audits mutations', async () => {
    const doctor = doctorSchema.parse(
      (await api('delete', `/api/v1/doctors/${doctorId}`).expect(200)).body,
    );
    const service = serviceSchema.parse(
      (await api('delete', `/api/v1/services/${serviceId}`).expect(200)).body,
    );
    expect(doctor.isActive).toBe(false);
    expect(service.isActive).toBe(false);

    const auditActions = await database.client.auditLog.findMany({
      select: { action: true },
      where: { clinicId },
    });
    expect(auditActions.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'DOCTOR_CREATED',
        'DOCTOR_DEACTIVATED',
        'DOCTOR_SERVICES_UPDATED',
        'SERVICE_CREATED',
        'SERVICE_DOCTORS_UPDATED',
        'SERVICE_DEACTIVATED',
      ]),
    );
  });
});
