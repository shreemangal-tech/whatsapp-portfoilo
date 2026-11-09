import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  clinicContextSchema,
  clinicMembershipSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for tenancy integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('tenant context isolation', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let accessToken: string;
  let ownClinicId: string;
  let otherClinicId: string;
  const suffix = randomUUID();
  const email = `receptionist-${suffix}@example.test`;
  const password = 'correct horse battery staple';
  const createdUserIds: string[] = [];
  const createdClinicIds: string[] = [];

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
      const user = await transaction.user.create({
        data: { email, name: 'Clinic A Receptionist', passwordHash },
      });
      const otherUser = await transaction.user.create({
        data: {
          email: `owner-${suffix}@example.test`,
          name: 'Clinic B Owner',
          passwordHash,
        },
      });
      const ownClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Isolation Clinic A',
          slug: `isolation-a-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Isolation Clinic B',
          slug: `isolation-b-${suffix}`,
          timezone: 'America/New_York',
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: ownClinic.id, role: 'RECEPTIONIST', userId: user.id },
          { clinicId: otherClinic.id, role: 'OWNER', userId: otherUser.id },
        ],
      });
      return { otherClinic, otherUser, ownClinic, user };
    });
    ownClinicId = created.ownClinic.id;
    otherClinicId = created.otherClinic.id;
    createdClinicIds.push(ownClinicId, otherClinicId);
    createdUserIds.push(created.user.id, created.otherUser.id);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: createdClinicIds } },
    });
    await app.close();
  });

  it('lists only memberships derived from the authenticated user', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/memberships')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const memberships = clinicMembershipSchema.array().parse(response.body);

    expect(memberships).toHaveLength(1);
    expect(memberships[0]?.clinic.id).toBe(ownClinicId);
  });

  it('resolves an owned clinic and its receptionist permissions', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', ownClinicId)
      .expect(200);
    const context = clinicContextSchema.parse(response.body);

    expect(context).toMatchObject({
      clinicId: ownClinicId,
      role: 'RECEPTIONIST',
      timezone: 'America/Los_Angeles',
    });
    expect(context.permissions).toContain('APPOINTMENT_WRITE');
    expect(context.permissions).not.toContain('TEAM_MANAGE');
  });

  it('rejects a valid clinic ID owned by another tenant', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', otherClinicId)
      .expect(403);

    expect(response.body).toMatchObject({ code: 'TENANT_MISMATCH' });
  });

  it('requires an explicit clinic selection for tenant-owned routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);

    expect(response.body).toMatchObject({ code: 'CLINIC_CONTEXT_REQUIRED' });
  });
});
