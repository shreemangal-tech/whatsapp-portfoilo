import { z } from 'zod';

const nullableText = (max: number) =>
  z.string().trim().min(1).max(max).nullable();

const supportedCurrencies = new Set(Intl.supportedValuesOf('currency'));

export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .refine((currency) => supportedCurrencies.has(currency), {
    message: 'Currency must be a supported ISO 4217 code.',
  });

function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isIanaTimezone, { message: 'Timezone must be a valid IANA name.' });

export const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const clinicOpeningHourSchema = z.object({
  id: z.uuid(),
  weekday: z.number().int().min(0).max(6),
  startLocalTime: localTimeSchema,
  endLocalTime: localTimeSchema,
});

export const updateClinicOpeningHoursSchema = z
  .object({
    openingHours: z.array(clinicOpeningHourSchema.omit({ id: true })).max(28),
  })
  .superRefine(({ openingHours }, context) => {
    for (let weekday = 0; weekday <= 6; weekday += 1) {
      const ranges = openingHours
        .filter((range) => range.weekday === weekday)
        .toSorted((left, right) =>
          left.startLocalTime.localeCompare(right.startLocalTime),
        );
      for (let index = 0; index < ranges.length; index += 1) {
        const range = ranges[index];
        if (range !== undefined && range.startLocalTime >= range.endLocalTime) {
          context.addIssue({
            code: 'custom',
            message: 'Opening-hour start must be before end.',
            path: ['openingHours'],
          });
        }
        const previous = ranges[index - 1];
        if (
          range !== undefined &&
          previous !== undefined &&
          range.startLocalTime < previous.endLocalTime
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Opening-hour ranges cannot overlap.',
            path: ['openingHours'],
          });
        }
      }
    }
  });

export const clinicProfileSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(160),
  slug: z.string().min(1),
  timezone: timezoneSchema,
  currency: currencySchema,
  status: z.enum(['ACTIVE', 'SUSPENDED', 'INACTIVE']),
  phone: z.string().nullable(),
  email: z.email().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  defaultBookingHorizonDays: z.number().int().min(1).max(365),
  defaultLeadTimeMinutes: z.number().int().min(0).max(10_080),
  reminder24HourEnabled: z.boolean(),
  reminder2HourEnabled: z.boolean(),
  openingHours: z.array(clinicOpeningHourSchema),
  updatedAt: z.iso.datetime(),
});

export const updateClinicProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    timezone: timezoneSchema.optional(),
    currency: currencySchema.optional(),
    phone: nullableText(30).optional(),
    email: z.email().max(254).nullable().optional(),
    addressLine1: nullableText(200).optional(),
    addressLine2: nullableText(200).optional(),
    city: nullableText(100).optional(),
    state: nullableText(100).optional(),
    postalCode: nullableText(30).optional(),
    country: nullableText(2).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    defaultBookingHorizonDays: z.number().int().min(1).max(365).optional(),
    defaultLeadTimeMinutes: z.number().int().min(0).max(10_080).optional(),
    reminder24HourEnabled: z.boolean().optional(),
    reminder2HourEnabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one clinic setting must be supplied.',
  });

export type ClinicProfile = z.infer<typeof clinicProfileSchema>;
export type UpdateClinicOpeningHours = z.infer<
  typeof updateClinicOpeningHoursSchema
>;
export type UpdateClinicProfile = z.infer<typeof updateClinicProfileSchema>;
