import { z } from 'zod';

export const conversationStates = [
  'IDLE',
  'ROOT_MENU',
  'BOOK_SERVICE',
  'BOOK_DOCTOR',
  'BOOK_DATE',
  'BOOK_SESSION',
  'BOOK_SLOT',
  'BOOK_CONFIRM',
  'MY_APPOINTMENTS',
  'APPOINTMENT_ACTION',
  'RESCHEDULE_DATE',
  'RESCHEDULE_SLOT',
  'RESCHEDULE_CONFIRM',
  'CANCEL_CONFIRM',
  'SHOW_TIMINGS',
  'SHOW_FEES',
  'SHOW_SERVICES',
  'SHOW_ADDRESS',
  'HANDOFF',
] as const;

export const conversationStateSchema = z.enum(conversationStates);
export type ConversationState = z.infer<typeof conversationStateSchema>;

const nullableUuid = z.uuid().nullable();
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export const conversationContextSchema = z.object({
  bookingDraft: z.object({
    date: z.string().regex(isoDate).nullable(),
    doctorId: nullableUuid,
    quotedCurrency: z.string().trim().min(3).max(3).nullable().default(null),
    quotedDurationMinutes: z.number().int().positive().nullable().default(null),
    quotedFeeMinor: z.number().int().nonnegative().nullable().default(null),
    queueSessionId: nullableUuid.default(null),
    serviceId: nullableUuid,
    slotStart: z.iso.datetime({ offset: true }).nullable(),
  }),
  lastMenuAt: z.iso.datetime({ offset: true }).nullable(),
  selectedAppointmentId: nullableUuid,
  stateUpdatedAt: z.iso.datetime({ offset: true }),
  version: z.literal(1),
});

export type ConversationContext = z.infer<typeof conversationContextSchema>;

export function createConversationContext(now: Date): ConversationContext {
  return {
    bookingDraft: {
      date: null,
      doctorId: null,
      quotedCurrency: null,
      quotedDurationMinutes: null,
      quotedFeeMinor: null,
      queueSessionId: null,
      serviceId: null,
      slotStart: null,
    },
    lastMenuAt: null,
    selectedAppointmentId: null,
    stateUpdatedAt: now.toISOString(),
    version: 1,
  };
}

export function parseConversationContext(
  value: unknown,
  now: Date,
): ConversationContext {
  const parsed = conversationContextSchema.safeParse(value);
  return parsed.success ? parsed.data : createConversationContext(now);
}
