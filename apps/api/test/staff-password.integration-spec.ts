import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { authResponseSchema } from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for staff password integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('staff temporary password lifecycle', () => {
  let app: INestApplication;
  let auth: AuthService;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let ownerToken: string;
  let receptionistId: string;
  let receptionistMembershipId: string;
  let doctorId: string;
  let disabledId: string;
  const suffix = randomUUID();
  const ownerPassword = 'owner-password-is-secure';
  const temporaryPassword = 'temporary-password-one';
  const privatePassword = 'staff-private-password';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    auth = app.get(AuthService);
    database = app.get(DatabaseService);
    const hasher = new PasswordHasher();
    const [ownerHash, temporaryHash] = await Promise.all([
      hasher.hash(ownerPassword),
      hasher.hash(temporaryPassword),
    ]);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Staff Password Clinic',
          slug: `staff-password-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Staff Password Clinic',
          slug: `other-staff-password-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `staff-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Clinic Owner',
          passwordHash: ownerHash,
          memberships: {
            create: [
              { clinicId: clinic.id, role: 'OWNER' },
              { clinicId: otherClinic.id, role: 'OWNER' },
            ],
          },
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          loginId: `reception@staff-${suffix}`,
          mustChangePassword: true,
          name: 'Reception Staff',
          passwordHash: temporaryHash,
        },
      });
      const receptionistMembership = await transaction.clinicUser.create({
        data: {
          clinicId: clinic.id,
          role: 'RECEPTIONIST',
          userId: receptionist.id,
        },
      });
      const doctor = await transaction.user.create({
        data: {
          loginId: `doctor@staff-${suffix}`,
          mustChangePassword: true,
          name: 'Doctor Staff',
          passwordHash: temporaryHash,
          memberships: { create: { clinicId: clinic.id, role: 'DOCTOR' } },
        },
      });
      const disabled = await transaction.user.create({
        data: {
          loginId: `disabled@staff-${suffix}`,
          name: 'Disabled Staff',
          passwordHash: temporaryHash,
          memberships: {
            create: {
              clinicId: clinic.id,
              role: 'RECEPTIONIST',
              status: 'DISABLED',
            },
          },
        },
      });
      return {
        clinic,
        disabled,
        doctor,
        otherClinic,
        owner,
        receptionist,
        receptionistMembership,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    receptionistId = created.receptionist.id;
    receptionistMembershipId = created.receptionistMembership.id;
    doctorId = created.doctor.id;
    disabledId = created.disabled.id;
    ownerToken = (await auth.login(created.owner.email ?? '', ownerPassword))
      .accessToken;
  }, 20_000);

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.deleteMany({
      where: { id: { in: [ownerId, receptionistId, doctorId, disabledId] } },
    });
    await app.close();
  });

  it('forces a receptionist to replace the temporary password before clinic access', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        identifier: `  RECEPTION@STAFF-${suffix.toUpperCase()}  `,
        password: temporaryPassword,
      })
      .expect(200);
    const session = authResponseSchema.parse(login.body);
    expect(session.user).toMatchObject({
      id: receptionistId,
      mustChangePassword: true,
    });
    const secondSession = await auth.login(
      session.user.loginId ?? '',
      temporaryPassword,
    );

    const blocked = await request(app.getHttpServer())
      .get('/api/v1/tenancy/memberships')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(403);
    expect(blocked.body).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });

    const unchanged = await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ password: temporaryPassword })
      .expect(400);
    expect(unchanged.body).toMatchObject({ code: 'PASSWORD_MUST_DIFFER' });

    await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ password: privatePassword })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/tenancy/memberships')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(200);
    const repeatedChange = await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ password: 'another-private-password' })
      .expect(409);
    expect(repeatedChange.body).toMatchObject({
      code: 'PASSWORD_CHANGE_NOT_REQUIRED',
    });
    await expect(
      auth.authenticateAccessToken(secondSession.accessToken),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      auth.login(session.user.loginId ?? '', temporaryPassword),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      auth.login(session.user.loginId ?? '', privatePassword),
    ).resolves.toMatchObject({
      user: { mustChangePassword: false },
    });
  });

  it('allows doctor login IDs into the same forced-change boundary', async () => {
    const doctor = await database.client.user.findUniqueOrThrow({
      where: { id: doctorId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: doctor.loginId, password: temporaryPassword })
      .expect(200);
    expect(authResponseSchema.parse(response.body).user).toMatchObject({
      id: doctorId,
      mustChangePassword: true,
    });
  });

  it('does not authenticate staff with no active clinic membership', async () => {
    const disabled = await database.client.user.findUniqueOrThrow({
      where: { id: disabledId },
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: disabled.loginId, password: temporaryPassword })
      .expect(401);
  });

  it('lets only the clinic Owner reset a tenant-scoped staff password and revokes all sessions', async () => {
    const first = await auth.login(
      `reception@staff-${suffix}`,
      privatePassword,
    );
    const second = await auth.login(
      `reception@staff-${suffix}`,
      privatePassword,
    );
    const resetPassword = 'owner-issued-temporary-two';
    await request(app.getHttpServer())
      .post(`/api/v1/team/${receptionistMembershipId}/reset-password`)
      .set('Authorization', `Bearer ${first.accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ temporaryPassword: resetPassword })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/team/${receptionistMembershipId}/reset-password`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ temporaryPassword: resetPassword })
      .expect(201);

    await expect(
      auth.authenticateAccessToken(first.accessToken),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      auth.authenticateAccessToken(second.accessToken),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      auth.login(`reception@staff-${suffix}`, resetPassword),
    ).resolves.toMatchObject({ user: { mustChangePassword: true } });
    expect(
      await database.client.auditLog.count({
        where: {
          action: 'STAFF_PASSWORD_RESET',
          clinicId,
          entityId: receptionistId,
        },
      }),
    ).toBe(1);

    await request(app.getHttpServer())
      .post(`/api/v1/team/${receptionistMembershipId}/reset-password`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', otherClinicId)
      .send({ temporaryPassword: 'cross-tenant-password' })
      .expect(404);

    await database.client.clinicUser.create({
      data: {
        clinicId: otherClinicId,
        role: 'RECEPTIONIST',
        userId: receptionistId,
      },
    });
    const protectedSharedIdentity = await request(app.getHttpServer())
      .post(`/api/v1/team/${receptionistMembershipId}/reset-password`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ temporaryPassword: 'must-not-cross-clinic' })
      .expect(409);
    expect(protectedSharedIdentity.body).toMatchObject({
      code: 'STAFF_PASSWORD_RESET_NOT_ALLOWED',
    });
  });
});
