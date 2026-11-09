import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { AppointmentsService } from '../src/appointments/appointments.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { TokenQueueSessionService } from '../src/token-queue/token-queue-session.service.js';
import { TokenQueueService } from '../src/token-queue/token-queue.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for token queue integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('token queue domain', () => {
  let app: INestApplication;
  let secondApp: INestApplication;
  let database: DatabaseService;
  let appointments: AppointmentsService;
  let queue: TokenQueueService;
  let secondQueue: TokenQueueService;
  let sessions: TokenQueueSessionService;
  let clinicId: string;
  let doctorId: string;
  let serviceId: string;
  let ownerId: string;
  let patientIds: string[];
  let queueSessionId: string;
  const suffix = randomUUID();
  const localDate = DateTime.utc().plus({ days: 5 }).toISODate();
  const customDate = DateTime.utc().plus({ days: 6 }).toISODate();
  const closedDate = DateTime.utc().plus({ days: 7 }).toISODate();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    appointments = app.get(AppointmentsService);
    queue = app.get(TokenQueueService);
    sessions = app.get(TokenQueueSessionService);

    const secondModuleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    secondApp = secondModuleRef.createNestApplication();
    configureApplication(secondApp);
    await secondApp.init();
    secondQueue = secondApp.get(TokenQueueService);

    const weekday = DateTime.fromISO(localDate, { zone: 'UTC' }).weekday % 7;
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultBookingHorizonDays: 30,
          defaultLeadTimeMinutes: 0,
          name: 'Token Queue Clinic',
          slug: `token-queue-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `token-owner-${suffix}@example.test`,
          name: 'Token Queue Owner',
          passwordHash: 'not-used-by-this-domain-test',
        },
      });
      await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
      });
      const doctor = await transaction.doctor.create({
        data: {
          bookingMode: 'TOKEN_QUEUE',
          clinicId: clinic.id,
          consultationFeeMinor: 5000,
          currency: 'USD',
          defaultSlotDurationMinutes: 15,
          name: 'Token Queue Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 15,
          name: 'Token Queue Consultation',
        },
      });
      await transaction.doctorService.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          serviceId: service.id,
        },
      });
      await transaction.doctorWeeklySchedule.createMany({
        data: [
          {
            clinicId: clinic.id,
            doctorId: doctor.id,
            endLocalTime: new Date('1970-01-01T13:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
            weekday,
          },
          {
            clinicId: clinic.id,
            doctorId: doctor.id,
            endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T14:00:00.000Z'),
            weekday,
          },
        ],
      });
      await transaction.doctorScheduleBreak.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          endLocalTime: new Date('1970-01-01T10:30:00.000Z'),
          startLocalTime: new Date('1970-01-01T10:00:00.000Z'),
          weekday,
        },
      });
      await transaction.doctorScheduleException.createMany({
        data: [
          {
            clinicId: clinic.id,
            customEndLocalTime: new Date('1970-01-01T12:00:00.000Z'),
            customStartLocalTime: new Date('1970-01-01T08:00:00.000Z'),
            doctorId: doctor.id,
            localDate: new Date(`${customDate}T00:00:00.000Z`),
            type: 'CUSTOM_HOURS',
          },
          {
            clinicId: clinic.id,
            doctorId: doctor.id,
            localDate: new Date(`${closedDate}T00:00:00.000Z`),
            type: 'CLOSED',
          },
        ],
      });
      const patients = [];
      for (const index of Array.from({ length: 15 }, (_, value) => value)) {
        patients.push(
          await transaction.patient.create({
            data: {
              clinicId: clinic.id,
              name: `Token Patient ${(index + 1).toString()}`,
              whatsappE164: `+1666${index.toString().padStart(3, '0')}${suffix.slice(0, 4)}`,
            },
          }),
        );
      }
      return { clinic, doctor, owner, patients, service };
    });
    clinicId = created.clinic.id;
    doctorId = created.doctor.id;
    serviceId = created.service.id;
    ownerId = created.owner.id;
    patientIds = created.patients.map((patient) => patient.id);
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.patient.deleteMany({ where: { clinicId } });
    await database.client.user.delete({ where: { id: ownerId } });
    await database.client.clinic.delete({ where: { id: clinicId } });
    await secondApp.close();
    await app.close();
  });

  it('derives effective ranges without splitting sessions at breaks', async () => {
    const weekly = await sessions.derive(clinicId, doctorId, localDate);
    expect(weekly).toHaveLength(2);
    expect(weekly.map((item) => item.startsAt.toISOString())).toEqual([
      `${localDate}T09:00:00.000Z`,
      `${localDate}T14:00:00.000Z`,
    ]);
    expect(weekly.map((item) => item.endsAt.toISOString())).toEqual([
      `${localDate}T13:00:00.000Z`,
      `${localDate}T17:00:00.000Z`,
    ]);

    const custom = await sessions.derive(clinicId, doctorId, customDate);
    expect(custom).toHaveLength(1);
    expect(custom[0]?.startsAt.toISOString()).toBe(
      `${customDate}T08:00:00.000Z`,
    );
    await expect(
      sessions.derive(clinicId, doctorId, closedDate),
    ).resolves.toEqual([]);

    const materialized = await queue.materializeSessions(
      clinicId,
      doctorId,
      localDate,
    );
    expect(materialized).toHaveLength(2);
    queueSessionId = materialized[0]?.id ?? '';
    expect(queueSessionId).not.toBe('');
    await expect(
      sessions.derive(randomUUID(), doctorId, localDate),
    ).rejects.toMatchObject({
      response: { code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' },
    });
  });

  it('allocates simultaneous bookings with unique gap-free tokens and complete pairs', async () => {
    const allocations = await Promise.all(
      patientIds.slice(0, 14).map((patientId, index) =>
        (index % 2 === 0 ? queue : secondQueue).allocate(clinicId, {
          actor: { actorType: 'USER', actorUserId: ownerId },
          patientId,
          queueSessionId,
          serviceId,
          source: 'ADMIN',
        }),
      ),
    );
    expect(
      allocations
        .map((allocation) => allocation.entry.tokenNumber)
        .toSorted((left, right) => left - right),
    ).toEqual(Array.from({ length: 14 }, (_, index) => index + 1));
    expect(new Set(allocations.map((item) => item.appointmentId)).size).toBe(
      14,
    );

    const [entries, appointments, session] = await Promise.all([
      database.client.tokenQueueEntry.findMany({
        where: { clinicId, queueSessionId },
      }),
      database.client.appointment.findMany({
        where: { clinicId, tokenQueueEntry: { queueSessionId } },
      }),
      database.client.tokenQueueSession.findUniqueOrThrow({
        where: { id: queueSessionId },
      }),
    ]);
    expect(entries).toHaveLength(14);
    expect(appointments).toHaveLength(14);
    expect(
      appointments.every((item) => item.bookingMode === 'TOKEN_QUEUE'),
    ).toBe(true);
    expect(session.nextTokenNumber).toBe(15);
    await expect(
      queue.allocate(clinicId, {
        actor: { actorType: 'USER', actorUserId: ownerId },
        patientId: patientIds[14] ?? '',
        queueSessionId,
        serviceId,
        source: 'ADMIN',
      }),
    ).rejects.toMatchObject({
      response: { code: 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE' },
    });
    await expect(
      queue.allocate(randomUUID(), {
        actor: { actorType: 'USER', actorUserId: ownerId },
        patientId: patientIds[0] ?? '',
        queueSessionId,
        serviceId,
        source: 'ADMIN',
      }),
    ).rejects.toMatchObject({
      response: { code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' },
    });
  });

  it('advances once across two instances and never skips the next token', async () => {
    const callResults = await Promise.all([
      queue.callFirst(clinicId, queueSessionId, ownerId),
      secondQueue.callFirst(clinicId, queueSessionId, ownerId),
    ]);
    expect(callResults[0]?.id).toBe(callResults[1]?.id);
    const first = callResults[0];
    expect(first?.tokenNumber).toBe(1);
    expect(
      await database.client.tokenQueueEntry.count({
        where: { clinicId, queueSessionId, status: 'CURRENT' },
      }),
    ).toBe(1);
    const expectedCurrentId = first?.id ?? '';
    const results = await Promise.allSettled([
      queue.completeAndNext(
        clinicId,
        queueSessionId,
        expectedCurrentId,
        ownerId,
      ),
      secondQueue.completeAndNext(
        clinicId,
        queueSessionId,
        expectedCurrentId,
        ownerId,
      ),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);

    const afterRace = await database.client.tokenQueueEntry.findMany({
      orderBy: { tokenNumber: 'asc' },
      where: { clinicId, queueSessionId },
    });
    expect(afterRace[0]?.status).toBe('COMPLETED');
    expect(afterRace[1]?.status).toBe('CURRENT');
    expect(afterRace[2]?.status).toBe('WAITING');
    expect(
      afterRace.filter((entry) => entry.status === 'CURRENT'),
    ).toHaveLength(1);

    const noShow = await queue.noShowAndNext(
      clinicId,
      queueSessionId,
      afterRace[1]?.id ?? '',
      ownerId,
    );
    expect(noShow.finished.status).toBe('NO_SHOW');
    expect(noShow.current?.tokenNumber).toBe(3);

    const waitingToCancel = afterRace.at(-1);
    if (waitingToCancel === undefined) {
      throw new Error('Expected a waiting token for cancellation race.');
    }
    const cancellationRace = await Promise.allSettled([
      queue.completeAndNext(
        clinicId,
        queueSessionId,
        noShow.current?.id ?? '',
        ownerId,
      ),
      appointments.cancel(clinicId, waitingToCancel.appointmentId, ownerId, {
        reason: 'Patient cancelled while queue advanced',
      }),
    ]);
    expect(
      cancellationRace.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(2);
    expect(
      await database.client.tokenQueueEntry.findUniqueOrThrow({
        where: { id: waitingToCancel.id },
      }),
    ).toMatchObject({ status: 'CANCELLED' });
    expect(
      await database.client.tokenQueueEntry.count({
        where: { clinicId, queueSessionId, status: 'CURRENT' },
      }),
    ).toBe(1);

    const currentAfterCancellationRace =
      await database.client.tokenQueueEntry.findFirstOrThrow({
        where: { clinicId, queueSessionId, status: 'CURRENT' },
      });
    const statuses = await database.client.appointment.findMany({
      orderBy: { startAt: 'asc' },
      select: { status: true },
      where: {
        id: {
          in: [
            afterRace[0]?.appointmentId ?? '',
            afterRace[1]?.appointmentId ?? '',
          ],
        },
      },
    });
    expect(statuses.map((item) => item.status).toSorted()).toEqual([
      'COMPLETED',
      'NO_SHOW',
    ]);
    await expect(
      queue.closeSession(clinicId, queueSessionId, ownerId),
    ).rejects.toMatchObject({
      response: { code: 'TOKEN_QUEUE_HAS_ACTIVE_ENTRIES' },
    });
    let current: typeof noShow.current = {
      ...currentAfterCancellationRace,
      calledAt: currentAfterCancellationRace.calledAt,
      completedAt: currentAfterCancellationRace.completedAt,
    };
    while (current !== null) {
      const advanced = await queue.completeAndNext(
        clinicId,
        queueSessionId,
        current.id,
        ownerId,
      );
      current = advanced.current;
    }
    const closed = await queue.closeSession(clinicId, queueSessionId, ownerId);
    expect(closed.status).toBe('CLOSED');
    expect(closed.closedAt).not.toBeNull();
  });
});
