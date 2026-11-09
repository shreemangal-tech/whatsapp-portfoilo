import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppointmentSource, createDatabaseClient } from '../src/index.js';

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

async function createClinic(suffix: string) {
  const clinic = await database.clinic.create({
    data: {
      currency: 'USD',
      name: `Integration clinic ${suffix}`,
      slug: `integration-${suffix}-${randomUUID()}`,
      timezone: 'America/Los_Angeles',
    },
  });
  clinicIds.push(clinic.id);
  return clinic;
}

describe('PostgreSQL foundation', () => {
  beforeAll(async () => {
    await database.$queryRaw`SELECT 1`;
  });

  afterAll(async () => {
    await database.appointment.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await database.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    await database.$disconnect();
  });

  it('enforces patient uniqueness within a clinic while allowing the same contact across clinics', async () => {
    const clinicA = await createClinic('a');
    const clinicB = await createClinic('b');
    const whatsappE164 = '+15555550101';

    await database.patient.create({
      data: { clinicId: clinicA.id, whatsappE164 },
    });
    await database.patient.create({
      data: { clinicId: clinicB.id, whatsappE164 },
    });

    await expect(
      database.patient.create({ data: { clinicId: clinicA.id, whatsappE164 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('round-trips appointment instants as UTC and retains relational integrity', async () => {
    const clinic = await createClinic('timestamps');
    const [doctor, patient] = await Promise.all([
      database.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 12_500,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Integration Doctor',
        },
      }),
      database.patient.create({
        data: { clinicId: clinic.id, whatsappE164: '+15555550102' },
      }),
    ]);
    const startAt = new Date('2026-11-01T09:30:00.000Z');
    const endAt = new Date('2026-11-01T10:00:00.000Z');

    const appointment = await database.appointment.create({
      data: {
        bookingReference: `INT-${randomUUID()}`,
        currency: 'USD',
        feeMinor: 5000,
        clinicId: clinic.id,
        doctorId: doctor.id,
        endAt,
        patientId: patient.id,
        source: AppointmentSource.ADMIN,
        startAt,
        timezone: clinic.timezone,
      },
    });

    expect(appointment.startAt.toISOString()).toBe(startAt.toISOString());
    expect(appointment.endAt.toISOString()).toBe(endAt.toISOString());
    await expect(
      database.doctor.delete({ where: { id: doctor.id } }),
    ).rejects.toThrow();
    await expect(
      database.doctor.findUnique({ where: { id: doctor.id } }),
    ).resolves.not.toBeNull();
  });

  it('rejects cross-clinic operational relationships at the database boundary', async () => {
    const clinicA = await createClinic('tenant-a');
    const clinicB = await createClinic('tenant-b');
    const [doctorA, patientA, serviceB] = await Promise.all([
      database.doctor.create({
        data: {
          clinicId: clinicA.id,
          consultationFeeMinor: 5_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Tenant A Doctor',
        },
      }),
      database.patient.create({
        data: { clinicId: clinicA.id, whatsappE164: '+15555550103' },
      }),
      database.service.create({
        data: {
          clinicId: clinicB.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Tenant B Service',
        },
      }),
    ]);

    await expect(
      database.doctorService.create({
        data: {
          clinicId: clinicA.id,
          doctorId: doctorA.id,
          serviceId: serviceB.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    await expect(
      database.appointment.create({
        data: {
          bookingReference: `CROSS-${randomUUID()}`,
          clinicId: clinicB.id,
          currency: 'USD',
          doctorId: doctorA.id,
          endAt: new Date('2026-11-01T10:00:00.000Z'),
          feeMinor: 5_000,
          patientId: patientA.id,
          source: AppointmentSource.ADMIN,
          startAt: new Date('2026-11-01T09:30:00.000Z'),
          timezone: clinicB.timezone,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('backfills historical outbound acknowledgement and rejection semantics', async () => {
    const clinic = await createClinic('outbound-backfill');
    const patient = await database.patient.create({
      data: { clinicId: clinic.id, whatsappE164: '+15555550104' },
    });
    const conversation = await database.conversation.create({
      data: {
        clinicId: clinic.id,
        patientId: patient.id,
        whatsappPhoneNumberId: 'migration-phone-id',
      },
    });
    const cases = await Promise.all([
      database.message.create({
        data: {
          clinicId: clinic.id,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          messageType: 'TEXT',
          providerMessageId: `wamid.failed-${randomUUID()}`,
          senderType: 'BOT',
          status: 'FAILED',
        },
      }),
      database.message.create({
        data: {
          clinicId: clinic.id,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          messageType: 'TEXT',
          senderType: 'BOT',
          status: 'FAILED',
        },
      }),
      ...(['SENT', 'DELIVERED', 'READ'] as const).map((status) =>
        database.message.create({
          data: {
            clinicId: clinic.id,
            conversationId: conversation.id,
            direction: 'OUTBOUND',
            messageType: 'TEXT',
            providerMessageId: `wamid.${status.toLowerCase()}-${randomUUID()}`,
            senderType: 'BOT',
            status,
          },
        }),
      ),
    ]);

    await database.$executeRaw`
      UPDATE "messages"
      SET "outbound_send_state" = 'ACKNOWLEDGED'
      WHERE "direction" = 'OUTBOUND'
        AND "provider_message_id" IS NOT NULL
        AND "clinic_id" = ${clinic.id}::uuid
    `;
    await database.$executeRaw`
      UPDATE "messages"
      SET "outbound_send_state" = 'REJECTED'
      WHERE "direction" = 'OUTBOUND'
        AND "status" = 'FAILED'
        AND "provider_message_id" IS NULL
        AND "clinic_id" = ${clinic.id}::uuid
    `;

    const stored = await database.message.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, outboundSendState: true },
      where: { id: { in: cases.map(({ id }) => id) } },
    });
    const states = new Map(
      stored.map(({ id, outboundSendState }) => [id, outboundSendState]),
    );
    expect(states.get(cases[0].id)).toBe('ACKNOWLEDGED');
    expect(states.get(cases[1].id)).toBe('REJECTED');
    for (const message of cases.slice(2)) {
      expect(states.get(message.id)).toBe('ACKNOWLEDGED');
    }
  });
});
