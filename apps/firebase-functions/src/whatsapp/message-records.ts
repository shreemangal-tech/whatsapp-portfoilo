import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Timestamp } from 'firebase-admin/firestore';
import {
  conversationActionResultSchema,
  conversationMessageSchema,
  conversationContextSchema,
  createPatientSchema,
} from '@clinic/contracts';

export const nativeConversationSchema = conversationActionResultSchema.extend({
  patientId: z.uuid(),
  whatsappPhoneNumberId: z.string().regex(/^\d{1,32}$/),
  revision: z.uuid(),
  automationEpoch: z.uuid().nullable().default(null),
  botContextJson: conversationContextSchema,
  lastInboundAt: z.iso.datetime().nullable(),
  lastOutboundAt: z.iso.datetime().nullable(),
  lastMessageAt: z.iso.datetime().nullable(),
  lastMessageId: z.uuid().nullable(),
  lastMessageCreatedAt: z.iso.datetime().nullable(),
  unreadCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type NativeConversation = z.infer<typeof nativeConversationSchema>;
export const nativeMessageSchema = conversationMessageSchema
  .omit({ sentByUser: true })
  .extend({
    clinicId: z.uuid(),
    connectionId: z.uuid(),
    providerAppId: z.string().regex(/^\d{1,32}$/),
    phoneNumberId: z.string().regex(/^\d{1,32}$/),
    peerE164: createPatientSchema.shape.whatsappE164,
    sentByUserId: z.uuid().nullable(),
    outboundJobId: z.uuid().nullable().default(null),
    providerPayloadJson: z.unknown().nullable(),
    outboundSendState: z.enum([
      'NOT_STARTED',
      'SENDING',
      'ACKNOWLEDGED',
      'REJECTED',
      'UNCERTAIN',
    ]),
    outboundSendAttempts: z.number().int().nonnegative(),
    outboundSendStartedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
  });
export type NativeMessage = z.infer<typeof nativeMessageSchema>;
export const conversationClaimSchema = z.object({
  clinicId: z.uuid(),
  patientId: z.uuid(),
  phoneNumberId: z.string(),
  conversationId: z.uuid(),
});
export const messageProviderClaimSchema = z.object({
  clinicId: z.uuid(),
  messageId: z.uuid(),
  conversationId: z.uuid(),
  connectionId: z.uuid(),
  phoneNumberId: z.string(),
  direction: z.enum(['INBOUND', 'OUTBOUND']),
});
export const scopedMessageKey = (...values: string[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
export const processingLaneSchema = z.object({
  clinicId: z.uuid(),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
  ownerEventId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
});
export const automationJobSchema = z.object({
  processingAttempts: z.number().int().min(0).max(10).default(0),
  failureCode: z.string().nullable().default(null),
  id: z.string().regex(/^[a-f0-9]{64}$/),
  clinicId: z.uuid(),
  connectionId: z.uuid(),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  responseMessageId: z.uuid().nullable().default(null),
  observedConversationRevision: z.uuid(),
  status: z.enum([
    'PENDING',
    'PROCESSING',
    'PROCESSED',
    'SUPPRESSED',
    'FAILED',
  ]),
  workPending: z.boolean(),
  nextAttemptAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  queueVersion: z.union([z.literal(0), z.literal(1)]).default(0),
  queuedAt: z.instanceof(Timestamp).optional(),
  automationEpoch: z.uuid().nullable().optional(),
});
export class MessageProjectionError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
  ) {
    super(code);
  }
}
export const messageDataInvalid = () =>
  new MessageProjectionError('WEBHOOK_DATA_INCONSISTENT');
