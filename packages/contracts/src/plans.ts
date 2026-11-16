import { z } from 'zod';

import { currencySchema } from './clinic.js';

export const planFeatureKeyValues = [
  'appointments',
  'token_queue',
  'patients',
  'whatsapp',
  'staff_management',
  'staff_custom_permissions',
  'doctor_availability',
  'reports',
  'advanced_reports',
  'analytics',
  'reminders',
  'automation',
  'services',
] as const;

export const planFeatureKeySchema = z.enum(planFeatureKeyValues);
export const planBillingPeriodSchema = z.enum(['MONTHLY', 'YEARLY']);
export const subscriptionStatusSchema = z.enum([
  'ACTIVE',
  'PAYMENT_DUE',
  'GRACE_PERIOD',
  'SUSPENDED',
  'CANCELLED',
]);

const planFeatureListSchema = z
  .array(planFeatureKeySchema)
  .max(planFeatureKeyValues.length)
  .superRefine((features, context) => {
    if (new Set(features).size !== features.length) {
      context.addIssue({
        code: 'custom',
        message: 'Plan features must not contain duplicates.',
      });
    }
  });

const limitSchema = z.number().int().nonnegative().max(2_147_483_647);
const moneyMinorSchema = z.number().int().nonnegative().max(2_147_483_647);

export const platformPlanSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  code: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/),
  description: z.string().trim().max(500).nullable(),
  priceMinor: moneyMinorSchema,
  currency: currencySchema,
  billingPeriod: planBillingPeriodSchema,
  doctorLimit: limitSchema,
  receptionistLimit: limitSchema,
  isActive: z.boolean(),
  features: planFeatureListSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const createPlanSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/),
  description: z.string().trim().max(500).nullable().optional(),
  priceMinor: moneyMinorSchema,
  currency: currencySchema,
  billingPeriod: planBillingPeriodSchema.default('MONTHLY'),
  doctorLimit: limitSchema,
  receptionistLimit: limitSchema,
  features: planFeatureListSchema,
});

export const updatePlanSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    code: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/)
      .optional(),
    description: z.string().trim().max(500).nullable().optional(),
    priceMinor: moneyMinorSchema.optional(),
    currency: currencySchema.optional(),
    billingPeriod: planBillingPeriodSchema.optional(),
    doctorLimit: limitSchema.optional(),
    receptionistLimit: limitSchema.optional(),
    features: planFeatureListSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one plan setting is required.',
  });

export const createClinicSubscriptionSchema = z
  .object({
    planId: z.uuid(),
    agreedPriceMinor: moneyMinorSchema.optional(),
    currency: currencySchema.optional(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    status: subscriptionStatusSchema.default('ACTIVE'),
    doctorLimitOverride: limitSchema.nullable().optional(),
    receptionistLimitOverride: limitSchema.nullable().optional(),
  })
  .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
    message: 'Subscription end must be after its start.',
    path: ['endsAt'],
  });

export const updateClinicSubscriptionSchema = z
  .object({
    planId: z.uuid().optional(),
    agreedPriceMinor: moneyMinorSchema.optional(),
    currency: currencySchema.optional(),
    startsAt: z.iso.datetime().optional(),
    endsAt: z.iso.datetime().optional(),
    status: subscriptionStatusSchema.optional(),
    doctorLimitOverride: limitSchema.nullable().optional(),
    receptionistLimitOverride: limitSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one subscription setting is required.',
  });

export const clinicSubscriptionSchema = z.object({
  id: z.uuid(),
  clinic: z.object({
    id: z.uuid(),
    name: z.string().min(1),
    slug: z.string().min(1),
  }),
  plan: z.object({
    id: z.uuid(),
    code: z.string().min(1),
    name: z.string().min(1),
    isActive: z.boolean(),
  }),
  agreedPriceMinor: moneyMinorSchema,
  currency: currencySchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: subscriptionStatusSchema,
  doctorLimitOverride: limitSchema.nullable(),
  receptionistLimitOverride: limitSchema.nullable(),
  effectiveDoctorLimit: limitSchema,
  effectiveReceptionistLimit: limitSchema,
  activeDoctorCount: z.number().int().nonnegative(),
  activeReceptionistCount: z.number().int().nonnegative(),
  doctorOverLimit: z.boolean(),
  receptionistOverLimit: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const planEntitlementSchema = z.object({
  source: z.enum([
    'SUBSCRIPTION',
    'LEGACY_FULL_ACCESS',
    'PORTFOLIO_WORKSPACE',
    'UNASSIGNED',
  ]),
  plan: z
    .object({
      id: z.uuid(),
      code: z.string().min(1),
      name: z.string().min(1),
      isActive: z.boolean(),
    })
    .nullable(),
  features: planFeatureListSchema,
  doctorLimit: limitSchema.nullable(),
  receptionistLimit: limitSchema.nullable(),
  subscriptionStatus: subscriptionStatusSchema.nullable().default(null),
  subscriptionStartsAt: z.iso.datetime().nullable().default(null),
  subscriptionEndsAt: z.iso.datetime().nullable().default(null),
});

export type PlanFeatureKey = z.infer<typeof planFeatureKeySchema>;
export type PlanBillingPeriod = z.infer<typeof planBillingPeriodSchema>;
export type SubscriptionStatus = z.infer<typeof subscriptionStatusSchema>;
export type PlatformPlan = z.infer<typeof platformPlanSchema>;
export type CreatePlan = z.infer<typeof createPlanSchema>;
export type UpdatePlan = z.infer<typeof updatePlanSchema>;
export type CreateClinicSubscription = z.infer<
  typeof createClinicSubscriptionSchema
>;
export type UpdateClinicSubscription = z.infer<
  typeof updateClinicSubscriptionSchema
>;
export type ClinicSubscription = z.infer<typeof clinicSubscriptionSchema>;
export type PlanEntitlement = z.infer<typeof planEntitlementSchema>;
