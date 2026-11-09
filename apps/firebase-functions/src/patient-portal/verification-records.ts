import { z } from 'zod';
import {
  portalVerificationDigest,
  PORTAL_OTP_MAX_ATTEMPTS,
} from '@clinic/security';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const portalVerificationConfigSchema = z.object({
  pepper: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
});
export type PortalVerificationConfig = z.infer<
  typeof portalVerificationConfigSchema
>;
export function firebasePortalVerificationConfig(
  env: NodeJS.ProcessEnv,
): PortalVerificationConfig | null {
  const values = [
    env.FIREBASE_PORTAL_OTP_PEPPER,
    env.FIREBASE_PORTAL_OTP_TEMPLATE_NAME,
    env.FIREBASE_PORTAL_OTP_TEMPLATE_LANGUAGE,
  ];
  if (values.every((value) => value === undefined)) return null;
  const parsed = portalVerificationConfigSchema.safeParse({
    pepper: values[0],
    templateName: values[1],
    languageCode: values[2],
  });
  if (!parsed.success)
    throw new Error('PORTAL_VERIFICATION_CONFIGURATION_INVALID');
  return parsed.data;
}
export const verificationConfigurationHash = (
  config: PortalVerificationConfig,
) =>
  portalVerificationDigest(
    Buffer.from(config.pepper, 'base64url'),
    'native-portal-verification-config',
    JSON.stringify([config.templateName, config.languageCode]),
  );
export const portalChallengeSchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  patientId: z.uuid(),
  sessionId: z.uuid(),
  sessionHash: digest,
  grantId: z.uuid(),
  messageId: z.uuid(),
  conversationId: z.uuid(),
  peerE164: z.string(),
  configurationHash: digest,
  codeDigest: digest,
  encryptedCode: z.string().min(1).max(4096),
  keyVersion: z.number().int().positive(),
  status: z.enum(['PENDING', 'VERIFIED', 'FAILED', 'EXPIRED']),
  attempts: z.number().int().min(0).max(PORTAL_OTP_MAX_ATTEMPTS),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  verifiedAt: z.iso.datetime().nullable(),
});
export const portalChallengePointerSchema = z.object({
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  sessionId: z.uuid(),
  currentChallengeId: z.uuid(),
  requests: z.array(z.iso.datetime()).max(3),
  nextRequestAt: z.iso.datetime(),
});
export const portalChallengeBudgetSchema = z.object({
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  requests: z.array(z.iso.datetime()).max(5),
});
