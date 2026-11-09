import { z } from 'zod';

import { timezoneSchema } from './clinic.js';

// Booking mode writes remain isolated from general doctor and appointment payloads.
export const doctorBookingModeSchema = z.enum(['TIME_SLOT', 'TOKEN_QUEUE']);
export const appointmentBookingModeSchema = z.enum([
  'TIME_SLOT',
  'TOKEN_QUEUE',
]);
export const tokenQueueSessionStatusSchema = z.enum(['OPEN', 'CLOSED']);
export const tokenQueueEntryStatusSchema = z.enum([
  'WAITING',
  'CURRENT',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

export const tokenQueueAppointmentPresentationSchema = z
  .object({
    queueSessionId: z.uuid(),
    tokenNumber: z.number().int().positive(),
    status: tokenQueueEntryStatusSchema,
    session: z.object({
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
      timezone: z.string().min(1),
      status: tokenQueueSessionStatusSchema,
    }),
  })
  .nullable()
  .default(null);

const tokenQueueSessionPublicShape = {
  id: z.uuid(),
  doctorId: z.uuid(),
  localDate: z.iso.date(),
  timezone: timezoneSchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: tokenQueueSessionStatusSchema,
  closedAt: z.iso.datetime().nullable(),
};

const sessionEndFollowsStart = (value: { endsAt: string; startsAt: string }) =>
  Date.parse(value.endsAt) > Date.parse(value.startsAt);

export const tokenQueueSessionSchema = z
  .strictObject({
    ...tokenQueueSessionPublicShape,
    nextTokenNumber: z.number().int().positive(),
  })
  .refine(sessionEndFollowsStart, {
    message: 'Session end must follow its start.',
    path: ['endsAt'],
  });

// Staff-only entry shape. Patient reads use the aggregate below, never a roster.
export const tokenQueueEntrySchema = z.strictObject({
  id: z.uuid(),
  queueSessionId: z.uuid(),
  appointmentId: z.uuid(),
  tokenNumber: z.number().int().positive(),
  status: tokenQueueEntryStatusSchema,
  calledAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
});

export const tokenQueueAvailabilityQuerySchema = z.strictObject({
  doctorId: z.uuid(),
  patientId: z.uuid(),
  serviceId: z.uuid(),
  localDate: z.iso.date(),
});

export const tokenQueueSessionListQuerySchema = z.strictObject({
  doctorId: z.uuid(),
  localDate: z.iso.date(),
});
export const doctorQueueListQuerySchema = tokenQueueSessionListQuerySchema.omit(
  { doctorId: true },
);

export const tokenQueueSessionAvailabilitySchema = z
  .strictObject({
    ...tokenQueueSessionPublicShape,
    available: z.boolean(),
  })
  .refine(sessionEndFollowsStart, {
    message: 'Session end must follow its start.',
    path: ['endsAt'],
  });

export const tokenQueueAvailabilitySchema = z.strictObject({
  doctorId: z.uuid(),
  localDate: z.iso.date(),
  sessions: z.array(tokenQueueSessionAvailabilitySchema),
});

export const createTokenQueueBookingSchema = z.strictObject({
  patientId: z.uuid(),
  queueSessionId: z.uuid(),
  serviceId: z.uuid(),
});

export const tokenQueueBookingResultSchema = z.strictObject({
  appointmentId: z.uuid(),
  bookingReference: z.string().min(1),
  entry: tokenQueueEntrySchema,
  session: tokenQueueSessionSchema,
});

export const tokenQueueStaffEntrySchema = tokenQueueEntrySchema.extend({
  patient: z.strictObject({
    name: z.string().nullable(),
    whatsappE164: z.string().min(1),
  }),
  service: z.strictObject({ name: z.string().min(1) }).nullable(),
});

export const tokenQueueSnapshotSchema = z.strictObject({
  session: tokenQueueSessionSchema,
  current: tokenQueueStaffEntrySchema.nullable(),
  entries: z.array(tokenQueueStaffEntrySchema),
  waitingCount: z.number().int().nonnegative(),
  nextWaitingTokenNumber: z.number().int().positive().nullable(),
});

export const advanceTokenQueueSchema = z.strictObject({
  expectedCurrentEntryId: z.uuid(),
});

export const tokenQueueActionResultSchema = z.strictObject({
  current: tokenQueueEntrySchema.nullable(),
  finished: tokenQueueEntrySchema,
});

export const patientQueueStatusSchema = z.strictObject({
  yourTokenNumber: z.number().int().positive(),
  currentTokenNumber: z.number().int().positive().nullable(),
  patientsAhead: z.number().int().nonnegative(),
  queueStatus: tokenQueueSessionStatusSchema,
});

export type DoctorBookingMode = z.infer<typeof doctorBookingModeSchema>;
export type AppointmentBookingMode = z.infer<
  typeof appointmentBookingModeSchema
>;
export type TokenQueueSession = z.infer<typeof tokenQueueSessionSchema>;
export type TokenQueueEntry = z.infer<typeof tokenQueueEntrySchema>;
export type TokenQueueAppointmentPresentation = z.infer<
  typeof tokenQueueAppointmentPresentationSchema
>;
export type TokenQueueAvailabilityQuery = z.infer<
  typeof tokenQueueAvailabilityQuerySchema
>;
export type TokenQueueSessionListQuery = z.infer<
  typeof tokenQueueSessionListQuerySchema
>;
export type TokenQueueAvailability = z.infer<
  typeof tokenQueueAvailabilitySchema
>;
export type CreateTokenQueueBooking = z.infer<
  typeof createTokenQueueBookingSchema
>;
export type TokenQueueBookingResult = z.infer<
  typeof tokenQueueBookingResultSchema
>;
export type TokenQueueSnapshot = z.infer<typeof tokenQueueSnapshotSchema>;
export type AdvanceTokenQueue = z.infer<typeof advanceTokenQueueSchema>;
export type TokenQueueActionResult = z.infer<
  typeof tokenQueueActionResultSchema
>;
export type PatientQueueStatus = z.infer<typeof patientQueueStatusSchema>;
