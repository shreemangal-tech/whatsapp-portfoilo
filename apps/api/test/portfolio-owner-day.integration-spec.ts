import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  authResponseSchema,
  portfolioDayPlanResultSchema,
  portfolioTaskSchema,
} from '@clinic/contracts';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { PortfolioMeetingsService } from '../src/portfolio/portfolio-meetings.service.js';

const connection = process.env.DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) {
  throw new Error(
    'Portfolio owner day tests require an isolated _test database.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('Portfolio owner day', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let cleanupApp: INestApplication | undefined;
  let cleanupDb: DatabaseService | undefined;
  const clinicIds: string[] = [];
  const userIds: string[] = [];
  const password = 'Synthetic-Owner-Day-Password';
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  tomorrow.setUTCHours(11, 0, 0, 0);
  const day = tomorrow.toISOString().slice(0, 10);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    cleanupApp = app;
    configureApplication(app);
    await app.init();
    db = app.get(DatabaseService);
    cleanupDb = db;
  });

  afterAll(async () => {
    if (cleanupDb) {
      await cleanupDb.client.auditLog.deleteMany({
        where: {
          OR: [
            { clinicId: { in: clinicIds } },
            { actorUserId: { in: userIds } },
          ],
        },
      });
      await cleanupDb.client.clinic.deleteMany({
        where: { id: { in: clinicIds } },
      });
      await cleanupDb.client.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
    await cleanupApp?.close();
  });

  async function createOwner() {
    const clinic = await db.client.clinic.create({
      data: {
        name: 'Synthetic owner day business',
        currency: 'INR',
        slug: `owner-day-${randomUUID()}`,
        timezone: 'UTC',
        businessWorkspace: true,
        portfolioActivatedAt: new Date(),
      },
    });
    clinicIds.push(clinic.id);
    const email = `owner-${randomUUID()}@example.test`;
    const user = await db.client.user.create({
      data: {
        email,
        emailVerifiedAt: new Date(),
        name: 'Synthetic task owner',
        passwordHash: await new PasswordHasher().hash(password),
        memberships: { create: { clinicId: clinic.id, role: 'OWNER' } },
      },
    });
    userIds.push(user.id);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    return {
      clinicId: clinic.id,
      token: authResponseSchema.parse(login.body).accessToken,
    };
  }

  function headers(owner: { clinicId: string; token: string }) {
    return {
      Authorization: `Bearer ${owner.token}`,
      'x-clinic-id': owner.clinicId,
    };
  }

  it('persists private tasks, validates input and isolates task IDs', async () => {
    const owner = await createOwner();
    const other = await createOwner();
    const api = request(app.getHttpServer());
    const path = '/api/v1/business/current/tasks';
    await api
      .post(path)
      .set(headers(owner))
      .send({ day, title: 'Plan', localTime: '99:99' })
      .expect(400);
    const added = await api
      .post(path)
      .set(headers(owner))
      .send({ day, title: 'Prepare proposal', localTime: '11:30' })
      .expect(201);
    const task = portfolioTaskSchema.parse(added.body);
    await api.get(path).query({ day }).set(headers(other)).expect(200, []);
    await api
      .patch(`${path}/${task.id}`)
      .set(headers(other))
      .send({ completed: true })
      .expect(404);
    const updated = await api
      .patch(`${path}/${task.id}`)
      .set(headers(owner))
      .send({ title: 'Send proposal', completed: true })
      .expect(200);
    expect(portfolioTaskSchema.parse(updated.body)).toMatchObject({
      title: 'Send proposal',
      completed: true,
      localTime: '11:30',
    });
    await api
      .get(path)
      .query({ day })
      .set(headers(owner))
      .expect(200, [updated.body]);
    await api
      .delete(`${path}/${task.id}`)
      .set(headers(owner))
      .expect(200, { deleted: true });
    await api.get(path).query({ day }).set(headers(owner)).expect(200, []);
    const plan = await api
      .post(`${path}/plan`)
      .set(headers(owner))
      .send({
        day,
        notes: '09:15 Review schedule; Call supplier',
        organizeWithAi: false,
      })
      .expect(201);
    const list = await api
      .get(path)
      .query({ day })
      .set(headers(owner))
      .expect(200);
    const saved = portfolioDayPlanResultSchema.parse(plan.body);
    expect(saved.usedAi).toBe(false);
    expect(saved.tasks).toHaveLength(2);
    const persisted = portfolioTaskSchema.array().parse(list.body);
    expect(
      persisted.map(({ title, localTime }) => ({ title, localTime })),
    ).toEqual([
      { title: 'Review schedule', localTime: '09:15' },
      { title: 'Call supplier', localTime: null },
    ]);
    await api.get(path).query({ day }).set(headers(other)).expect(200, []);
  });

  it('shows customer details and allows only one pending request to confirm for a slot', async () => {
    const owner = await createOwner();
    const typeId = randomUUID();
    const policy = {
      businessId: owner.clinicId,
      mode: 'OWNER_APPROVAL',
      timezone: 'UTC',
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeMinutes: 0,
      maximumAdvanceDays: 30,
      meetingTypes: [
        { id: typeId, name: 'Consultation', durationMinutes: 30, active: true },
      ],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: [{ startMinute: 540, endMinute: 1020 }],
        breaks: [],
      })),
      closedDates: [],
      updatedAt: new Date().toISOString(),
    };
    await db.client.portfolioCalendar.create({
      data: {
        clinicId: owner.clinicId,
        timezone: policy.timezone,
        mode: policy.mode,
        policyJson: policy,
      },
    });
    const meetings = app.get(PortfolioMeetingsService);
    const payload = {
      meetingTypeId: typeId,
      customerName: 'Synthetic customer',
      customerEmail: 'customer@example.test',
      customerPhone: '+14155550100',
      purpose: 'Discuss a project',
      startsAt: tomorrow.toISOString(),
      idempotencyKey: randomUUID(),
    };
    const first = await meetings.request(owner.clinicId, payload);
    await expect(
      meetings.request(owner.clinicId, payload),
    ).resolves.toMatchObject({ id: first.id });
    const second = await meetings.request(owner.clinicId, {
      ...payload,
      idempotencyKey: randomUUID(),
    });
    expect(first.status).toBe('PENDING');
    const api = request(app.getHttpServer());
    const listed = await api
      .get('/api/v1/business/current/meetings')
      .query({ status: 'PENDING' })
      .set(headers(owner))
      .expect(200);
    expect(listed.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          customerEmail: payload.customerEmail,
          purpose: payload.purpose,
        }),
      ]),
    );
    const supportEmail = `support-${randomUUID()}@example.test`;
    const support = await db.client.user.create({
      data: {
        email: supportEmail,
        emailVerifiedAt: new Date(),
        name: 'Synthetic platform owner',
        platformRole: 'PLATFORM_OWNER',
        passwordHash: await new PasswordHasher().hash(password),
      },
    });
    userIds.push(support.id);
    const signIn = await api
      .post('/api/v1/auth/login')
      .send({
        identifier: supportEmail,
        password,
      })
      .expect(200);
    const supportHeaders = headers({
      clinicId: owner.clinicId,
      token: authResponseSchema.parse(signIn.body).accessToken,
    });
    await api
      .get('/api/v1/business/current/tasks')
      .query({ day })
      .set(supportHeaders)
      .expect(403);
    const supportRows = await api
      .get('/api/v1/business/current/meetings')
      .set(supportHeaders)
      .expect(200);
    expect(supportRows.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          customerEmail: null,
          purpose: null,
        }),
      ]),
    );
    const results = await Promise.all(
      [first.id, second.id].map((id) =>
        api
          .patch(`/api/v1/business/current/meetings/${id}/decision`)
          .set(headers(owner))
          .send({ status: 'CONFIRMED' }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: owner.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(1);
  });
});
