import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  createPatientSchema,
  patientStatusSchema,
  appointmentStatusSchema,
  appointmentBookingModeSchema,
  tokenQueueEntryStatusSchema,
  tokenQueueSessionStatusSchema,
  timezoneSchema,
} from '@clinic/contracts';

export const nativePatientSchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  whatsappE164: createPatientSchema.shape.whatsappE164,
  name: z.string().trim().min(1).max(160).nullable(),
  email: z.email().max(254).nullable(),
  status: patientStatusSchema,
  firstSeenAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  deletedAt: z.iso.datetime().nullable(),
});
export type NativePatient = z.infer<typeof nativePatientSchema>;
export const patientPhoneKey = (whatsappE164: string) =>
  createHash('sha256').update(whatsappE164).digest('hex');
export const patientPhoneClaimSchema = z.object({
  clinicId: z.uuid(),
  patientId: z.uuid(),
});
export const patientAppointmentRecordSchema = z
  .object({
    id: z.uuid(),
    clinicId: z.uuid(),
    patientId: z.uuid(),
    doctorId: z.uuid(),
    serviceId: z.uuid().nullable(),
    bookingMode: appointmentBookingModeSchema,
    bookingReference: z.string().min(1),
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
    status: appointmentStatusSchema,
    tokenQueueEntryId: z.uuid().nullable(),
    tokenQueueSessionId: z.uuid().nullable(),
  })
  .refine(
    (row) =>
      Date.parse(row.endAt) > Date.parse(row.startAt) &&
      (row.tokenQueueEntryId === null) === (row.tokenQueueSessionId === null) &&
      (row.bookingMode === 'TOKEN_QUEUE' || row.tokenQueueEntryId === null),
  );
export type PatientAppointmentRecord = z.infer<
  typeof patientAppointmentRecordSchema
>;
export const patientCatalogReferenceSchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  name: z.string().min(1),
});
export const patientQueueEntrySchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  queueSessionId: z.uuid(),
  tokenNumber: z.number().int().positive(),
  status: tokenQueueEntryStatusSchema,
});
export const patientQueueSessionSchema = z
  .object({
    id: z.uuid(),
    clinicId: z.uuid(),
    doctorId: z.uuid(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    timezone: timezoneSchema,
    status: tokenQueueSessionStatusSchema,
  })
  .refine((row) => Date.parse(row.endsAt) > Date.parse(row.startsAt));
