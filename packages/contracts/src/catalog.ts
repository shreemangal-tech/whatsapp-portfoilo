import { z } from 'zod';

import { currencySchema } from './clinic.js';
import { doctorBookingModeSchema } from './token-queue.js';
const moneyMinorSchema = z.number().int().min(0).max(100_000_000);
const durationMinutesSchema = z.number().int().min(5).max(480);

export const serviceSummarySchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  feeOverrideMinor: moneyMinorSchema.nullable(),
  durationOverrideMinutes: durationMinutesSchema.nullable(),
});

export const doctorSchema = z.object({
  id: z.uuid(),
  bookingMode: doctorBookingModeSchema,
  name: z.string().min(1).max(120),
  specialization: z.string().nullable(),
  specializationId: z.string().nullable(),
  specializationCustom: z.string().nullable(),
  scheduleMode: z.enum(['INHERIT_CLINIC', 'CUSTOM']),
  consultationFeeMinor: moneyMinorSchema,
  currency: currencySchema,
  defaultSlotDurationMinutes: durationMinutesSchema,
  bookingHorizonDays: z.number().int().min(1).max(365).nullable(),
  leadTimeMinutes: z.number().int().min(0).max(10_080).nullable(),
  isActive: z.boolean(),
  services: z.array(serviceSummarySchema),
  weeklyScheduleCount: z.number().int().min(0),
  bookingReady: z.boolean(),
  setupIssues: z.array(
    z.object({
      code: z.enum([
        'DOCTOR_INACTIVE',
        'NO_ACTIVE_SERVICE',
        'CLINIC_HOURS_MISSING',
        'CUSTOM_HOURS_MISSING',
        'NO_BOOKABLE_SLOT',
      ]),
      label: z.string().min(1),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const createDoctorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  specialization: z.string().trim().min(1).max(160).nullable().optional(),
  specializationId: z.string().trim().min(1).max(100).nullable().optional(),
  specializationCustom: z.string().trim().min(1).max(160).nullable().optional(),
  scheduleMode: z.enum(['INHERIT_CLINIC', 'CUSTOM']).optional(),
  consultationFeeMinor: moneyMinorSchema.optional(),
  defaultSlotDurationMinutes: durationMinutesSchema.optional(),
  bookingHorizonDays: z.number().int().min(1).max(365).nullable().optional(),
  leadTimeMinutes: z.number().int().min(0).max(10_080).nullable().optional(),
  serviceIds: z.array(z.uuid()).max(500).optional(),
});

export const updateDoctorSchema = createDoctorSchema
  .omit({ serviceIds: true })
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one doctor field must be supplied.',
  });

export const updateDoctorBookingModeSchema = z.strictObject({
  bookingMode: doctorBookingModeSchema,
});

export const doctorSummarySchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  specialization: z.string().nullable(),
  isActive: z.boolean(),
  feeOverrideMinor: moneyMinorSchema.nullable(),
  durationOverrideMinutes: durationMinutesSchema.nullable(),
});

export const specializationSchema = z.object({
  aliases: z.array(z.string()),
  category: z.string(),
  id: z.string(),
  isActive: z.boolean(),
  name: z.string(),
});

export const specializationsSchema = z.array(specializationSchema);

export const serviceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  description: z.string().nullable(),
  durationMinutes: durationMinutesSchema,
  feeMinor: moneyMinorSchema.nullable(),
  currency: currencySchema,
  isActive: z.boolean(),
  bookingReady: z.boolean(),
  doctors: z.array(doctorSummarySchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const createServiceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1_000).nullable().optional(),
  durationMinutes: durationMinutesSchema,
  feeMinor: moneyMinorSchema.nullable().optional(),
});

export const updateServiceSchema = createServiceSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one service field must be supplied.',
  });

export const replaceServiceDoctorsSchema = z.object({
  doctors: z
    .array(
      z.object({
        doctorId: z.uuid(),
        feeOverrideMinor: moneyMinorSchema.nullable().optional(),
        durationOverrideMinutes: durationMinutesSchema.nullable().optional(),
      }),
    )
    .max(500)
    .refine(
      (doctors) =>
        new Set(doctors.map((doctor) => doctor.doctorId)).size ===
        doctors.length,
      { message: 'Doctor assignments must be unique.' },
    ),
});

export const replaceDoctorServicesSchema = z.object({
  services: z
    .array(
      z.object({
        serviceId: z.uuid(),
        feeOverrideMinor: moneyMinorSchema.nullable().optional(),
        durationOverrideMinutes: durationMinutesSchema.nullable().optional(),
      }),
    )
    .max(500)
    .refine(
      (services) =>
        new Set(services.map((service) => service.serviceId)).size ===
        services.length,
      { message: 'Service assignments must be unique.' },
    ),
});

export type CreateDoctor = z.infer<typeof createDoctorSchema>;
export type CreateService = z.infer<typeof createServiceSchema>;
export type Doctor = z.infer<typeof doctorSchema>;
export type Specialization = z.infer<typeof specializationSchema>;
export type ReplaceDoctorServices = z.infer<typeof replaceDoctorServicesSchema>;
export type ReplaceServiceDoctors = z.infer<typeof replaceServiceDoctorsSchema>;
export type Service = z.infer<typeof serviceSchema>;
export type UpdateDoctor = z.infer<typeof updateDoctorSchema>;
export type UpdateDoctorBookingMode = z.infer<
  typeof updateDoctorBookingModeSchema
>;
export type UpdateService = z.infer<typeof updateServiceSchema>;
