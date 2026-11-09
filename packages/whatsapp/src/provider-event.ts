import { z } from 'zod';

import type { ProviderEvent } from './messaging-provider.js';

const inboundContentSchema = z.discriminatedUnion('type', [
  z.object({ text: z.string(), type: z.literal('TEXT') }),
  z.object({
    id: z.string(),
    title: z.string(),
    type: z.literal('BUTTON_REPLY'),
  }),
  z.object({
    description: z.string().optional(),
    id: z.string(),
    title: z.string(),
    type: z.literal('LIST_REPLY'),
  }),
  z.object({
    address: z.string().optional(),
    latitude: z.number(),
    longitude: z.number(),
    name: z.string().optional(),
    type: z.literal('LOCATION'),
  }),
  z.object({
    caption: z.string().optional(),
    mediaId: z.string(),
    type: z.enum(['IMAGE', 'AUDIO']),
  }),
  z.object({
    caption: z.string().optional(),
    filename: z.string().optional(),
    mediaId: z.string(),
    type: z.literal('DOCUMENT'),
  }),
  z.object({ providerType: z.string(), type: z.literal('UNSUPPORTED') }),
]);

export const providerEventSchema = z.discriminatedUnion('type', [
  z.object({
    content: inboundContentSchema,
    fromE164: z.string(),
    occurredAt: z.iso.datetime({ offset: true }),
    phoneNumberId: z.string(),
    providerEventId: z.string(),
    type: z.literal('INBOUND_MESSAGE'),
  }),
  z.object({
    clientCorrelationId: z.uuid().optional(),
    failure: z
      .object({
        code: z.string(),
        message: z.string().optional(),
        title: z.string().optional(),
      })
      .optional(),
    occurredAt: z.iso.datetime({ offset: true }),
    phoneNumberId: z.string(),
    providerEventId: z.string(),
    providerMessageId: z.string(),
    recipientE164: z.string(),
    status: z.enum(['DELIVERED', 'FAILED', 'READ', 'SENT']),
    type: z.literal('MESSAGE_STATUS'),
  }),
]);

export function parseStoredProviderEvent(value: unknown): ProviderEvent {
  return providerEventSchema.parse(value) as ProviderEvent;
}

export function serializeProviderEvent(
  event: ProviderEvent,
): Record<string, unknown> {
  return providerEventSchema.parse(event);
}
