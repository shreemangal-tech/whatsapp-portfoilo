import { createHash } from 'node:crypto';

import { createDatabaseClient } from '@clinic/database';

import { PasswordHasher } from '../../../api/src/auth/password-hasher.service.js';

async function main(): Promise<void> {
  const fixtureSlug = 'redesign-baseline-clinic';
  const ownerEmail = 'redesign-owner@example.test';
  const doctorLoginId = 'redesign-doctor';
  const platformEmail = 'redesign-platform@example.test';
  const fixturePassword = process.env.BASELINE_FIXTURE_PASSWORD;
  const databaseUrl = process.env.DATABASE_URL;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('The redesign baseline fixture cannot run in production.');
  }
  if (databaseUrl === undefined) {
    throw new Error('DATABASE_URL is required.');
  }
  if (fixturePassword === undefined || fixturePassword.length < 16) {
    throw new Error(
      'BASELINE_FIXTURE_PASSWORD must contain at least 16 characters.',
    );
  }

  const parsedDatabaseUrl = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsedDatabaseUrl.hostname)) {
    throw new Error(
      'The redesign baseline fixture is restricted to a local database.',
    );
  }

  const database = createDatabaseClient({ connectionString: databaseUrl });
  if (process.argv.includes('--cleanup')) {
    const fixtureClinic = await database.clinic.findUnique({
      where: { slug: fixtureSlug },
    });
    if (fixtureClinic !== null) {
      await database.$transaction(async (transaction) => {
        await transaction.auditLog.deleteMany({
          where: { clinicId: fixtureClinic.id },
        });
        await transaction.appointment.deleteMany({
          where: { clinicId: fixtureClinic.id },
        });
        await transaction.clinic.delete({ where: { id: fixtureClinic.id } });
        await transaction.user.deleteMany({
          where: {
            OR: [
              { email: ownerEmail },
              { email: platformEmail },
              { loginId: doctorLoginId },
            ],
          },
        });
      });
    }
    process.stdout.write(JSON.stringify({ cleaned: fixtureClinic !== null }));
    await database.$disconnect();
    return;
  }
  const passwordHash = await new PasswordHasher().hash(fixturePassword);
  const existingClinic = await database.clinic.findUnique({
    where: { slug: fixtureSlug },
  });

  if (existingClinic !== null) {
    await database.user.updateMany({
      data: { passwordHash },
      where: {
        OR: [
          { email: ownerEmail },
          { email: platformEmail },
          { loginId: doctorLoginId },
        ],
      },
    });
    process.stdout.write(
      JSON.stringify({
        clinicId: existingClinic.id,
        doctorLoginId,
        ownerEmail,
        platformEmail,
        reused: true,
      }),
    );
    await database.$disconnect();
    process.exit(0);
  }

  const now = new Date();
  const today = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const appointmentStart = new Date(today.getTime() + 10 * 60 * 60 * 1_000);
  const appointmentEnd = new Date(appointmentStart.getTime() + 30 * 60 * 1_000);

  const created = await database.$transaction(async (transaction) => {
    const clinic = await transaction.clinic.create({
      data: {
        addressLine1: '14 Sample Care Road',
        city: 'Pune',
        country: 'India',
        currency: 'INR',
        defaultLeadTimeMinutes: 0,
        email: 'hello@redesign-baseline.example.test',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Redesign Baseline Clinic',
        phone: '+919000000000',
        postalCode: '411001',
        slug: fixtureSlug,
        state: 'Maharashtra',
        timezone: 'Asia/Kolkata',
      },
    });
    const owner = await transaction.user.create({
      data: {
        email: ownerEmail,
        emailVerifiedAt: now,
        name: 'Aarav Baseline',
        passwordHash,
      },
    });
    const doctorUser = await transaction.user.create({
      data: {
        loginId: doctorLoginId,
        name: 'Dr. Meera Baseline',
        passwordHash,
      },
    });
    await transaction.user.create({
      data: {
        email: platformEmail,
        emailVerifiedAt: now,
        name: 'Platform Baseline',
        passwordHash,
        platformRole: 'PLATFORM_OWNER',
      },
    });
    await transaction.clinicUser.create({
      data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
    });
    const doctorMembership = await transaction.clinicUser.create({
      data: { clinicId: clinic.id, role: 'DOCTOR', userId: doctorUser.id },
    });
    const service = await transaction.service.create({
      data: {
        clinicId: clinic.id,
        currency: 'INR',
        description:
          'Synthetic consultation used only for UI baseline evidence.',
        durationMinutes: 30,
        feeMinor: 75000,
        name: 'General consultation',
      },
    });
    const doctor = await transaction.doctor.create({
      data: {
        clinicId: clinic.id,
        consultationFeeMinor: 75000,
        currency: 'INR',
        defaultSlotDurationMinutes: 30,
        name: 'Dr. Meera Baseline',
        scheduleMode: 'CUSTOM',
        specializationCustom: 'General medicine',
        userId: doctorMembership.userId,
      },
    });
    await transaction.doctorService.create({
      data: { clinicId: clinic.id, doctorId: doctor.id, serviceId: service.id },
    });
    await transaction.doctorWeeklySchedule.createMany({
      data: Array.from({ length: 6 }, (_, weekday) => ({
        clinicId: clinic.id,
        doctorId: doctor.id,
        endLocalTime: new Date('1970-01-01T13:00:00.000Z'),
        startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
        weekday: weekday + 1,
      })),
    });
    await transaction.clinicOpeningHour.createMany({
      data: Array.from({ length: 6 }, (_, weekday) => ({
        clinicId: clinic.id,
        endLocalTime: new Date('1970-01-01T18:00:00.000Z'),
        startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
        weekday: weekday + 1,
      })),
    });
    const patients = await Promise.all([
      transaction.patient.create({
        data: {
          clinicId: clinic.id,
          email: 'anaya@example.test',
          name: 'Anaya Example',
          whatsappE164: '+919000000101',
        },
      }),
      transaction.patient.create({
        data: {
          clinicId: clinic.id,
          name: 'Kabir Example With A Deliberately Long Display Name',
          whatsappE164: '+919000000102',
        },
      }),
    ]);
    const appointment = await transaction.appointment.create({
      data: {
        bookingReference: `BASE-${createHash('sha256').update(clinic.id).digest('hex').slice(0, 8).toUpperCase()}`,
        clinicId: clinic.id,
        createdByUserId: owner.id,
        currency: 'INR',
        doctorId: doctor.id,
        endAt: appointmentEnd,
        feeMinor: 75000,
        patientId: patients[0].id,
        serviceId: service.id,
        source: 'ADMIN',
        startAt: appointmentStart,
        status: 'CONFIRMED',
        timezone: 'Asia/Kolkata',
      },
    });
    await transaction.appointmentEvent.create({
      data: {
        actorType: 'USER',
        actorUserId: owner.id,
        appointmentId: appointment.id,
        clinicId: clinic.id,
        eventType: 'CREATED',
        metadataJson: { fixture: 'redesign-baseline' },
      },
    });
    const conversation = await transaction.conversation.create({
      data: {
        assignedUserId: owner.id,
        clinicId: clinic.id,
        handoffRequestedAt: new Date(now.getTime() - 5 * 60 * 1_000),
        lastInboundAt: new Date(now.getTime() - 4 * 60 * 1_000),
        lastMessageAt: new Date(now.getTime() - 4 * 60 * 1_000),
        mode: 'HUMAN',
        patientId: patients[0].id,
        takenOverAt: new Date(now.getTime() - 5 * 60 * 1_000),
        takenOverByUserId: owner.id,
        unreadCount: 2,
        whatsappPhoneNumberId: 'synthetic-baseline-number',
      },
    });
    await transaction.message.createMany({
      data: [
        {
          clinicId: clinic.id,
          conversationId: conversation.id,
          direction: 'INBOUND',
          messageType: 'TEXT',
          senderType: 'PATIENT',
          status: 'RECEIVED',
          textBody: 'Hello, I need help with my appointment.',
        },
        {
          clinicId: clinic.id,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          messageType: 'TEXT',
          senderType: 'USER',
          sentByUserId: owner.id,
          status: 'DELIVERED',
          textBody: 'Of course. I can help with that.',
        },
      ],
    });
    return { clinic, doctorLoginId, ownerEmail, platformEmail };
  });

  process.stdout.write(
    JSON.stringify({ ...created, clinicId: created.clinic.id, reused: false }),
  );
  await database.$disconnect();
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : 'Baseline fixture creation failed.',
  );
  process.exitCode = 1;
});
