import { createHash } from 'node:crypto';
import { z } from 'zod';
import { whatsappSignupStatusSchema } from '@clinic/contracts';
import { firebaseUidSchema } from '../identity/identity-record.js';

export const signupRecordSchema = whatsappSignupStatusSchema
  .omit({ retryable: true })
  .extend({
    clinicId: z.uuid(),
    stateHash: z.string().regex(/^[a-f0-9]{64}$/),
    configHash: z.string().regex(/^[a-f0-9]{64}$/),
    actor: z.object({
      uid: firebaseUidSchema,
      userId: z.uuid(),
      sessionId: z.uuid(),
      issuedAt: z.number().int().nonnegative(),
    }),
    expectedConnectionId: z.uuid().nullable(),
    expectedRevision: z.uuid().nullable(),
    finishedRevision: z.uuid().nullable(),
    requestHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    wabaId: z
      .string()
      .regex(/^\d{1,32}$/)
      .nullable(),
    phoneNumberId: z
      .string()
      .regex(/^\d{1,32}$/)
      .nullable(),
    credentials: z
      .object({
        accessTokenCiphertext: z.string(),
        verifyTokenCiphertext: z.string(),
        registrationPinCiphertext: z.string().nullable(),
        tokenKeyVersion: z.number().int().positive(),
      })
      .nullable(),
    leaseId: z.uuid().nullable(),
    leaseUntil: z.iso.datetime().nullable(),
    workPending: z.boolean(),
    nextAttemptAt: z.iso.datetime(),
    attempts: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
  });
export type SignupRecord = z.infer<typeof signupRecordSchema>;
export const signupDigest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const signupResult = (row: SignupRecord) =>
  whatsappSignupStatusSchema.parse({
    ...row,
    retryable: ![
      'FAILED',
      'SUPERSEDED',
      'EXCHANGE_UNCERTAIN',
      'SUCCEEDED',
    ].includes(row.status),
  });
export interface EmbeddedSignupConfig {
  appId: string;
  configId: string;
  graphApiVersion: string;
  redirectUri: string;
  appSecret: string;
}
export const signupConfigHash = (config: EmbeddedSignupConfig) =>
  signupDigest(
    JSON.stringify([
      config.appId,
      config.configId,
      config.graphApiVersion,
      config.redirectUri,
      config.appSecret,
    ]),
  );
export function firebaseEmbeddedSignupConfig(
  env: NodeJS.ProcessEnv,
): EmbeddedSignupConfig | null {
  if (
    ![
      env.META_APP_ID,
      env.META_EMBEDDED_SIGNUP_CONFIG_ID,
      env.META_EMBEDDED_SIGNUP_REDIRECT_URI,
    ].some((value) => value !== undefined)
  )
    return null;
  const result = z
    .object({
      appId: z.string().regex(/^\d{1,32}$/),
      configId: z.string().regex(/^\d{1,32}$/),
      graphApiVersion: z.string().regex(/^v\d+\.\d+$/),
      redirectUri: z.url(),
      appSecret: z.string().min(16).max(512),
    })
    .safeParse({
      appId: env.META_APP_ID,
      configId: env.META_EMBEDDED_SIGNUP_CONFIG_ID,
      graphApiVersion: env.WHATSAPP_GRAPH_API_VERSION,
      redirectUri: env.META_EMBEDDED_SIGNUP_REDIRECT_URI,
      appSecret: env.META_APP_SECRET,
    });
  if (!result.success) throw new Error('EMBEDDED_SIGNUP_CONFIGURATION_INVALID');
  const url = new URL(result.data.redirectUri);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw new Error('EMBEDDED_SIGNUP_CONFIGURATION_INVALID');
  return result.data;
}
