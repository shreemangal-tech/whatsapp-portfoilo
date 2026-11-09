import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { whatsappConnectionSchema } from '@clinic/contracts';
import { BackendError } from '../errors.js';

const shape = whatsappConnectionSchema.shape;
export const nativeWhatsAppConnectionSchema = whatsappConnectionSchema
  .omit({
    operation: true,
    configured: true,
    ready: true,
    readinessReasons: true,
    hasRecentWebhook: true,
    hasSuccessfulOutbound: true,
    templateCount: true,
    approvedTemplateCount: true,
    lastTemplateSyncAt: true,
  })
  .extend({
    id: z.uuid(),
    clinicId: z.uuid(),
    revision: z.uuid(),
    operationId: z.uuid().nullable().default(null),
    signupSessionId: z.uuid().nullable().default(null),
    providerReviewRequired: z.boolean().default(false),
    providerAppId: z
      .string()
      .regex(/^\d{1,32}$/)
      .nullable()
      .default(null),
    callbackAppId: z
      .string()
      .regex(/^\d{1,32}$/)
      .nullable()
      .default(null),
    provider: z.literal('META'),
    wabaId: z.string().regex(/^\d{1,32}$/),
    phoneNumberId: z.string().regex(/^\d{1,32}$/),
    displayPhoneNumber: z.string().min(7).max(30).nullable(),
    businessAccountName: z.string().min(1).max(120).nullable(),
    connectionStatus: shape.connectionStatus.unwrap(),
    credentialsStatus: shape.credentialsStatus.unwrap(),
    assetsStatus: shape.assetsStatus.unwrap(),
    subscriptionStatus: shape.subscriptionStatus.unwrap(),
    phoneRegistrationStatus: shape.phoneRegistrationStatus.unwrap(),
    accessTokenCiphertext: z.string().min(1),
    verifyTokenCiphertext: z.string().min(1),
    registrationPinCiphertext: z.string().min(1).nullable(),
    tokenKeyVersion: z.number().int().positive(),
    verifyTokenHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  });
export type NativeWhatsAppConnection = z.infer<
  typeof nativeWhatsAppConnectionSchema
>;
export function pendingWhatsAppConnection(input: {
  id: string;
  clinicId: string;
  at: string;
  before: NativeWhatsAppConnection | null;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  businessAccountName: string | null;
  sealed: {
    accessTokenCiphertext: string;
    verifyTokenCiphertext: string;
    registrationPinCiphertext: string | null;
    tokenKeyVersion: number;
  };
  verifyTokenHash: string;
}) {
  return nativeWhatsAppConnectionSchema.parse({
    id: input.id,
    clinicId: input.clinicId,
    revision: randomUUID(),
    provider: 'META',
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    displayPhoneNumber: input.displayPhoneNumber,
    businessAccountName: input.businessAccountName,
    connectionStatus: 'PENDING',
    credentialsStatus: 'STORED',
    assetsStatus: 'UNVALIDATED',
    subscriptionStatus: 'NOT_CONFIGURED',
    phoneRegistrationStatus: 'NOT_REGISTERED',
    credentialsValidatedAt: null,
    assetsValidatedAt: null,
    callbackVerifiedAt: null,
    subscriptionUpdatedAt: null,
    phoneRegisteredAt: null,
    lastWebhookAt: input.before?.lastWebhookAt ?? null,
    lastSuccessfulOutboundAt: input.before?.lastSuccessfulOutboundAt ?? null,
    lastErrorCode: null,
    lastErrorAt: null,
    disconnectedAt: null,
    ...input.sealed,
    verifyTokenHash: input.verifyTokenHash,
    createdAt: input.before?.createdAt ?? input.at,
    updatedAt: input.at,
  });
}
export const whatsAppClaimSchema = z.object({
  clinicId: z.uuid(),
  connectionId: z.uuid(),
  kind: z.enum(['phone', 'verify']),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export const whatsAppLookupKey = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const connectionError = (
  status: number,
  code: string,
  message: string,
) => new BackendError(status, code, message);
export const connectionInconsistent = () =>
  connectionError(
    503,
    'WHATSAPP_CONNECTION_INCONSISTENT',
    'WhatsApp connection records are inconsistent.',
  );
export const connectionNotConfigured = () =>
  connectionError(
    409,
    'WHATSAPP_CONNECTION_NOT_CONFIGURED',
    'Save the WhatsApp connection first.',
  );
export const connectionChanged = () =>
  connectionError(
    409,
    'WHATSAPP_CONNECTION_CHANGED',
    'The WhatsApp connection changed. Refresh and try again.',
  );
export const connectionInvalid = () =>
  connectionError(
    400,
    'INVALID_WHATSAPP_CONNECTION_INPUT',
    'WhatsApp connection data is invalid.',
  );
export const validationFailed = () =>
  connectionError(
    409,
    'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
    'Meta could not validate the credential, WABA and phone number.',
  );
