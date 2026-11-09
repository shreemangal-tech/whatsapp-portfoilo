import { z } from 'zod';
import {
  currencySchema,
  timezoneSchema,
  platformClinicStatusSchema,
} from '@clinic/contracts';
import { firebaseUidSchema } from '../identity/identity-record.js';

export const clinicRecordSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(160),
  slug: z.string(),
  timezone: timezoneSchema,
  currency: currencySchema,
  status: platformClinicStatusSchema,
  deletedAt: z.iso.datetime().nullable(),
  ownerUids: z.array(firebaseUidSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  whatsappStatus: z
    .enum(['PENDING', 'CONNECTED', 'ERROR', 'DISABLED'])
    .nullable(),
});
export const onboardingRecordSchema = z.object({
  clinicId: z.uuid(),
  uid: firebaseUidSchema,
  email: z.email(),
  status: z.enum(['PENDING', 'RUNNING', 'READY', 'FAILED']),
  attempts: z.number().int().nonnegative(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime(),
  failureCode: z.string().nullable(),
  attemptedAt: z.iso.datetime().nullable(),
});
