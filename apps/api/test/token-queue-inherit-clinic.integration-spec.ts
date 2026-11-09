import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { DatabaseService } from '../src/database/database.service.js';
import { TokenQueueSessionService } from '../src/token-queue/token-queue-session.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for token queue clinic-hours integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('token queue clinic-hour inheritance', () => {
  let database: DatabaseService;
  let sessions: TokenQueueSessionService;
  let clinicId: string;
  let doctorId: string;
  const localDate = DateTime.utc().plus({ days: 9 }).toISODate();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    database = moduleRef.get(DatabaseService);
    sessions = moduleRef.get(TokenQueueSessionService);

    const suffix = randomUUID();
    const weekday = DateTime.fromISO(localDate, { zone: 'UTC' }).weekday % 7;
    const records = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultLeadTimeMinutes: 0,
          name: 'Inherited Queue Hours Clinic',
          slug: `inherited-queue-hours-${suffix}`,
          timezone: 'UTC',
        },
      });
      await transaction.clinicOpeningHour.createMany({
        data: [
          {
            clinicId: clinic.id,
            endLocalTime: new Date('1970-01-01T12:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T08:30:00.000Z'),
            weekday,
          },
          {
            clinicId: clinic.id,
            endLocalTime: new Date('1970-01-01T16:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T13:00:00.000Z'),
            weekday,
          },
        ],
      });
      const doctor = await transaction.doctor.create({
        data: {
          bookingMode: 'TOKEN_QUEUE',
          clinicId: clinic.id,
          consultationFeeMinor: 2500,
          currency: 'USD',
          defaultSlotDurationMinutes: 15,
          name: 'Dr. Inherited Queue',
          scheduleMode: 'INHERIT_CLINIC',
        },
      });
      await transaction.doctorWeeklySchedule.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          endLocalTime: new Date('1970-01-01T21:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T20:00:00.000Z'),
          weekday,
        },
      });
      return { clinic, doctor };
    });

    clinicId = records.clinic.id;
    doctorId = records.doctor.id;
  });

  afterAll(async () => {
    await database.client.clinic.delete({ where: { id: clinicId } });
    await database.client.$disconnect();
  });

  it('uses clinic opening ranges for INHERIT_CLINIC token doctors', async () => {
    const inherited = await sessions.derive(clinicId, doctorId, localDate);

    expect(inherited.map(({ startsAt }) => startsAt.toISOString())).toEqual([
      `${localDate}T08:30:00.000Z`,
      `${localDate}T13:00:00.000Z`,
    ]);
    expect(inherited.map(({ endsAt }) => endsAt.toISOString())).toEqual([
      `${localDate}T12:00:00.000Z`,
      `${localDate}T16:00:00.000Z`,
    ]);
  });

  it('continues using doctor ranges after switching to CUSTOM', async () => {
    await database.client.doctor.update({
      data: { scheduleMode: 'CUSTOM' },
      where: { id: doctorId },
    });
    try {
      const custom = await sessions.derive(clinicId, doctorId, localDate);
      expect(custom).toHaveLength(1);
      expect(custom[0]?.startsAt.toISOString()).toBe(
        `${localDate}T20:00:00.000Z`,
      );
      expect(custom[0]?.endsAt.toISOString()).toBe(
        `${localDate}T21:00:00.000Z`,
      );
    } finally {
      await database.client.doctor.update({
        data: { scheduleMode: 'INHERIT_CLINIC' },
        where: { id: doctorId },
      });
    }
  });
});
