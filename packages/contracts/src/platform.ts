import { z } from 'zod';

import { currencySchema, timezoneSchema } from './clinic.js';

export const bootstrapPlatformOwnerSchema = z.object({
  email: z.email().max(254),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(12).max(128),
});

export const provisionClinicSchema = z.object({
  clinic: z.object({
    name: z.string().trim().min(1).max(160),
    slug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(80)
      .optional(),
    timezone: timezoneSchema,
    currency: currencySchema,
  }),
  owner: z.object({
    email: z.email().max(254),
    name: z.string().trim().min(1).max(120),
  }),
});

export const createBusinessWorkspaceSchema = provisionClinicSchema.shape.clinic
  .omit({ slug: true })
  .strict();

export const provisionedClinicSchema = z.object({
  clinicId: z.uuid(),
  clinicName: z.string(),
  ownerUserId: z.uuid(),
  ownerEmail: z.email(),
  activationEmailSent: z.boolean(),
  activationEmailStatus: z.enum(['PENDING', 'SENT', 'FAILED', 'NOT_REQUIRED']),
  activationEmailAttemptedAt: z.iso.datetime().nullable(),
});

export const ownerInvitationSchema = z.object({
  clinicId: z.uuid(),
  ownerEmail: z.email(),
  status: z.enum(['PENDING', 'SENT', 'FAILED']),
  attemptedAt: z.iso.datetime().nullable(),
});

export const updateOwnerInvitationEmailSchema = z
  .object({
    email: z.email().max(254),
  })
  .strict();

export const platformClinicStatusSchema = z.enum([
  'ACTIVE',
  'SUSPENDED',
  'INACTIVE',
]);

export const updatePlatformClinicStatusSchema = z
  .object({
    status: platformClinicStatusSchema,
  })
  .strict();

export const platformClinicSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: platformClinicStatusSchema,
  timezone: z.string(),
  currency: currencySchema,
  portfolioWorkspace: z.boolean().optional(),
  ownerCount: z.number().int().nonnegative(),
  ownerEmail: z.email().nullable(),
  ownerStatus: z
    .enum(['PENDING_VERIFICATION', 'ACTIVE', 'DISABLED'])
    .nullable(),
  invitationStatus: z.enum(['PENDING', 'SENT', 'FAILED']).nullable(),
  invitationLastAttemptAt: z.iso.datetime().nullable(),
  whatsappStatus: z
    .enum(['PENDING', 'CONNECTED', 'ERROR', 'DISABLED'])
    .nullable(),
});

export const embeddedSignupSessionSchema = z.object({
  appId: z.string(),
  configId: z.string(),
  graphApiVersion: z.string(),
  state: z.string().min(32),
  expiresAt: z.iso.datetime(),
});

export const completeEmbeddedSignupSchema = z.object({
  code: z.string().min(8).max(4096),
  state: z.string().min(32).max(512),
  wabaId: z.string().regex(/^\d{1,32}$/),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
});

export type BootstrapPlatformOwner = z.infer<
  typeof bootstrapPlatformOwnerSchema
>;
export type ProvisionClinic = z.infer<typeof provisionClinicSchema>;
export type ProvisionedClinic = z.infer<typeof provisionedClinicSchema>;
export type OwnerInvitation = z.infer<typeof ownerInvitationSchema>;
export type UpdateOwnerInvitationEmail = z.infer<
  typeof updateOwnerInvitationEmailSchema
>;
export type PlatformClinic = z.infer<typeof platformClinicSchema>;
export type PlatformClinicStatus = z.infer<typeof platformClinicStatusSchema>;
export type UpdatePlatformClinicStatus = z.infer<
  typeof updatePlatformClinicStatusSchema
>;
export type EmbeddedSignupSession = z.infer<typeof embeddedSignupSessionSchema>;
export type CompleteEmbeddedSignup = z.infer<
  typeof completeEmbeddedSignupSchema
>;
