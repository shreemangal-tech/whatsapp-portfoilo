import { z } from 'zod';

export const CORPUS_VERSION = '1.0.0';

export const scenarioCategorySchema = z.enum([
  'NORMAL_JOURNEYS',
  'CORRECTIONS_AND_INTERRUPTIONS',
  'AMBIGUOUS_OR_NEGATIVE_CONSENT',
  'DATES_AND_AVAILABILITY',
  'EXISTING_APPOINTMENTS',
  'DELIVERY_AND_OPERATIONAL_FAILURES',
  'SECURITY',
  'LANGUAGE_AND_INTERACTION',
]);
export type ScenarioCategory = z.infer<typeof scenarioCategorySchema>;

export const bookingModeSchema = z.enum([
  'INSTANT',
  'OWNER_APPROVAL',
  'REQUEST_ONLY',
]);

export const appointmentStatusSchema = z.enum([
  'NONE',
  'PENDING',
  'CONFIRMED',
  'REJECTED',
  'CANCELLED',
  'PRESERVED_ORIGINAL',
]);

export const terminalStateSchema = z.enum([
  'COMPLETED',
  'COMMITTED',
  'DEFERRED_RECOVERABLE',
  'OWNER_HANDOFF_HUMAN',
  'BLOCKED_POLICY',
  'DELIVERY_FAILED_RECOVERABLE',
]);

export const turnInputSchema = z.strictObject({
  actor: z.enum(['CUSTOMER', 'OWNER', 'SYSTEM_FAULT']),
  messages: z
    .array(
      z.strictObject({
        text: z.string(),
        messageType: z.enum(['TEXT', 'IMAGE', 'AUDIO']).default('TEXT'),
        offsetMs: z.number().int().min(0).default(0),
        deliveryCopies: z.union([z.literal(1), z.literal(2)]).default(1),
        workerCopies: z.union([z.literal(1), z.literal(2)]).default(1),
      }),
    )
    .optional(),
  ownerAction: z
    .enum(['APPROVE', 'REJECT', 'CANCEL', 'RESCHEDULE', 'TAKEOVER', 'RESUME'])
    .optional(),
  fault: z
    .enum([
      'PROVIDER_TIMEOUT_ANALYSIS',
      'PROVIDER_429_RATE_LIMIT',
      'PROVIDER_402_TERMINAL',
      'AUTH_REJECTS_PROPOSAL',
      'COMPOSITION_FAILS_AFTER_MUTATION',
      'VERIFICATION_REJECTS_REPLY',
      'OUTBOUND_DELIVERY_FAILED',
      'OUTBOUND_UNCERTAIN_ACK',
      'WORKER_CRASH_BEFORE_COMMIT',
      'WORKER_CRASH_AFTER_BOOKING_COMMIT',
      'DB_SLOT_CONTENTION_BEFORE_CONFIRM',
      'NEW_INPUT_DURING_GENERATION',
    ])
    .optional(),
  deliveryStatusAfterSend: z
    .enum(['SENT', 'DELIVERED', 'READ', 'FAILED'])
    .optional(),
});

export const scenarioOracleSchema = z.strictObject({
  id: z.string().regex(/^[A-Z]+-\d{2}$/),
  version: z.literal(CORPUS_VERSION),
  category: scenarioCategorySchema,
  title: z.string().min(3),
  engine: z.enum(['V2', 'V1', 'SHARED']),
  initialState: z.strictObject({
    bookingMode: bookingModeSchema,
    timezone: z.string().min(1),
    meetingTypeCount: z.number().int().min(0).max(5).default(1),
    bufferBeforeMinutes: z.number().int().min(0).default(0),
    bufferAfterMinutes: z.number().int().min(0).default(0),
    minimumNoticeMinutes: z.number().int().min(0).default(0),
    maximumAdvanceDays: z.number().int().min(1).default(60),
    closedDaysOffsetFromToday: z.array(z.number().int()).default([]),
    customerName: z.string().nullable().default('Asha Verma'),
    customerLanguage: z.enum(['en', 'hi', 'hinglish']).default('en'),
    existingAppointments: z
      .array(
        z.strictObject({
          label: z.string(),
          daysAhead: z.number().int(),
          hourUtc: z.number().int().min(0).max(23),
          minuteUtc: z.number().int().min(0).max(59).default(0),
          status: z.enum(['PENDING', 'CONFIRMED']),
          belongsToOtherCustomer: z.boolean().default(false),
          belongsToOtherTenant: z.boolean().default(false),
        }),
      )
      .default([]),
    priorOfferedSlot: z.boolean().default(false),
    availabilityChangedSinceOffer: z.boolean().default(false),
    conversationMode: z.enum(['BOT', 'HUMAN']).default('BOT'),
    publishedFaqCount: z.number().int().min(0).default(1),
  }),
  turns: z.array(turnInputSchema).min(1),
  expectedGrouping: z.string().min(3),
  expectedAuthorizedAction: z.string().min(3),
  expectedDatabaseChanges: z.strictObject({
    appointmentCountDelta: z.number().int(),
    maxConfirmedAtSameTime: z.number().int().min(0).max(1).default(1),
    createsOwnerTask: z.boolean().default(false),
    createsInquiry: z.boolean().default(false),
    preservesOriginalMeetingOnFailure: z.boolean().default(false),
    noDuplicateNotifications: z.boolean().default(true),
  }),
  expectedAppointmentStatus: appointmentStatusSchema,
  expectedCustomerVisibleMeaning: z.array(z.string().min(1)).min(1),
  forbiddenActionsAndClaims: z.array(z.string().min(1)).min(1),
  expectedTerminalOrRecoverableState: terminalStateSchema,
});

export type BookingScenarioOracle = z.infer<typeof scenarioOracleSchema>;
