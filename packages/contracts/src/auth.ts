import { z } from 'zod';

export const loginInputSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(8).max(128),
});

export const businessSignupSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});

export const ownerActivationRequestSchema = z.object({
  email: z.email().max(254),
});

export const ownerActivationConfirmSchema = z.object({
  token: z.string().min(32).max(512),
  password: z.string().min(12).max(128),
});

export const ownerActivationRequestResponseSchema = z.object({
  message: z.string(),
});

export const ownerActivationConfirmResponseSchema = z.object({
  message: z.string(),
});

export const forgotPasswordSchema = z.object({
  email: z.email().max(254),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(32).max(512),
  password: z.string().min(12).max(128),
});

export const forgotPasswordResponseSchema = z.object({
  message: z.string(),
});

export const resetPasswordResponseSchema = z.object({
  message: z.string(),
});

export const changePasswordSchema = z.object({
  password: z.string().min(12).max(128),
});

export const changePasswordResponseSchema = z.object({
  message: z.string(),
});

export const authenticatedUserSchema = z
  .object({
    id: z.uuid(),
    email: z.email().nullable(),
    loginId: z.string().min(3).max(254).nullable(),
    mustChangePassword: z.boolean(),
    name: z.string().min(1),
    platformRole: z.literal('PLATFORM_OWNER').nullable(),
  })
  .refine((user) => user.email !== null || user.loginId !== null, {
    message: 'An authenticated user must have an email or login ID.',
  });

export const authResponseSchema = z.object({
  accessToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
  user: authenticatedUserSchema,
});

export type AuthenticatedUser = z.infer<typeof authenticatedUserSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type ChangePassword = z.infer<typeof changePasswordSchema>;
export type ChangePasswordResponse = z.infer<
  typeof changePasswordResponseSchema
>;
export type ForgotPassword = z.infer<typeof forgotPasswordSchema>;
export type ForgotPasswordResponse = z.infer<
  typeof forgotPasswordResponseSchema
>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type OwnerActivationRequest = z.infer<
  typeof ownerActivationRequestSchema
>;
export type OwnerActivationConfirm = z.infer<
  typeof ownerActivationConfirmSchema
>;
export type OwnerActivationRequestResponse = z.infer<
  typeof ownerActivationRequestResponseSchema
>;
export type OwnerActivationConfirmResponse = z.infer<
  typeof ownerActivationConfirmResponseSchema
>;
export type ResetPassword = z.infer<typeof resetPasswordSchema>;
export type ResetPasswordResponse = z.infer<typeof resetPasswordResponseSchema>;
