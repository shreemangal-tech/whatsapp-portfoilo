import { z } from 'zod';
import { providerEventSchema } from '@clinic/whatsapp';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const webhookMetadataSchema = z.object({
  id: digest,
  provider: z.literal('META'),
  appId: z.string().regex(/^\d{1,32}$/),
  eventKey: z.string().min(1).max(512),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
  clinicId: z.uuid(),
  connectionId: z.uuid(),
  connectionRevision: z.uuid(),
  payloadHash: digest,
  payloadJson: z.unknown().nullable(),
  processingStatus: z.enum([
    'RECEIVED',
    'PROCESSING',
    'SUPPRESSED',
    'PROCESSED',
    'FAILED',
  ]),
  suppressionReason: z
    .enum([
      'CLINIC_INACTIVE',
      'CONNECTION_DISABLED',
      'CONNECTION_CHANGED',
      'APP_CHANGED',
      'PATIENT_DELETED',
      'MESSAGE_PURGED',
    ])
    .nullable(),
  workPending: z.boolean(),
  attempts: z.number().int().nonnegative(),
  nextAttemptAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  leaseId: z.uuid().nullable().default(null),
  leaseUntil: z.iso.datetime().nullable().default(null),
  failureCode: z.string().nullable().default(null),
  processedAt: z.iso.datetime().nullable().default(null),
  conversationId: z.uuid().nullable().default(null),
  messageId: z.uuid().nullable().default(null),
  automationDisposition: z
    .enum(['NOT_APPLICABLE', 'PENDING', 'SUPPRESSED'])
    .default('NOT_APPLICABLE'),
  automationBlockedReason: z.string().nullable().default(null),
  retryBudget: z.number().int().positive().default(5),
  terminalFailure: z.boolean().default(false),
  processingLane: digest.nullable().default(null),
  deliveryRouteKey: digest.nullable().default(null),
  routingVerified: z.boolean().default(true),
});
export const webhookRecordSchema = webhookMetadataSchema.extend({
  payloadJson: providerEventSchema.nullable(),
});
export type NativeWebhookRecord = z.infer<typeof webhookMetadataSchema>;
export const callbackStateSchema = z.object({
  appId: z.string().regex(/^\d{1,32}$/),
  callbackVerifiedAt: z.iso.datetime(),
});
export const callbackJobSchema = callbackStateSchema.extend({
  revision: z.uuid(),
  cursor: z.string().nullable(),
  workPending: z.boolean(),
  updatedCount: z.number().int().nonnegative(),
  nextAttemptAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export interface NativeWebhookConfig {
  appId: string;
  appSecret: string;
  verifyToken?: string;
}
export function firebaseWebhookConfig(
  env: NodeJS.ProcessEnv,
): NativeWebhookConfig | null {
  if (
    ![
      env.FIREBASE_META_WEBHOOK_APP_ID,
      env.FIREBASE_META_WEBHOOK_APP_SECRET,
      env.FIREBASE_META_WEBHOOK_VERIFY_TOKEN,
    ].some((v) => v !== undefined)
  )
    return null;
  const result = z
    .object({
      appId: z.string().regex(/^\d{1,32}$/),
      appSecret: z.string().min(16).max(512),
      verifyToken: z.string().min(16).max(512).optional(),
    })
    .safeParse({
      appId: env.FIREBASE_META_WEBHOOK_APP_ID,
      appSecret: env.FIREBASE_META_WEBHOOK_APP_SECRET,
      verifyToken: env.FIREBASE_META_WEBHOOK_VERIFY_TOKEN,
    });
  if (
    !result.success ||
    (env.META_APP_ID !== undefined && env.META_APP_ID !== result.data.appId) ||
    (env.META_APP_SECRET !== undefined &&
      env.META_APP_SECRET !== result.data.appSecret)
  )
    throw new Error('WHATSAPP_WEBHOOK_CONFIGURATION_INVALID');
  return {
    appId: result.data.appId,
    appSecret: result.data.appSecret,
    ...(result.data.verifyToken === undefined
      ? {}
      : { verifyToken: result.data.verifyToken }),
  };
}
