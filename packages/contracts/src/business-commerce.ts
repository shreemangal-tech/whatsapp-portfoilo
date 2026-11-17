import { z } from 'zod';
import { currencySchema } from './clinic.js';
import { planBillingPeriodSchema, subscriptionStatusSchema } from './plans.js';

const moneySchema = z.number().int().nonnegative().max(2_147_483_647);
const codeSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/);
const inputCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)*$/);
export const businessPlanAiReplyLimitSchema = z
  .number()
  .int()
  .min(0)
  .max(10_000);
const isoSchema = z.iso.datetime({ offset: true });
const aiDailyCompletionTokenLimitSchema = z
  .number()
  .int()
  .nonnegative()
  .max(2_147_483_647)
  .nullable()
  .optional();

export const businessPlanCreateSchema = z.strictObject({
  code: inputCodeSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  priceMinor: moneySchema,
  currency: currencySchema,
  billingPeriod: planBillingPeriodSchema,
  aiDailyReplyLimit: businessPlanAiReplyLimitSchema.nullable().optional(),
  aiDailyCompletionTokenLimit: aiDailyCompletionTokenLimitSchema,
  aiDailyPromptTokenThreshold: aiDailyCompletionTokenLimitSchema,
  aiDailyCostThresholdMicros: aiDailyCompletionTokenLimitSchema,
});

export const businessPlanUpdateSchema = businessPlanCreateSchema
  .partial()
  .refine((input) => Object.keys(input).length > 0, 'Supply a change.');

export const businessPlanSchema = z.strictObject({
  id: z.uuid(),
  code: codeSchema,
  name: z.string(),
  description: z.string().nullable(),
  priceMinor: moneySchema,
  currency: currencySchema,
  billingPeriod: planBillingPeriodSchema,
  aiDailyReplyLimit: businessPlanAiReplyLimitSchema.nullable().optional(),
  aiDailyCompletionTokenLimit: aiDailyCompletionTokenLimitSchema,
  aiDailyPromptTokenThreshold: aiDailyCompletionTokenLimitSchema,
  aiDailyCostThresholdMicros: aiDailyCompletionTokenLimitSchema,
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const businessSubscriptionSaveSchema = z
  .strictObject({
    planId: z.uuid(),
    agreedPriceMinor: moneySchema.optional(),
    startsAt: isoSchema,
    endsAt: isoSchema,
    status: subscriptionStatusSchema,
  })
  .refine((input) => Date.parse(input.endsAt) > Date.parse(input.startsAt), {
    path: ['endsAt'],
    message: 'Subscription end must follow start.',
  });

export const businessSubscriptionSchema = z.strictObject({
  id: z.uuid(),
  business: z.object({ id: z.uuid(), name: z.string() }),
  plan: z.object({ id: z.uuid(), name: z.string(), code: z.string() }),
  agreedPriceMinor: moneySchema,
  currency: currencySchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: subscriptionStatusSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const businessPaymentCreateSchema = z
  .strictObject({
    idempotencyKey: z.uuid(),
    amountMinor: z.number().int().positive().max(2_147_483_647),
    method: z.enum(['UPI', 'BANK_TRANSFER', 'CASH', 'CHEQUE', 'OTHER']),
    paidAt: isoSchema,
    periodFrom: z.iso.date(),
    periodTo: z.iso.date(),
    reference: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((input) => input.periodFrom <= input.periodTo, {
    path: ['periodTo'],
    message: 'Payment period end must not precede start.',
  });

export const businessPaymentSchema = z.strictObject({
  id: z.uuid(),
  businessId: z.uuid(),
  subscriptionId: z.uuid(),
  planId: z.uuid(),
  amountMinor: moneySchema,
  currency: currencySchema,
  method: z.enum(['UPI', 'BANK_TRANSFER', 'CASH', 'CHEQUE', 'OTHER']),
  paidAt: z.iso.datetime(),
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  reference: z.string().nullable(),
  notes: z.string().nullable(),
  recordedByUserId: z.uuid(),
  idempotencyKey: z.uuid(),
  createdAt: z.iso.datetime(),
});

export type BusinessPlan = z.infer<typeof businessPlanSchema>;
export type BusinessSubscription = z.infer<typeof businessSubscriptionSchema>;
export type BusinessPayment = z.infer<typeof businessPaymentSchema>;
