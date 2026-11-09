import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { ConversationAutomationService } from '../src/automation/conversation-automation.service.js';
import { createConversationContext } from '../src/automation/conversation-state.js';
import { InteractionPayloadCodec } from '../src/automation/interaction-payload.codec.js';
import { DatabaseService } from '../src/database/database.service.js';
import { outboundMessageContentSchema } from '../src/whatsapp/outbound/outbound-message.types.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for booking flow token routing integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 29).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

describe('WhatsApp booking mode routing', () => {
  let automation: ConversationAutomationService;
  let codec: InteractionPayloadCodec;
  let database: DatabaseService;
  let clinicId: string;
  let conversationId: string;
  let timeDoctorId: string;
  let tokenDoctorId: string;
  let timeServiceId: string;
  let tokenServiceId: string;
  let mixedServiceId: string;
  const now = new Date();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    automation = moduleRef.get(ConversationAutomationService);
    codec = moduleRef.get(InteractionPayloadCodec);
    database = moduleRef.get(DatabaseService);

    const suffix = randomUUID();
    const records = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultBookingHorizonDays: 30,
          defaultLeadTimeMinutes: 0,
          name: 'Booking Mode Routing Clinic',
          slug: `booking-mode-routing-${suffix}`,
          timezone: 'UTC',
        },
      });
      const timeService = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          feeMinor: 5000,
          name: 'Time Slot Only Service',
        },
      });
      const tokenService = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 20,
          feeMinor: 4000,
          name: 'Token Only Service',
        },
      });
      const mixedService = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          feeMinor: 4500,
          name: 'Mixed Booking Service',
        },
      });
      const timeDoctor = await transaction.doctor.create({
        data: {
          bookingMode: 'TIME_SLOT',
          clinicId: clinic.id,
          consultationFeeMinor: 5000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          leadTimeMinutes: 0,
          name: 'Dr. Time Slot',
          scheduleMode: 'CUSTOM',
        },
      });
      const tokenDoctor = await transaction.doctor.create({
        data: {
          bookingMode: 'TOKEN_QUEUE',
          clinicId: clinic.id,
          consultationFeeMinor: 4000,
          currency: 'USD',
          defaultSlotDurationMinutes: 20,
          leadTimeMinutes: 0,
          name: 'Dr. Token Queue',
          scheduleMode: 'CUSTOM',
        },
      });
      await transaction.doctorService.createMany({
        data: [
          {
            clinicId: clinic.id,
            doctorId: timeDoctor.id,
            serviceId: timeService.id,
          },
          {
            clinicId: clinic.id,
            doctorId: tokenDoctor.id,
            serviceId: tokenService.id,
          },
          {
            clinicId: clinic.id,
            doctorId: timeDoctor.id,
            serviceId: mixedService.id,
          },
          {
            clinicId: clinic.id,
            doctorId: tokenDoctor.id,
            serviceId: mixedService.id,
          },
        ],
      });
      await transaction.doctorWeeklySchedule.createMany({
        data: [timeDoctor.id, tokenDoctor.id].flatMap((doctorId) =>
          Array.from({ length: 7 }, (_, weekday) => ({
            clinicId: clinic.id,
            doctorId,
            endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
            weekday,
          })),
        ),
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          whatsappE164: '+14155550991',
        },
      });
      const conversation = await transaction.conversation.create({
        data: {
          botContextJson: createConversationContext(now),
          botState: 'ROOT_MENU',
          clinicId: clinic.id,
          lastInboundAt: now,
          patientId: patient.id,
          whatsappPhoneNumberId: `routing-${suffix}`,
        },
      });
      return {
        clinic,
        conversation,
        mixedService,
        timeDoctor,
        timeService,
        tokenDoctor,
        tokenService,
      };
    });

    clinicId = records.clinic.id;
    conversationId = records.conversation.id;
    mixedServiceId = records.mixedService.id;
    timeDoctorId = records.timeDoctor.id;
    timeServiceId = records.timeService.id;
    tokenDoctorId = records.tokenDoctor.id;
    tokenServiceId = records.tokenService.id;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.clinic.delete({ where: { id: clinicId } });
    await database.client.$disconnect();
  });

  it('preserves the doctor choice step for a single time-slot doctor', async () => {
    await resetConversation();
    const servicePrompt = await startBooking();
    const doctorPrompt = await chooseService(servicePrompt, timeServiceId);

    expect((await state()).botState).toBe('BOOK_DOCTOR');
    expect(rowByEntity(doctorPrompt, timeDoctorId)).toBeDefined();
  });

  it('skips only the redundant doctor step for a single token-queue doctor', async () => {
    await resetConversation();
    const servicePrompt = await startBooking();
    const datePrompt = await chooseService(servicePrompt, tokenServiceId);

    expect((await state()).botState).toBe('BOOK_DATE');
    expect(actionRows(datePrompt, 'book:date').length).toBeGreaterThan(0);
  });

  it('requires a concrete doctor when a service mixes booking modes', async () => {
    await resetConversation();
    const servicePrompt = await startBooking();
    const doctorPrompt = await chooseService(servicePrompt, mixedServiceId);

    expect((await state()).botState).toBe('BOOK_DOCTOR');
    expect(rowByEntity(doctorPrompt, timeDoctorId)).toBeDefined();
    expect(rowByEntity(doctorPrompt, tokenDoctorId)).toBeDefined();
    expect(
      actionRows(doctorPrompt, 'book:doctor').some(
        ({ payload }) => payload.value === 'any',
      ),
    ).toBe(false);
  });

  it('revalidates a stale any-doctor reply after booking mode changes', async () => {
    await database.client.doctor.update({
      data: { bookingMode: 'TIME_SLOT' },
      where: { id: tokenDoctorId },
    });
    try {
      await resetConversation();
      const servicePrompt = await startBooking();
      const doctorPrompt = await chooseService(servicePrompt, mixedServiceId);
      const anyDoctor = actionRows(doctorPrompt, 'book:doctor').find(
        ({ payload }) => payload.value === 'any',
      );
      if (anyDoctor === undefined) {
        throw new Error('Expected any-doctor option before the mode change.');
      }

      await database.client.doctor.update({
        data: { bookingMode: 'TOKEN_QUEUE' },
        where: { id: tokenDoctorId },
      });
      const recovered = await advance({
        id: anyDoctor.row.id,
        title: anyDoctor.row.title,
        type: 'LIST_REPLY',
      });

      expect((await state()).botState).toBe('BOOK_DOCTOR');
      expect(interactive(recovered).body).toContain('specific doctor');
      expect(
        actionRows(recovered, 'book:doctor').some(
          ({ payload }) => payload.value === 'any',
        ),
      ).toBe(false);
    } finally {
      await database.client.doctor.update({
        data: { bookingMode: 'TOKEN_QUEUE' },
        where: { id: tokenDoctorId },
      });
      await resetConversation();
    }
  });

  async function startBooking() {
    return advance({ text: 'Book Appointment', type: 'TEXT' });
  }

  async function chooseService(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    selectedServiceId: string,
  ) {
    const row = rowByEntity(content, selectedServiceId);
    return advance({ id: row.id, title: row.title, type: 'LIST_REPLY' });
  }

  async function advance(
    content:
      | { id: string; title: string; type: 'BUTTON_REPLY' | 'LIST_REPLY' }
      | { text: string; type: 'TEXT' },
  ) {
    const result = await database.client.$transaction(async (transaction) => {
      const conversation = await transaction.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      return automation.processInbound(transaction, conversation, content, now);
    });
    if (result.response === undefined) {
      throw new Error('Expected a bot response.');
    }
    return outboundMessageContentSchema.parse(result.response);
  }

  function actionRows(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    action: string,
  ) {
    return listRows(content).flatMap((row) => {
      const payload = codec.decode(row.id, { clinicId, conversationId, now });
      return payload?.action === action ? [{ payload, row }] : [];
    });
  }

  function rowByEntity(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    entityId: string,
  ) {
    const row = listRows(content).find(
      (candidate) =>
        codec.decode(candidate.id, { clinicId, conversationId, now })
          ?.entityId === entityId,
    );
    if (row === undefined) throw new Error(`Expected row for ${entityId}.`);
    return row;
  }

  async function resetConversation(): Promise<void> {
    await database.client.conversation.update({
      data: {
        botContextJson: createConversationContext(now),
        botState: 'ROOT_MENU',
        mode: 'BOT',
      },
      where: { id: conversationId },
    });
  }

  function state() {
    return database.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
  }
});

function interactive(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  if (content.type !== 'INTERACTIVE') {
    throw new Error('Expected interactive content.');
  }
  return content;
}

function listRows(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  const parsed = interactive(content);
  if (parsed.action.type !== 'LIST') throw new Error('Expected a list.');
  return parsed.action.sections.flatMap((section) => section.rows);
}
