import { createHash, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { authResponseSchema } from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PasswordResetService } from '../src/auth/password-reset.service.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { MailService } from '../src/mail/mail.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for auth integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

interface CapturedPasswordReset {
  email: string;
  idempotencyKey: string;
  name: string;
  token: string;
}

class CapturingMailService implements Pick<
  MailService,
  'sendOwnerActivation' | 'sendPasswordReset'
> {
  readonly passwordResets: CapturedPasswordReset[] = [];

  sendOwnerActivation(): Promise<void> {
    return Promise.resolve();
  }

  sendPasswordReset(input: CapturedPasswordReset): Promise<void> {
    this.passwordResets.push(input);
    return Promise.resolve();
  }
}

describe('authentication lifecycle', () => {
  let app: INestApplication;
  let auth: AuthService;
  let database: DatabaseService;
  let mail: CapturingMailService;
  let passwordReset: PasswordResetService;
  let cleanupApp: INestApplication | undefined;
  let cleanupDatabase: DatabaseService | undefined;
  let cleanupClinicId: string | undefined;
  const cleanupUserIds: string[] = [];
  let userId: string;
  let loginIdUserId: string;
  let unverifiedClinicId: string;
  let unverifiedOwnerId: string;
  const email = `owner-${randomUUID()}@example.test`;
  const password = 'correct horse battery staple';

  beforeAll(async () => {
    mail = new CapturingMailService();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    cleanupApp = app;
    configureApplication(app);
    await app.init();
    auth = app.get(AuthService);
    database = app.get(DatabaseService);
    cleanupDatabase = database;
    passwordReset = app.get(PasswordResetService);
    const passwordHash = await new PasswordHasher().hash(password);
    const user = await database.client.user.create({
      data: {
        email,
        emailVerifiedAt: new Date(),
        name: 'Integration Owner',
        passwordHash,
      },
    });
    userId = user.id;
    cleanupUserIds.push(user.id);
    const loginIdUser = await database.client.user.create({
      data: {
        loginId: `reception@${randomUUID()}`,
        name: 'Login ID Receptionist',
        passwordHash,
      },
    });
    loginIdUserId = loginIdUser.id;
    cleanupUserIds.push(loginIdUser.id);
    const unverifiedClinic = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Unverified owner test clinic',
        slug: `unverified-owner-${randomUUID()}`,
        timezone: 'America/Los_Angeles',
      },
    });
    unverifiedClinicId = unverifiedClinic.id;
    cleanupClinicId = unverifiedClinic.id;
    await database.client.clinicUser.create({
      data: { clinicId: unverifiedClinic.id, role: 'OWNER', userId },
    });
    await database.client.clinicUser.create({
      data: {
        clinicId: unverifiedClinic.id,
        role: 'RECEPTIONIST',
        userId: loginIdUser.id,
      },
    });
    const unverifiedOwner = await database.client.user.create({
      data: {
        email: `unverified-${randomUUID()}@example.test`,
        name: 'Unverified Owner',
        passwordHash,
        memberships: {
          create: { clinicId: unverifiedClinic.id, role: 'OWNER' },
        },
      },
    });
    unverifiedOwnerId = unverifiedOwner.id;
    cleanupUserIds.push(unverifiedOwner.id);
  }, 20_000);

  afterAll(async () => {
    if (cleanupDatabase !== undefined) {
      if (cleanupClinicId !== undefined) {
        await cleanupDatabase.client.auditLog.deleteMany({
          where: { clinicId: cleanupClinicId },
        });
        await cleanupDatabase.client.clinic.deleteMany({
          where: { id: cleanupClinicId },
        });
      }
      if (cleanupUserIds.length > 0) {
        await cleanupDatabase.client.user.deleteMany({
          where: {
            id: { in: cleanupUserIds },
          },
        });
      }
    }
    await cleanupApp?.close();
  });

  it('uses the same generic response for unknown users and incorrect passwords', async () => {
    const unknown = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: `missing-${randomUUID()}@example.test`, password })
      .expect(401);
    const incorrect = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password: 'incorrect password' })
      .expect(401);

    expect(unknown.body).toEqual(incorrect.body);
    expect(unknown.body).toMatchObject({
      code: 'AUTHENTICATION_FAILED',
      statusCode: 401,
    });
  });

  it('accepts a normalized staff login ID without treating it as email', async () => {
    const user = await database.client.user.findUniqueOrThrow({
      where: { id: loginIdUserId },
    });
    if (user.loginId === null)
      throw new Error('Expected a login ID test user.');
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: `  ${user.loginId.toUpperCase()}  `, password })
      .expect(200);

    expect(authResponseSchema.parse(response.body).user).toMatchObject({
      email: null,
      id: loginIdUserId,
      loginId: user.loginId,
    });
  });

  it('logs in, rotates once, rejects replay, and revokes the session on logout', async () => {
    const agent = request.agent(app.getHttpServer());
    const login = await agent
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    const loginBody = authResponseSchema.parse(login.body);
    const rawSetCookie: unknown = login.headers['set-cookie'];
    const setCookies = Array.isArray(rawSetCookie)
      ? (rawSetCookie as unknown[]).filter(
          (value): value is string => typeof value === 'string',
        )
      : typeof rawSetCookie === 'string'
        ? [rawSetCookie]
        : [];
    const originalCookie = setCookies[0]?.split(';', 1)[0];

    expect(originalCookie).toBeDefined();
    expect(setCookies.join(';')).toContain('HttpOnly');
    expect(setCookies.join(';')).toContain('SameSite=Strict');
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(200, {
        email,
        id: userId,
        loginId: null,
        mustChangePassword: false,
        name: 'Integration Owner',
        platformRole: null,
      });

    const refreshed = await agent.post('/api/v1/auth/refresh').expect(200);
    const refreshedBody = authResponseSchema.parse(refreshed.body);
    expect(refreshedBody.accessToken).not.toBe(loginBody.accessToken);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', originalCookie ?? '')
      .expect(401);

    // Replaying the original, spent refresh token revokes the whole session.
    await agent.post('/api/v1/auth/refresh').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshedBody.accessToken}`)
      .expect(401);
    await agent.post('/api/v1/auth/logout').expect(204);
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshedBody.accessToken}`)
      .expect(401);
  });

  it('rejects an active Clinic Owner whose email is not verified', async () => {
    const owner = await database.client.user.findUniqueOrThrow({
      where: { id: unverifiedOwnerId },
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: owner.email, password })
      .expect(401);
  });

  it('rejects malformed refresh cookies with the generic auth error', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set(
        'Cookie',
        'clinic_refresh=not-a-valid-session.token-with-enough-characters',
      )
      .expect(401);

    expect(response.body).toMatchObject({
      code: 'AUTHENTICATION_FAILED',
      statusCode: 401,
    });
  });

  it('resets a verified owner password once and revokes every active session', async () => {
    const firstSession = await auth.login(email, password);
    const secondSession = await auth.login(email, password);
    const firstRequest = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email: email.toUpperCase() })
      .expect(202);
    const firstReset = mail.passwordResets[0];
    if (firstReset === undefined)
      throw new Error('Expected a password reset email.');
    const firstHash = createHash('sha256')
      .update(firstReset.token)
      .digest('hex');
    const storedFirst =
      await database.client.passwordResetToken.findUniqueOrThrow({
        where: { tokenHash: firstHash },
      });
    expect(storedFirst.tokenHash).not.toBe(firstReset.token);

    await database.client.passwordResetToken.update({
      data: { expiresAt: new Date(Date.now() - 1_000) },
      where: { id: storedFirst.id },
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ password: 'new secure owner password', token: firstReset.token })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email })
      .expect(202);
    const unknownRequest = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email: `missing-${randomUUID()}@example.test` })
      .expect(202);
    expect(firstRequest.body).toEqual(unknownRequest.body);
    const invalidatedFirst =
      await database.client.passwordResetToken.findUniqueOrThrow({
        where: { id: storedFirst.id },
      });
    expect(invalidatedFirst.usedAt).toBeInstanceOf(Date);

    const activeReset = mail.passwordResets[1];
    if (activeReset === undefined)
      throw new Error('Expected a replacement password reset email.');
    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ password: 'new secure owner password', token: activeReset.token })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ password: 'another secure password', token: activeReset.token })
      .expect(409);

    await expect(
      auth.authenticateAccessToken(firstSession.accessToken),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      auth.authenticateAccessToken(secondSession.accessToken),
    ).rejects.toMatchObject({ status: 401 });
    await expect(auth.login(email, password)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      auth.login(email, 'new secure owner password'),
    ).resolves.toMatchObject({ user: { id: userId } });
    expect(
      await database.client.auditLog.count({
        where: {
          action: 'OWNER_PASSWORD_RESET',
          clinicId: unverifiedClinicId,
          entityId: userId,
        },
      }),
    ).toBe(1);
  });

  it('serializes concurrent reset requests to one current token', async () => {
    await Promise.all(
      Array.from({ length: 5 }, () => passwordReset.request(email)),
    );

    expect(
      await database.client.passwordResetToken.count({
        where: { userId, usedAt: null },
      }),
    ).toBe(1);
  });

  it('rate limits repeated login attempts', async () => {
    let receivedRateLimit = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: email, password: 'incorrect password' });
      if (response.status === 429) {
        receivedRateLimit = true;
        break;
      }
    }

    expect(receivedRateLimit).toBe(true);
  });
});
