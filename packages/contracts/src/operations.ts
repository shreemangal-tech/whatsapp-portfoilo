import { z } from 'zod';

export const operationalFailureQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const operationalMessageFailureSchema = z.object({
  code: z.string().nullable(),
  conversationId: z.uuid(),
  createdAt: z.iso.datetime(),
  id: z.uuid(),
  patientName: z.string().nullable(),
});

export const operationalWebhookFailureSchema = z.object({
  code: z.string().nullable(),
  id: z.uuid(),
  receivedAt: z.iso.datetime(),
  retryCount: z.number().int().nonnegative(),
});

export const operationalReminderFailureSchema = z.object({
  appointmentReference: z.string(),
  code: z.string().nullable(),
  id: z.uuid(),
  reminderType: z.string(),
  scheduledFor: z.iso.datetime(),
});

export const operationalFailuresSchema = z.object({
  messages: z.array(operationalMessageFailureSchema),
  reminders: z.array(operationalReminderFailureSchema),
  webhooks: z.array(operationalWebhookFailureSchema),
});

export const operationalReplayResultSchema = z.object({
  id: z.uuid(),
  status: z.literal('QUEUED'),
});

export const payloadRetentionResultSchema = z.object({
  messagePayloadsRedacted: z.number().int().nonnegative(),
  webhookPayloadsRedacted: z.number().int().nonnegative(),
});

export type OperationalFailures = z.infer<typeof operationalFailuresSchema>;
export type OperationalReplayResult = z.infer<
  typeof operationalReplayResultSchema
>;
export type PayloadRetentionResult = z.infer<
  typeof payloadRetentionResultSchema
>;
