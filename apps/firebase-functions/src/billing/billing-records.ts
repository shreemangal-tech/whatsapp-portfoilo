import { z } from 'zod';
import {
  platformPlanSchema,
  subscriptionStatusSchema,
  currencySchema,
} from '@clinic/contracts';

export const planRecordSchema = platformPlanSchema.extend({
  assignmentCount: z.number().int().nonnegative(),
  deletedAt: z.iso.datetime().nullable(),
});
export const subscriptionRecordSchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  planId: z.uuid(),
  agreedPriceMinor: z.number().int().nonnegative(),
  currency: currencySchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: subscriptionStatusSchema,
  doctorLimitOverride: z.number().int().nonnegative().nullable(),
  receptionistLimitOverride: z.number().int().nonnegative().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
