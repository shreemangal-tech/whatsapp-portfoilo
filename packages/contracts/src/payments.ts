import { z } from 'zod';

import { currencySchema } from './clinic.js';
import { subscriptionStatusSchema } from './plans.js';

export const paymentMethodValues = [
  'UPI',
  'BANK_TRANSFER',
  'CASH',
  'CHEQUE',
  'OTHER',
] as const;

export const paymentMethodSchema = z.enum(paymentMethodValues);

const moneyMinorSchema = z.number().int().positive().max(2_147_483_647);
const paymentDateSchema = z.iso.date();

const optionalReferenceSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .nullable()
  .optional();
const optionalNotesSchema = z
  .string()
  .trim()
  .min(1)
  .max(2_000)
  .nullable()
  .optional();

export const createOfflinePaymentSchema = z
  .object({
    idempotencyKey: z.uuid().default(() => crypto.randomUUID()),
    subscriptionId: z.uuid().nullable().optional(),
    amountMinor: moneyMinorSchema,
    currency: currencySchema.optional(),
    method: paymentMethodSchema,
    paidAt: z.iso.datetime(),
    periodFrom: paymentDateSchema,
    periodTo: paymentDateSchema,
    reference: optionalReferenceSchema,
    notes: optionalNotesSchema,
  })
  .refine((value) => value.periodTo >= value.periodFrom, {
    message: 'Payment period end must be on or after its start.',
    path: ['periodTo'],
  });

export const listOfflinePaymentsQuerySchema = z
  .object({
    cursor: z.uuid().optional(),
    clinicId: z.uuid().optional(),
    subscriptionId: z.uuid().optional(),
    method: paymentMethodSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(100),
    paidFrom: z.iso.datetime().optional(),
    paidTo: z.iso.datetime().optional(),
  })
  .refine(
    (value) =>
      value.paidFrom === undefined ||
      value.paidTo === undefined ||
      Date.parse(value.paidTo) >= Date.parse(value.paidFrom),
    {
      message: 'Payment date range end must be on or after its start.',
      path: ['paidTo'],
    },
  );

export const offlinePaymentSchema = z.object({
  id: z.uuid(),
  clinic: z.object({
    id: z.uuid(),
    name: z.string().min(1),
    slug: z.string().min(1),
  }),
  subscription: z
    .object({
      id: z.uuid(),
      status: subscriptionStatusSchema,
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
      plan: z.object({
        id: z.uuid(),
        code: z.string().min(1),
        name: z.string().min(1),
      }),
    })
    .nullable(),
  amountMinor: moneyMinorSchema,
  currency: currencySchema,
  method: paymentMethodSchema,
  paidAt: z.iso.datetime(),
  periodFrom: paymentDateSchema,
  periodTo: paymentDateSchema,
  reference: z.string().min(1).max(160).nullable(),
  notes: z.string().min(1).max(2_000).nullable(),
  recordedBy: z.object({
    id: z.uuid(),
    name: z.string().min(1),
  }),
  createdAt: z.iso.datetime(),
});

export const offlinePaymentListSchema = z.object({
  items: z.array(offlinePaymentSchema).max(100),
  nextCursor: z.uuid().nullable().default(null),
  truncated: z.boolean(),
});

export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
export type CreateOfflinePayment = z.infer<typeof createOfflinePaymentSchema>;
export type ListOfflinePaymentsQuery = z.infer<
  typeof listOfflinePaymentsQuerySchema
>;
export type OfflinePayment = z.infer<typeof offlinePaymentSchema>;
export type OfflinePaymentList = z.infer<typeof offlinePaymentListSchema>;
