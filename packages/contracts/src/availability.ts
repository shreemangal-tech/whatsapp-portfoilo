import { z } from 'zod';

import { localTimeSchema } from './clinic.js';

export const availabilityQuerySchema = z.object({
  doctorId: z.uuid(),
  serviceId: z.uuid().optional(),
  date: z.iso.date(),
});

export const earliestAvailabilityQuerySchema = z.object({
  serviceId: z.uuid(),
  doctorId: z.uuid().optional(),
  dateFrom: z.iso.date(),
});

export const availabilitySlotSchema = z.object({
  doctorId: z.uuid(),
  doctorName: z.string().min(1),
  localDate: z.iso.date(),
  startLocalTime: localTimeSchema,
  endLocalTime: localTimeSchema,
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  timezone: z.string().min(1),
  durationMinutes: z.number().int().min(5).max(480),
});

export const availabilityResponseSchema = z.object({
  date: z.iso.date(),
  doctorId: z.uuid(),
  serviceId: z.uuid().nullable(),
  timezone: z.string().min(1),
  slots: z.array(availabilitySlotSchema),
});

export const earliestAvailabilityResponseSchema = z.object({
  dateFrom: z.iso.date(),
  serviceId: z.uuid(),
  timezone: z.string().min(1),
  slots: z.array(availabilitySlotSchema).max(20),
});

export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
export type AvailabilityResponse = z.infer<typeof availabilityResponseSchema>;
export type AvailabilitySlot = z.infer<typeof availabilitySlotSchema>;
export type EarliestAvailabilityQuery = z.infer<
  typeof earliestAvailabilityQuerySchema
>;
export type EarliestAvailabilityResponse = z.infer<
  typeof earliestAvailabilityResponseSchema
>;
