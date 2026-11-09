import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  appointmentAnalyticsSchema,
  authResponseSchema,
  dashboardAnalyticsSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for analytics integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('dashboard analytics', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let receptionistId: string;
  let ownerToken: string;
  let receptionistToken: string;
  const suffix = randomUUID();
  const password = 'correct horse battery staple';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const passwordHash = await new PasswordHasher().hash(password);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Analytics Clinic',
          slug: `analytics-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Analytics Clinic',
          slug: `analytics-other-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `analytics-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Analytics Owner',
          passwordHash,
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          email: `analytics-reception-${suffix}@example.test`,
          name: 'Analytics Receptionist',
          passwordHash,
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
          { clinicId: otherClinic.id, role: 'OWNER', userId: owner.id },
          {
            clinicId: clinic.id,
            role: 'RECEPTIONIST',
            userId: receptionist.id,
          },
        ],
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 10000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Dr Analytics',
        },
      });
      const otherDoctor = await transaction.doctor.create({
        data: {
          clinicId: otherClinic.id,
          consultationFeeMinor: 10000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Dr Other',
        },
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          name: 'Dashboard Patient',
          whatsappE164: `+1415${Date.now().toString().slice(-7)}`,
        },
      });
      const otherPatient = await transaction.patient.create({
        data: {
          clinicId: otherClinic.id,
          whatsappE164: `+1416${Date.now().toString().slice(-7)}`,
        },
      });
      const statuses = [
        'HELD',
        'CONFIRMED',
        'CANCELLED',
        'COMPLETED',
        'NO_SHOW',
      ] as const;
      await transaction.appointment.createMany({
        data: statuses.map((status, index) => ({
          bookingReference: `ANA-${suffix.slice(0, 8)}-${String(index)}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinic.id,
          doctorId: doctor.id,
          endAt: new Date(`2026-08-09T0${String(index + 1)}:30:00.000Z`),
          patientId: patient.id,
          source: 'ADMIN',
          startAt: new Date(`2026-08-09T0${String(index + 1)}:00:00.000Z`),
          status,
          timezone: clinic.timezone,
        })),
      });
      await transaction.appointment.create({
        data: {
          bookingReference: `ANA-FUTURE-${suffix.slice(0, 8)}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinic.id,
          doctorId: doctor.id,
          endAt: new Date('2035-08-19T08:30:00.000Z'),
          patientId: patient.id,
          source: 'ADMIN',
          startAt: new Date('2035-08-19T08:00:00.000Z'),
          status: 'CONFIRMED',
          timezone: clinic.timezone,
        },
      });
      await transaction.appointment.create({
        data: {
          bookingReference: `ANA-OTHER-${suffix.slice(0, 8)}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: otherClinic.id,
          doctorId: otherDoctor.id,
          endAt: new Date('2026-08-09T04:30:00.000Z'),
          patientId: otherPatient.id,
          source: 'ADMIN',
          startAt: new Date('2026-08-09T04:00:00.000Z'),
          status: 'CONFIRMED',
          timezone: otherClinic.timezone,
        },
      });
      const conversation = await transaction.conversation.create({
        data: {
          clinicId: clinic.id,
          handoffRequestedAt: new Date('2026-08-08T20:00:00.000Z'),
          lastMessageAt: new Date('2026-08-08T20:01:00.000Z'),
          mode: 'HUMAN',
          patientId: patient.id,
          unreadCount: 2,
          whatsappPhoneNumberId: `analytics-phone-${suffix}`,
        },
      });
      await transaction.message.create({
        data: {
          clinicId: clinic.id,
          conversationId: conversation.id,
          createdAt: new Date('2026-08-09T03:00:00.000Z'),
          direction: 'OUTBOUND',
          failureCode: 'PROVIDER_REJECTED',
          failureMessage: 'Provider rejected the message.',
          messageType: 'TEXT',
          senderType: 'BOT',
          status: 'FAILED',
          textBody: 'Appointment update',
        },
      });
      return { clinic, otherClinic, owner, receptionist };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    receptionistId = created.receptionist.id;
    ownerToken = await login(requiredEmail(created.owner.email));
    receptionistToken = await login(requiredEmail(created.receptionist.email));
  });

  afterAll(async () => {
    await database.client.appointment.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.deleteMany({
      where: { id: { in: [ownerId, receptionistId] } },
    });
    await app.close();
  });

  function requiredEmail(email: string | null): string {
    if (email === null) throw new Error('Expected an email-backed test user.');
    return email;
  }

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    return authResponseSchema.parse(response.body).accessToken;
  }

  function get(path: string, token = ownerToken) {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', clinicId);
  }

  it('summarizes the selected clinic-local day without tenant leakage', async () => {
    const response = await get(
      '/api/v1/analytics/dashboard?date=2026-08-08',
    ).expect(200);
    const dashboard = dashboardAnalyticsSchema.parse(response.body);
    expect(dashboard.counts).toEqual({
      total: 5,
      pending: 1,
      confirmed: 1,
      cancelled: 1,
      completed: 1,
      noShow: 1,
    });
    expect(dashboard.handoffWaiting).toBe(1);
    expect(dashboard.recentConversations).toHaveLength(1);
    expect(dashboard.messageFailures).toHaveLength(1);
    expect(dashboard.upcomingAppointments).toEqual([
      expect.objectContaining({
        bookingReference: `ANA-FUTURE-${suffix.slice(0, 8)}`,
        status: 'CONFIRMED',
      }),
    ]);
    expect(JSON.stringify(dashboard)).not.toContain('Dr Other');
  });

  it('returns zero-filled daily appointment aggregates in clinic time', async () => {
    const response = await get(
      '/api/v1/analytics/appointments?from=2026-08-08&to=2026-08-09',
    ).expect(200);
    const analytics = appointmentAnalyticsSchema.parse(response.body);
    expect(analytics.days).toHaveLength(2);
    expect(analytics.days[0]?.counts.total).toBe(5);
    expect(analytics.days[1]?.counts.total).toBe(0);
    expect(analytics.totals.total).toBe(5);
  });

  it('rejects invalid ranges and users without dashboard permission', async () => {
    const invalid = await get(
      '/api/v1/analytics/appointments?from=2026-08-09&to=2026-08-08',
    ).expect(400);
    expect(invalid.body).toMatchObject({ code: 'INVALID_ANALYTICS_RANGE' });
    await get(
      '/api/v1/analytics/dashboard?date=2026-08-08',
      receptionistToken,
    ).expect(403);
  });
});
