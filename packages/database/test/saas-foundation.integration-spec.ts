import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabaseClient } from '../src/index.js';

const connectionString = process.env.DATABASE_URL;
if (connectionString === undefined) {
  throw new Error('DATABASE_URL is required for database integration tests.');
}

const databaseName = new URL(connectionString).pathname.replace(/^\//, '');
if (!databaseName.endsWith('_test')) {
  throw new Error(
    'Integration tests refuse to run against a database without a _test suffix.',
  );
}

const database = createDatabaseClient({ connectionString, maxConnections: 3 });
const clinicIds: string[] = [];
const userIds: string[] = [];
const planIds: string[] = [];

describe('SaaS roles and billing persistence foundation', () => {
  beforeAll(async () => {
    await database.$queryRaw`SELECT 1`;
  });

  afterAll(async () => {
    await database.payment.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await database.clinicSubscription.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await database.planFeature.deleteMany({
      where: { planId: { in: planIds } },
    });
    await database.plan.deleteMany({ where: { id: { in: planIds } } });
    await database.doctor.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await database.staffPermission.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await database.clinicUser.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await database.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    await database.emailVerificationToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await database.user.deleteMany({ where: { id: { in: userIds } } });
    await database.$disconnect();
  });

  it('persists secure identities and rejects cross-tenant staff, doctor, and payment links', async () => {
    const suffix = randomUUID();
    const [clinicA, clinicB] = await Promise.all([
      database.clinic.create({
        data: {
          currency: 'USD',
          name: 'SaaS foundation a',
          slug: `saas-foundation-a-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      }),
      database.clinic.create({
        data: {
          currency: 'USD',
          name: 'SaaS foundation b',
          slug: `saas-foundation-b-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      }),
    ]);
    clinicIds.push(clinicA.id, clinicB.id);

    const [platformOwner, doctorUser, legacyManager] = await Promise.all([
      database.user.create({
        data: {
          email: `platform-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Platform Owner',
          passwordHash: 'test-only-password-hash',
          platformRole: 'PLATFORM_OWNER',
        },
      }),
      database.user.create({
        data: {
          loginId: `doctor@${suffix}`,
          mustChangePassword: true,
          name: 'Doctor User',
          passwordHash: 'test-only-password-hash',
        },
      }),
      database.user.create({
        data: {
          email: `legacy-manager-${suffix}@example.test`,
          name: 'Legacy Manager',
          passwordHash: 'test-only-password-hash',
        },
      }),
    ]);
    userIds.push(platformOwner.id, doctorUser.id, legacyManager.id);

    await expect(
      database.user.create({
        data: {
          loginId: doctorUser.loginId,
          name: 'Duplicate Staff Identity',
          passwordHash: 'test-only-password-hash',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const doctorMembership = await database.clinicUser.create({
      data: {
        clinicId: clinicA.id,
        role: 'DOCTOR',
        userId: doctorUser.id,
      },
    });
    await expect(
      database.clinicUser.create({
        data: {
          clinicId: clinicA.id,
          role: 'ADMIN',
          userId: legacyManager.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
    const managerMembership = await database.clinicUser.create({
      data: {
        clinicId: clinicA.id,
        role: 'RECEPTIONIST',
        userId: legacyManager.id,
      },
    });
    expect(managerMembership.role).toBe('RECEPTIONIST');

    await database.doctor.create({
      data: {
        clinicId: clinicA.id,
        consultationFeeMinor: 5_000,
        currency: 'USD',
        defaultSlotDurationMinutes: 30,
        name: 'Linked Doctor',
        userId: doctorUser.id,
      },
    });

    await database.staffPermission.create({
      data: {
        clinicId: clinicA.id,
        clinicUserId: doctorMembership.id,
        permissionKey: 'appointments.view.own',
      },
    });

    await expect(
      database.doctor.create({
        data: {
          clinicId: clinicB.id,
          consultationFeeMinor: 5_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Cross-tenant Doctor',
          userId: doctorUser.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    await expect(
      database.staffPermission.create({
        data: {
          clinicId: clinicB.id,
          clinicUserId: doctorMembership.id,
          permissionKey: 'appointments.view.all',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    const plan = await database.plan.create({
      data: {
        code: `foundation-${suffix}`,
        currency: 'USD',
        doctorLimit: 3,
        name: 'Foundation Plan',
        priceMinor: 2_500,
        receptionistLimit: 1,
        features: {
          create: { featureKey: 'appointments' },
        },
      },
    });
    planIds.push(plan.id);

    const createSubscription = (clinicId: string) =>
      database.clinicSubscription.create({
        data: {
          agreedPriceMinor: 2_500,
          clinicId,
          currency: 'USD',
          endsAt: new Date('2026-10-01T00:00:00.000Z'),
          planId: plan.id,
          startsAt: new Date('2026-09-01T00:00:00.000Z'),
        },
      });
    const [subscriptionA, subscriptionB] = await Promise.all([
      createSubscription(clinicA.id),
      createSubscription(clinicB.id),
    ]);

    await expect(
      database.payment.create({
        data: {
          amountMinor: 2_500,
          idempotencyKey: randomUUID(),
          clinicId: clinicA.id,
          currency: 'USD',
          method: 'UPI',
          paidAt: new Date('2026-09-05T00:00:00.000Z'),
          periodFrom: new Date('2026-09-01T00:00:00.000Z'),
          periodTo: new Date('2026-09-30T00:00:00.000Z'),
          recordedByUserId: platformOwner.id,
          subscriptionId: subscriptionB.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    const payment = await database.payment.create({
      data: {
        amountMinor: 2_500,
        idempotencyKey: randomUUID(),
        clinicId: clinicA.id,
        currency: 'USD',
        method: 'BANK_TRANSFER',
        paidAt: new Date('2026-09-05T00:00:00.000Z'),
        periodFrom: new Date('2026-09-01T00:00:00.000Z'),
        periodTo: new Date('2026-09-30T00:00:00.000Z'),
        recordedByUserId: platformOwner.id,
        reference: 'TEST-REFERENCE',
        subscriptionId: subscriptionA.id,
      },
    });

    await database.plan.update({
      data: { priceMinor: 3_000 },
      where: { id: plan.id },
    });
    await expect(
      database.payment.findUniqueOrThrow({ where: { id: payment.id } }),
    ).resolves.toMatchObject({ amountMinor: 2_500 });

    const tokenHash = createHash('sha256')
      .update(`owner-activation-${suffix}`)
      .digest('hex');
    await database.emailVerificationToken.create({
      data: {
        expiresAt: new Date(Date.now() + 60_000),
        tokenHash,
        userId: platformOwner.id,
      },
    });
    const storedToken = await database.emailVerificationToken.findUniqueOrThrow(
      {
        where: { tokenHash },
      },
    );
    expect(storedToken.tokenHash).toHaveLength(64);
  });
});
