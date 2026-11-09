import { z } from 'zod';

export const webhookProcessingStatusSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  processingStatus: z.enum([
    'RECEIVED',
    'PROCESSING',
    'PROCESSED',
    'SUPPRESSED',
    'FAILED',
  ]),
  attempts: z.number().int().nonnegative(),
  retryable: z.boolean(),
  failureCode: z.string().nullable(),
  manualRetryAllowed: z.boolean(),
  processedAt: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime(),
  conversationId: z.uuid().nullable(),
  messageId: z.uuid().nullable(),
  automationDisposition: z.enum(['NOT_APPLICABLE', 'PENDING', 'SUPPRESSED']),
  automationBlockedReason: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});
