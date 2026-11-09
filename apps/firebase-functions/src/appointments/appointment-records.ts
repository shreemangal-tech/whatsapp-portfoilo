import { z } from 'zod';
import { appointmentSchema, appointmentEventSchema } from '@clinic/contracts';
import { patientAppointmentRecordSchema } from '../patients/patient-records.js';
import { BackendError } from '../errors.js';

export const nativeAppointmentSchema = appointmentSchema
  .omit({
    patient: true,
    doctor: true,
    service: true,
    tokenQueue: true,
    events: true,
  })
  .extend({
    clinicId: z.uuid(),
    patientId: z.uuid(),
    doctorId: z.uuid(),
    serviceId: z.uuid().nullable(),
    tokenQueueEntryId: z.uuid().nullable(),
    tokenQueueSessionId: z.uuid().nullable(),
  })
  .refine((row) => patientAppointmentRecordSchema.safeParse(row).success);
export type NativeAppointment = z.infer<typeof nativeAppointmentSchema>;
export const nativeAppointmentEventSchema = appointmentEventSchema.extend({
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
});

export const appointmentMissing = () =>
  new BackendError(
    404,
    'APPOINTMENT_NOT_FOUND',
    'The requested appointment was not found.',
  );
export const appointmentResourceMissing = () =>
  new BackendError(
    404,
    'RESOURCE_NOT_FOUND',
    'A requested appointment resource was not found.',
  );
export const appointmentInvalid = () =>
  new BackendError(
    400,
    'INVALID_APPOINTMENT_INPUT',
    'Appointment data is invalid.',
  );
export const appointmentInconsistent = () =>
  new BackendError(
    503,
    'APPOINTMENT_REFERENCES_INCONSISTENT',
    'Appointment references are incomplete.',
  );
export const appointmentTenantMismatch = () =>
  new BackendError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );
export const queueActionRequired = () =>
  new BackendError(
    409,
    'TOKEN_QUEUE_ACTION_REQUIRED',
    'Use the token queue action for this appointment.',
  );
export const invalidTransition = () =>
  new BackendError(
    409,
    'INVALID_APPOINTMENT_TRANSITION',
    'The appointment cannot perform that transition from its current state.',
  );
