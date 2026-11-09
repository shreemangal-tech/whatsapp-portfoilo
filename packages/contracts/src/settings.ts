import { z } from 'zod';
import { whatsappOperationSchema } from './whatsapp-operation.js';

export const whatsappConnectionStatusSchema = z.enum([
  'PENDING',
  'CONNECTED',
  'ERROR',
  'DISABLED',
]);

export const whatsappCredentialStatusSchema = z.enum([
  'STORED',
  'VALIDATED',
  'INVALID',
  'REVOKED',
]);
export const whatsappAssetStatusSchema = z.enum([
  'UNVALIDATED',
  'VALIDATED',
  'INVALID',
]);
export const whatsappSubscriptionStatusSchema = z.enum([
  'NOT_CONFIGURED',
  'CALLBACK_VERIFIED',
  'SUBSCRIBED',
  'ERROR',
]);
export const whatsappPhoneRegistrationStatusSchema = z.enum([
  'NOT_REGISTERED',
  'PENDING',
  'REGISTERED',
  'ERROR',
]);

export const whatsappConnectionSchema = z.object({
  operation: whatsappOperationSchema.nullable().optional(),
  configured: z.boolean(),
  id: z.uuid().nullable(),
  provider: z.literal('META').nullable(),
  wabaId: z.string().nullable(),
  phoneNumberId: z.string().nullable(),
  displayPhoneNumber: z.string().nullable(),
  businessAccountName: z.string().nullable(),
  connectionStatus: whatsappConnectionStatusSchema.nullable(),
  ready: z.boolean(),
  readinessReasons: z.array(z.string()),
  credentialsStatus: whatsappCredentialStatusSchema.nullable(),
  assetsStatus: whatsappAssetStatusSchema.nullable(),
  subscriptionStatus: whatsappSubscriptionStatusSchema.nullable(),
  phoneRegistrationStatus: whatsappPhoneRegistrationStatusSchema.nullable(),
  credentialsValidatedAt: z.iso.datetime().nullable(),
  assetsValidatedAt: z.iso.datetime().nullable(),
  callbackVerifiedAt: z.iso.datetime().nullable(),
  subscriptionUpdatedAt: z.iso.datetime().nullable(),
  phoneRegisteredAt: z.iso.datetime().nullable(),
  lastWebhookAt: z.iso.datetime().nullable(),
  hasRecentWebhook: z.boolean(),
  lastSuccessfulOutboundAt: z.iso.datetime().nullable(),
  hasSuccessfulOutbound: z.boolean(),
  lastErrorCode: z.string().nullable(),
  lastErrorAt: z.iso.datetime().nullable(),
  disconnectedAt: z.iso.datetime().nullable(),
  templateCount: z.number().int().nonnegative(),
  approvedTemplateCount: z.number().int().nonnegative(),
  lastTemplateSyncAt: z.iso.datetime().nullable(),
});

export const saveWhatsappConnectionSchema = z.object({
  accessToken: z.string().trim().min(16).max(4096),
  verifyToken: z.string().trim().min(16).max(4096),
  wabaId: z.string().regex(/^\d{1,32}$/),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
  displayPhoneNumber: z.string().trim().min(7).max(30),
  businessAccountName: z.string().trim().min(1).max(120).nullable().optional(),
});

export const updateWhatsappAccessTokenSchema = z.object({
  accessToken: z.string().trim().min(16).max(4096),
});

export const testWhatsappConnectionSchema = z.object({
  conversationId: z.uuid(),
  templateId: z.uuid(),
});

export const whatsappConnectionTestResultSchema = z.object({
  messageId: z.uuid(),
  status: z.literal('QUEUED'),
});

export const teamMemberSchema = z
  .object({
    id: z.uuid(),
    userId: z.uuid(),
    name: z.string().min(1),
    email: z.email().nullable(),
    loginId: z.string().min(3).max(254).nullable(),
    mustChangePassword: z.boolean(),
    doctorProfile: z
      .object({
        id: z.uuid(),
        isActive: z.boolean(),
        name: z.string().min(1).max(120),
      })
      .nullable(),
    role: z.enum(['OWNER', 'ADMIN', 'RECEPTIONIST', 'DOCTOR']),
    status: z.enum(['ACTIVE', 'DISABLED']),
    createdAt: z.iso.datetime(),
    initialPasswordApplied: z.boolean().optional(),
  })
  .refine((member) => member.email !== null || member.loginId !== null, {
    message: 'A team member must have an email or login ID.',
  });

const createGeneralTeamMemberSchema = z.object({
  email: z.email().max(254),
  name: z.string().trim().min(1).max(120),
  initialPassword: z.string().min(12).max(128).optional(),
});

export const createTeamMemberSchema = z.discriminatedUnion('role', [
  createGeneralTeamMemberSchema.extend({ role: z.literal('ADMIN') }),
  createGeneralTeamMemberSchema.extend({ role: z.literal('RECEPTIONIST') }),
  z.object({
    doctorId: z.uuid(),
    initialPassword: z.string().min(12).max(128),
    loginId: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(254)
      .regex(/^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9-]*$/),
    role: z.literal('DOCTOR'),
  }),
]);

export const updateTeamMemberSchema = z
  .object({
    role: z.enum(['ADMIN', 'RECEPTIONIST']).optional(),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one team member setting is required.',
  });

export const resetStaffPasswordSchema = z.object({
  temporaryPassword: z.string().min(12).max(128),
});

export const resetStaffPasswordResponseSchema = z.object({
  message: z.string(),
});

export type WhatsappConnection = z.infer<typeof whatsappConnectionSchema>;
export type SaveWhatsappConnection = z.infer<
  typeof saveWhatsappConnectionSchema
>;
export type UpdateWhatsappAccessToken = z.infer<
  typeof updateWhatsappAccessTokenSchema
>;
export type TestWhatsappConnection = z.infer<
  typeof testWhatsappConnectionSchema
>;
export type WhatsappConnectionTestResult = z.infer<
  typeof whatsappConnectionTestResultSchema
>;
export type TeamMember = z.infer<typeof teamMemberSchema>;
export type CreateTeamMember = z.infer<typeof createTeamMemberSchema>;
export type UpdateTeamMember = z.infer<typeof updateTeamMemberSchema>;
export type ResetStaffPassword = z.infer<typeof resetStaffPasswordSchema>;
export type ResetStaffPasswordResponse = z.infer<
  typeof resetStaffPasswordResponseSchema
>;
