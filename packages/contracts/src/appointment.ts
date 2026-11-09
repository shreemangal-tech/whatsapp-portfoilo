import { z } from 'zod';

import { currencySchema } from './clinic.js';
import {
  appointmentBookingModeSchema,
  tokenQueueAppointmentPresentationSchema,
} from './token-queue.js';

export const appointmentStatusSchema = z.enum([
  'HELD',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
]);

export const appointmentSourceSchema = z.enum([
  'WHATSAPP_BOT',
  'WHATSAPP_HUMAN',
  'ADMIN',
]);

export const createAppointmentSchema = z.object({
  patientId: z.uuid(),
  doctorId: z.uuid(),
  serviceId: z.uuid(),
  startAt: z.iso.datetime(),
});

export const rescheduleAppointmentSchema = z.object({
  startAt: z.iso.datetime(),
});

export const cancelAppointmentSchema = z.object({
  reason: z.string().trim().min(1).max(500).nullable().optional(),
});

export const appointmentEventSchema = z.object({
  id: z.uuid(),
  eventType: z.string().min(1),
  actorType: z.enum(['PATIENT', 'USER', 'SYSTEM']),
  actorUserId: z.uuid().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});

export const appointmentSchema = z.object({
  id: z.uuid(),
  bookingMode: appointmentBookingModeSchema,
  tokenQueue: tokenQueueAppointmentPresentationSchema,
  bookingReference: z.string().min(1),
  patient: z.object({
    id: z.uuid(),
    name: z.string().nullable(),
    whatsappE164: z.string().min(1),
  }),
  doctor: z.object({ id: z.uuid(), name: z.string().min(1) }),
  service: z.object({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  timezone: z.string().min(1),
  feeMinor: z.number().int().nonnegative(),
  currency: currencySchema,
  status: appointmentStatusSchema,
  source: appointmentSourceSchema,
  cancellationReason: z.string().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdByUserId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  events: z.array(appointmentEventSchema),
});

const appointmentListQueryBaseSchema = z.object({
  cursor: z.uuid().optional(),
  doctorId: z.uuid().optional(),
  limit: z.number().int().min(1).max(100).default(100),
  search: z.string().trim().min(2).max(120).optional(),
  status: appointmentStatusSchema.optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
});
const orderedAppointmentDates = (query: {
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}) =>
  query.dateFrom === undefined ||
  query.dateTo === undefined ||
  query.dateFrom <= query.dateTo;
const appointmentDateOrderIssue = {
  message: 'dateFrom must not be after dateTo.',
};

export const appointmentListQuerySchema = appointmentListQueryBaseSchema.refine(
  orderedAppointmentDates,
  appointmentDateOrderIssue,
);
export const doctorAppointmentListQuerySchema = appointmentListQueryBaseSchema
  .omit({ doctorId: true })
  .strict()
  .refine(orderedAppointmentDates, appointmentDateOrderIssue);
export const doctorAppointmentTransitionSchema = z.strictObject({
  status: z.enum(['COMPLETED', 'NO_SHOW']),
});

export type Appointment = z.infer<typeof appointmentSchema>;
export type AppointmentListQuery = z.infer<typeof appointmentListQuerySchema>;
export type AppointmentStatus = z.infer<typeof appointmentStatusSchema>;
export type CancelAppointment = z.infer<typeof cancelAppointmentSchema>;
export type CreateAppointment = z.infer<typeof createAppointmentSchema>;
export type RescheduleAppointment = z.infer<typeof rescheduleAppointmentSchema>;
