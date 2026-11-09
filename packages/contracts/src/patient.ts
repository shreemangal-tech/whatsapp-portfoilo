import { z } from 'zod';

import {
  appointmentBookingModeSchema,
  tokenQueueAppointmentPresentationSchema,
} from './token-queue.js';

export const patientStatusSchema = z.enum(['ACTIVE', 'BLOCKED']);

export const createPatientSchema = z.object({
  email: z.email().max(254).nullable().optional(),
  name: z.string().trim().min(1).max(160),
  whatsappE164: z
    .string()
    .trim()
    .regex(
      /^\+[1-9]\d{7,14}$/,
      'Use an international number such as +919876543210.',
    ),
});

export const patientListQuerySchema = z.strictObject({
  search: z.string().max(100).optional(),
});

export const patientSummarySchema = z.object({
  appointmentCount: z.number().int().nonnegative(),
  email: z.email().nullable(),
  firstSeenAt: z.iso.datetime(),
  id: z.uuid(),
  lastAppointmentAt: z.iso.datetime().nullable(),
  lastDoctor: z.object({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  lastSeenAt: z.iso.datetime(),
  name: z.string().nullable(),
  nextAppointmentAt: z.iso.datetime().nullable(),
  status: patientStatusSchema,
  whatsappE164: z.string().min(1),
});

export const patientAppointmentSummarySchema = z.object({
  bookingMode: appointmentBookingModeSchema,
  bookingReference: z.string().min(1),
  doctor: z.object({ id: z.uuid(), name: z.string().min(1) }),
  endAt: z.iso.datetime(),
  id: z.uuid(),
  service: z.object({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  startAt: z.iso.datetime(),
  status: z.enum(['HELD', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']),
  tokenQueue: tokenQueueAppointmentPresentationSchema,
});

const patientCatalogReferenceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
});

export const patientDetailSchema = patientSummarySchema.extend({
  conversationId: z.uuid().nullable(),
  doctorsSeen: z.array(patientCatalogReferenceSchema),
  previousAppointments: z.array(patientAppointmentSummarySchema),
  servicesUsed: z.array(patientCatalogReferenceSchema),
  upcomingAppointments: z.array(patientAppointmentSummarySchema),
});

export type CreatePatient = z.infer<typeof createPatientSchema>;
export type PatientAppointmentSummary = z.infer<
  typeof patientAppointmentSummarySchema
>;
export type PatientDetail = z.infer<typeof patientDetailSchema>;
export type PatientSummary = z.infer<typeof patientSummarySchema>;
