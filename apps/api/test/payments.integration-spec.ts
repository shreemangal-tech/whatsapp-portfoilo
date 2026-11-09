import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  offlinePaymentListSchema,
  offlinePaymentSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for payment integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('SAAS-009 offline payment management', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicAId: string;
  let clinicBId: string;
  let subscriptionAId: string;
  let subscriptionBId: string;
  let planId: string;
  let platformOwnerId: string;
  let clinicOwnerId: string;
  let platformToken: string;
  let clinicOwnerToken: string;
  let paymentId = '';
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
      const clinicA = await transaction.clinic.create({
        data: {
          currency: 'INR',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Payment Clinic A',
          slug: `payment-a-${suffix}`,
          timezone: 'Asia/Kolkata',
        },
      });
      const clinicB = await transaction.clinic.create({
        data: {
          currency: 'INR',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Payment Clinic B',
          slug: `payment-b-${suffix}`,
          timezone: 'Asia/Kolkata',
        },
      });
      const platformOwner = await transaction.user.create({
        data: {
          email: `payment-platform-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Payment Platform Owner',
          passwordHash,
          platformRole: 'PLATFORM_OWNER',
        },
      });
      const clinicOwner = await transaction.user.create({
        data: {
          email: `payment-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Payment Clinic Owner',
          passwordHash,
        },
      });
      await transaction.clinicUser.create({
        data: {
          clinicId: clinicA.id,
          role: 'OWNER',
          userId: clinicOwner.id,
        },
      });
      const plan = await transaction.plan.create({
        data: {
          code: `PAYMENT_${suffix.replaceAll('-', '_').toUpperCase()}`,
          currency: 'INR',
          doctorLimit: 3,
          name: 'Payment Test Plan',
          priceMinor: 250_000,
          receptionistLimit: 2,
        },
      });
      const subscriptionA = await transaction.clinicSubscription.create({
        data: {
          agreedPriceMinor: 250_000,
          clinicId: clinicA.id,
          currency: 'INR',
          endsAt: new Date('2026-09-30T23:59:59.000Z'),
          planId: plan.id,
          startsAt: new Date('2026-09-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      });
      const subscriptionB = await transaction.clinicSubscription.create({
        data: {
          agreedPriceMinor: 250_000,
          clinicId: clinicB.id,
          currency: 'INR',
          endsAt: new Date('2026-09-30T23:59:59.000Z'),
          planId: plan.id,
          startsAt: new Date('2026-09-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      });
      return {
        clinicA,
        clinicB,
        clinicOwner,
        plan,
        platformOwner,
        subscriptionA,
        subscriptionB,
      };
    });

    clinicAId = created.clinicA.id;
    clinicBId = created.clinicB.id;
    subscriptionAId = created.subscriptionA.id;
    subscriptionBId = created.subscriptionB.id;
    planId = created.plan.id;
    platformOwnerId = created.platformOwner.id;
    clinicOwnerId = created.clinicOwner.id;
    platformToken = await login(requiredEmail(created.platformOwner.email));
    clinicOwnerToken = await login(requiredEmail(created.clinicOwner.email));
  });

  afterAll(async () => {
    await database.client.payment.deleteMany({
      where: { clinicId: { in: [clinicAId, clinicBId] } },
    });
    await database.client.$executeRaw`
      DELETE FROM platform_audit_logs
      WHERE actor_user_id = ${platformOwnerId}::uuid
        AND entity_type = 'PAYMENT'
    `;
    await database.client.clinicSubscription.deleteMany({
      where: { clinicId: { in: [clinicAId, clinicBId] } },
    });
    await database.client.plan.delete({ where: { id: planId } });
    await database.client.user.deleteMany({
      where: { id: { in: [platformOwnerId, clinicOwnerId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicAId, clinicBId] } },
    });
    await app.close();
  });

  function requiredEmail(email: string | null): string {
    if (email === null) throw new Error('Expected an email-backed test user.');
    return email;
  }

  async function login(identifier: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier, password })
      .expect(200);
    return authResponseSchema.parse(response.body).accessToken;
  }

  it('restricts payment management to Platform Owner', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/platform/payments')
      .set('Authorization', `Bearer ${clinicOwnerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${clinicOwnerToken}`)
      .send({
        amountMinor: 250_000,
        method: 'UPI',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        subscriptionId: subscriptionAId,
      })
      .expect(403);
  });

  it('records a linked payment without mutating subscription state', async () => {
    const before = await database.client.clinicSubscription.findUniqueOrThrow({
      where: { id: subscriptionAId },
    });

    const response = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Request-Id', 'saas-009-record-payment')
      .send({
        amountMinor: 250_000,
        idempotencyKey: '00000000-0000-4000-8000-000000000901',
        method: 'UPI',
        notes: ' September renewal ',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        reference: ' UTR-009-001 ',
        subscriptionId: subscriptionAId,
      })
      .expect(201);

    const payment = offlinePaymentSchema.parse(response.body);
    paymentId = payment.id;
    expect(payment).toMatchObject({
      amountMinor: 250_000,
      currency: 'INR',
      method: 'UPI',
      notes: 'September renewal',
      reference: 'UTR-009-001',
      recordedBy: { id: platformOwnerId },
      subscription: { id: subscriptionAId, status: 'ACTIVE' },
    });

    const after = await database.client.clinicSubscription.findUniqueOrThrow({
      where: { id: subscriptionAId },
    });
    expect(after.status).toBe(before.status);
    expect(after.startsAt).toEqual(before.startsAt);
    expect(after.endsAt).toEqual(before.endsAt);

    const audits = await database.client.$queryRaw<
      { action: string; request_id: string }[]
    >`
      SELECT action, request_id
      FROM platform_audit_logs
      WHERE entity_id = ${payment.id}::uuid
    `;
    expect(audits).toEqual([
      {
        action: 'PLATFORM_PAYMENT_RECORDED',
        request_id: 'saas-009-record-payment',
      },
    ]);

    const retried = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 250_000,
        idempotencyKey: '00000000-0000-4000-8000-000000000901',
        method: 'UPI',
        notes: ' September renewal ',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        reference: ' UTR-009-001 ',
        subscriptionId: subscriptionAId,
      })
      .expect(201);
    expect(offlinePaymentSchema.parse(retried.body).id).toBe(payment.id);
    expect(
      await database.client.payment.count({
        where: {
          clinicId: clinicAId,
          idempotencyKey: '00000000-0000-4000-8000-000000000901',
        },
      }),
    ).toBe(1);

    const conflict = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 250_001,
        idempotencyKey: '00000000-0000-4000-8000-000000000901',
        method: 'UPI',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        reference: 'UTR-009-001',
        subscriptionId: subscriptionAId,
      })
      .expect(409);
    expect(conflict.body).toMatchObject({
      code: 'PAYMENT_IDEMPOTENCY_CONFLICT',
    });
  });

  it('rejects cross-clinic subscription links and currency drift', async () => {
    const wrongSubscription = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 250_000,
        method: 'BANK_TRANSFER',
        paidAt: '2026-09-14T11:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        subscriptionId: subscriptionBId,
      })
      .expect(404);
    expect(wrongSubscription.body).toMatchObject({
      code: 'PAYMENT_SUBSCRIPTION_NOT_FOUND',
    });

    const wrongCurrency = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 250_000,
        currency: 'USD',
        method: 'BANK_TRANSFER',
        paidAt: '2026-09-14T11:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        subscriptionId: subscriptionAId,
      })
      .expect(400);
    expect(wrongCurrency.body).toMatchObject({
      code: 'PAYMENT_CURRENCY_MISMATCH',
      expectedCurrency: 'INR',
    });
  });

  it('rejects invalid amount and period input before writing', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 0,
        method: 'CASH',
        paidAt: '2026-09-14T12:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 100,
        method: 'CASH',
        paidAt: '2026-09-14T12:00:00.000Z',
        periodFrom: '2026-10-01',
        periodTo: '2026-09-30',
      })
      .expect(400);
  });

  it('lists and fetches payments with bounded platform filters', async () => {
    const secondResponse = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicBId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 100_000,
        method: 'CASH',
        paidAt: '2026-09-13T09:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
      })
      .expect(201);
    const second = offlinePaymentSchema.parse(secondResponse.body);
    expect(second.subscription).toBeNull();
    expect(second.currency).toBe('INR');

    const additionalResponse = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicAId}/payments`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        amountMinor: 125_000,
        method: 'UPI',
        paidAt: '2026-09-15T09:00:00.000Z',
        periodFrom: '2026-10-01',
        periodTo: '2026-10-31',
        subscriptionId: subscriptionAId,
      })
      .expect(201);
    const additional = offlinePaymentSchema.parse(additionalResponse.body);

    const listResponse = await request(app.getHttpServer())
      .get('/api/v1/platform/payments')
      .query({ clinicId: clinicAId, method: 'UPI' })
      .set('Authorization', `Bearer ${platformToken}`)
      .expect(200);
    const list = offlinePaymentListSchema.parse(listResponse.body);
    expect(list.truncated).toBe(false);
    expect(list.items.map(({ id }) => id)).toContain(paymentId);
    expect(list.items.every(({ clinic }) => clinic.id === clinicAId)).toBe(
      true,
    );
    expect(list.items.every(({ method }) => method === 'UPI')).toBe(true);

    const firstPageResponse = await request(app.getHttpServer())
      .get('/api/v1/platform/payments')
      .query({ clinicId: clinicAId, limit: 1, method: 'UPI' })
      .set('Authorization', `Bearer ${platformToken}`)
      .expect(200);
    const firstPage = offlinePaymentListSchema.parse(firstPageResponse.body);
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPageResponse = await request(app.getHttpServer())
      .get('/api/v1/platform/payments')
      .query({
        clinicId: clinicAId,
        cursor: firstPage.nextCursor,
        limit: 1,
        method: 'UPI',
      })
      .set('Authorization', `Bearer ${platformToken}`)
      .expect(200);
    const secondPage = offlinePaymentListSchema.parse(secondPageResponse.body);
    expect(
      new Set([...firstPage.items, ...secondPage.items].map(({ id }) => id)),
    ).toEqual(new Set([paymentId, additional.id]));

    const getResponse = await request(app.getHttpServer())
      .get(`/api/v1/platform/payments/${paymentId}`)
      .set('Authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(offlinePaymentSchema.parse(getResponse.body).id).toBe(paymentId);
  });
});
