import { z } from 'zod';

import { appointmentStatusSchema } from './appointment.js';
import { currencySchema, localTimeSchema } from './clinic.js';
import { patientQueueStatusSchema } from './token-queue.js';

export const appointmentPortalGrantStatusSchema = z.enum([
  'PENDING',
  'ACTIVE',
  'REVOKED',
  'EXPIRED',
]);
export const portalVerificationStatusSchema = z.enum([
  'PENDING',
  'VERIFIED',
  'FAILED',
  'EXPIRED',
]);
export const portalActionSchema = z.enum(['CANCEL', 'RESCHEDULE']);

// 32 random bytes in canonical, unpadded base64url form. Entropy is enforced by generation later.
export const portalTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
export const portalExchangeSchema = z.strictObject({
  portalToken: portalTokenSchema,
});
export const portalVerifyCodeSchema = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
});
export const portalRequestCodeSchema = z.strictObject({});
export const portalCsrfSchema = z.strictObject({
  csrfToken: portalTokenSchema,
  expiresAt: z.iso.datetime(),
});
export const portalVerificationChallengeSchema = z.strictObject({
  challengeId: z.uuid(),
  expiresAt: z.iso.datetime(),
  maskedDestination: z.string().regex(/^[•*]{4,}\d{4}$/),
});
export const portalStepUpSchema = z.strictObject({
  stepUpExpiresAt: z.iso.datetime(),
  verified: z.literal(true),
});
export const portalCancelPrepareSchema = z.strictObject({});
export const portalRescheduleTargetSchema = z.discriminatedUnion(
  'bookingMode',
  [
    z.strictObject({
      bookingMode: z.literal('TIME_SLOT'),
      startAt: z.iso.datetime(),
    }),
    z.strictObject({
      bookingMode: z.literal('TOKEN_QUEUE'),
      queueSessionId: z.uuid(),
    }),
  ],
);
export const portalReschedulePrepareSchema = z.strictObject({
  target: portalRescheduleTargetSchema,
});
export const portalActionIntentSchema = z.strictObject({
  intentId: z.uuid(),
  action: portalActionSchema,
  expiresAt: z.iso.datetime(),
});
export const portalCommitSchema = z.strictObject({ intentId: z.uuid() });
// Header contract, never an authority boundary.
export const portalIdempotencyKeySchema = z.uuid();
export const portalMutationResultSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('CANCEL'),
    status: z.literal('CANCELLED'),
  }),
  z.strictObject({
    action: z.literal('RESCHEDULE'),
    status: z.literal('CONFIRMED'),
  }),
]);
export const appointmentNotificationStatusSchema = z.strictObject({
  attempts: z.number().int().nonnegative(),
  deliveryStatus: z
    .enum(['QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED'])
    .nullable(),
  failureCode: z.string().nullable(),
  notificationId: z.uuid(),
  status: z.enum(['PENDING', 'QUEUED', 'SENT', 'FAILED']),
  updatedAt: z.iso.datetime(),
});
export const appointmentNotificationDispatchSchema = z.strictObject({
  notificationId: z.uuid(),
  status: z.enum(['PENDING', 'QUEUED', 'SENT', 'FAILED']),
});
export const portalRescheduleOptionsQuerySchema = z.strictObject({
  localDate: z.iso.date(),
});
export const portalRescheduleOptionsSchema = z.discriminatedUnion(
  'bookingMode',
  [
    z.strictObject({
      bookingMode: z.literal('TIME_SLOT'),
      localDate: z.iso.date(),
      timezone: z.string().min(1),
      options: z.array(
        z.strictObject({
          startAt: z.iso.datetime(),
          startLocalTime: localTimeSchema,
          endLocalTime: localTimeSchema,
        }),
      ),
    }),
    z.strictObject({
      bookingMode: z.literal('TOKEN_QUEUE'),
      localDate: z.iso.date(),
      timezone: z.string().min(1),
      options: z.array(
        z.strictObject({
          queueSessionId: z.uuid(),
          startLocalTime: localTimeSchema,
          endLocalTime: localTimeSchema,
        }),
      ),
    }),
  ],
);

const localRangeSchema = z.strictObject({
  startLocalTime: localTimeSchema,
  endLocalTime: localTimeSchema,
});
const appointmentFields = {
  bookingReference: z.string().min(1),
  status: appointmentStatusSchema,
  localDate: z.iso.date(),
  service: z
    .strictObject({
      name: z.string().min(1),
      feeMinor: z.number().int().nonnegative().nullable(),
      currency: currencySchema,
    })
    .nullable(),
  doctor: z.strictObject({
    name: z.string().min(1),
    specialization: z.string().nullable(),
  }),
  clinic: z.strictObject({
    name: z.string().min(1),
    phone: z.string().nullable(),
    address: z.string().nullable(),
    latitude: z.number().min(-90).max(90).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
  }),
  patient: z.strictObject({
    displayName: z.string().nullable(),
    maskedWhatsapp: z.string().regex(/^[•*]{4,}\d{4}$/),
  }),
};

export const patientPortalAppointmentSchema = z.strictObject({
  appointment: z.discriminatedUnion('bookingMode', [
    z.strictObject({
      ...appointmentFields,
      bookingMode: z.literal('TIME_SLOT'),
      timeSlot: localRangeSchema,
      tokenSession: z.null(),
      token: z.null(),
    }),
    z.strictObject({
      ...appointmentFields,
      bookingMode: z.literal('TOKEN_QUEUE'),
      timeSlot: z.null(),
      tokenSession: localRangeSchema,
      token: patientQueueStatusSchema,
    }),
  ]),
  capabilities: z.strictObject({
    canCancel: z.boolean(),
    canReschedule: z.boolean(),
    requiresStepUp: z.boolean(),
  }),
  lastUpdatedAt: z.iso.datetime(),
});

export type PortalExchange = z.infer<typeof portalExchangeSchema>;
export type PortalCsrf = z.infer<typeof portalCsrfSchema>;
export type PortalVerificationChallenge = z.infer<
  typeof portalVerificationChallengeSchema
>;
export type PortalStepUp = z.infer<typeof portalStepUpSchema>;
export type PortalVerifyCode = z.infer<typeof portalVerifyCodeSchema>;
export type PortalRescheduleTarget = z.infer<
  typeof portalRescheduleTargetSchema
>;
export type PortalActionIntent = z.infer<typeof portalActionIntentSchema>;
export type PortalCommit = z.infer<typeof portalCommitSchema>;
export type PortalMutationResult = z.infer<typeof portalMutationResultSchema>;
export type AppointmentNotificationStatus = z.infer<
  typeof appointmentNotificationStatusSchema
>;
export type AppointmentNotificationDispatch = z.infer<
  typeof appointmentNotificationDispatchSchema
>;
export type PortalRescheduleOptions = z.infer<
  typeof portalRescheduleOptionsSchema
>;
export type PatientPortalAppointment = z.infer<
  typeof patientPortalAppointmentSchema
>;
