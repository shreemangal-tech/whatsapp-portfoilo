import { z } from 'zod';

import { appointmentSchema } from './appointment.js';

export const conversationModeSchema = z.enum(['BOT', 'HUMAN']);
export const conversationHandoffReasonSchema = z.enum([
  'OWNER_REQUESTED',
  'INQUIRY_SUBMITTED',
  'BOOKING_CHANGE_HELP',
  'AI_FALLBACK',
  'MANUAL_TAKEOVER',
]);
export type ConversationHandoffReason = z.infer<
  typeof conversationHandoffReasonSchema
>;
export const conversationStatusSchema = z.enum(['OPEN', 'CLOSED']);

export const conversationListQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  mode: conversationModeSchema.optional(),
  status: conversationStatusSchema.optional(),
  search: z.string().trim().max(100).optional(),
  handoffOnly: z.enum(['true', 'false']).optional(),
});
export const conversationMessagesQuerySchema = z
  .strictObject({
    before: z.iso.datetime({ offset: true }).optional(),
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .refine(
    (query) => (query.before === undefined) === (query.beforeId === undefined),
    {
      message: 'Both message cursor fields are required together.',
    },
  );
export const assignConversationSchema = z.strictObject({
  userId: z.uuid().nullable().optional(),
});

export const conversationActionResultSchema = z.object({
  assignedUserId: z.uuid().nullable(),
  botState: z.string(),
  clinicId: z.uuid(),
  handoffRequestedAt: z.iso.datetime({ offset: true }).nullable(),
  handoffReason: conversationHandoffReasonSchema.nullable().optional(),
  handoffDueAt: z.iso.datetime({ offset: true }).nullable().optional(),
  takenOverAt: z.iso.datetime({ offset: true }).nullable(),
  takenOverByUserId: z.uuid().nullable(),
  id: z.uuid(),
  mode: conversationModeSchema,
  status: conversationStatusSchema,
});

export const queuedManualMessageSchema = z.object({
  id: z.uuid(),
  status: z.literal('QUEUED'),
});

export const manualConversationMessageSchema = z
  .object({
    text: z.string().trim().min(1).max(4096),
  })
  .strict();

export const outboundMessageStatusSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  status: z.enum([
    'PENDING',
    'DISPATCHING',
    'CONFIRMED',
    'SUCCEEDED',
    'FAILED',
    'UNCERTAIN',
  ]),
  attempts: z.number().int().nonnegative(),
  failureCode: z.string().nullable(),
  reviewRequired: z.boolean(),
  updatedAt: z.iso.datetime(),
});

export const conversationTemplateOptionSchema = z.object({
  approvalStatus: z.literal('APPROVED').default('APPROVED'),
  category: z.literal('UTILITY').default('UTILITY'),
  id: z.uuid(),
  languageCode: z.string().min(1),
  name: z.string().min(1),
  preview: z.string().min(1),
  provider: z.literal('META').default('META'),
  purpose: z.literal('PATIENT_CONTACT').default('PATIENT_CONTACT'),
});

export const sendConversationTemplateSchema = z.object({
  templateId: z.uuid(),
});

export const conversationMessageSchema = z.object({
  conversationId: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  direction: z.enum(['INBOUND', 'OUTBOUND']),
  failureCode: z.string().nullable(),
  failureMessage: z.string().nullable(),
  id: z.uuid(),
  messageType: z.enum([
    'TEXT',
    'INTERACTIVE',
    'TEMPLATE',
    'IMAGE',
    'DOCUMENT',
    'AUDIO',
    'LOCATION',
    'UNSUPPORTED',
  ]),
  providerMessageId: z.string().nullable(),
  senderType: z.enum(['PATIENT', 'BOT', 'USER', 'SYSTEM']),
  sentByUser: z.object({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  status: z.enum(['RECEIVED', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED']),
  structuredPayload: z.unknown().nullable(),
  textBody: z.string().nullable(),
});

export const conversationSummarySchema = z.object({
  assignedUser: z.object({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  botState: z.string(),
  clinicId: z.uuid(),
  handoffRequestedAt: z.iso.datetime({ offset: true }).nullable(),
  handoffReason: conversationHandoffReasonSchema.nullable().optional(),
  handoffDueAt: z.iso.datetime({ offset: true }).nullable().optional(),
  takenOverAt: z.iso.datetime({ offset: true }).nullable(),
  takenOverBy: z.object({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  id: z.uuid(),
  lastInboundAt: z.iso.datetime({ offset: true }).nullable(),
  lastMessage: conversationMessageSchema.nullable(),
  lastMessageAt: z.iso.datetime({ offset: true }).nullable(),
  lastOutboundAt: z.iso.datetime({ offset: true }).nullable(),
  mode: conversationModeSchema,
  patient: z.object({
    id: z.uuid(),
    name: z.string().nullable(),
    whatsappE164: z.string(),
  }),
  status: conversationStatusSchema,
  unreadCount: z.number().int().nonnegative(),
});

export const conversationDetailSchema = conversationSummarySchema.extend({
  upcomingAppointment: appointmentSchema.nullable(),
});

export const conversationLiveEventSchema = z.object({
  conversationId: z.uuid().optional(),
  occurredAt: z.iso.datetime({ offset: true }),
  type: z.enum(['CONVERSATION_UPDATED', 'MESSAGE_STATUS_UPDATED']),
});

export const conversationAssigneeSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
});

export type ConversationActionResult = z.infer<
  typeof conversationActionResultSchema
>;
export type ConversationAssignee = z.infer<typeof conversationAssigneeSchema>;
export type ConversationTemplateOption = z.infer<
  typeof conversationTemplateOptionSchema
>;
export type ConversationMode = z.infer<typeof conversationModeSchema>;
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;
export type ConversationLiveEvent = z.infer<typeof conversationLiveEventSchema>;
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;
export type QueuedManualMessage = z.infer<typeof queuedManualMessageSchema>;
export type SendConversationTemplate = z.infer<
  typeof sendConversationTemplateSchema
>;
