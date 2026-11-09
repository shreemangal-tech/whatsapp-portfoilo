import type {
  ProviderEvent,
  ProviderInboundContent,
} from './messaging-provider.js';
import { z } from 'zod';

const correlationIdSchema = z.uuid();

export function parseMetaWebhook(payload: unknown): ProviderEvent[] {
  const root = record(payload);
  if (root?.object !== 'whatsapp_business_account') return [];
  const events: ProviderEvent[] = [];
  for (const entry of array(root.entry)) {
    for (const change of array(record(entry)?.changes)) {
      const changeRecord = record(change);
      if (changeRecord?.field !== 'messages') continue;
      const value = record(changeRecord.value);
      const phoneNumberId = string(record(value?.metadata)?.phone_number_id);
      if (value === undefined || phoneNumberId === undefined) continue;
      events.push(
        ...parseMessages(value.messages, phoneNumberId),
        ...parseStatuses(value.statuses, phoneNumberId),
      );
    }
  }
  return events;
}

function parseMessages(value: unknown, phoneNumberId: string): ProviderEvent[] {
  const events: ProviderEvent[] = [];
  for (const item of array(value)) {
    const message = record(item);
    const providerEventId = string(message?.id);
    const fromE164 = e164(message?.from);
    const occurredAt = timestamp(message?.timestamp);
    const providerType = string(message?.type);
    if (
      message === undefined ||
      providerEventId === undefined ||
      fromE164 === undefined ||
      occurredAt === undefined ||
      providerType === undefined
    ) {
      continue;
    }
    events.push({
      content: inboundContent(message, providerType),
      fromE164,
      occurredAt,
      phoneNumberId,
      providerEventId,
      type: 'INBOUND_MESSAGE',
    });
  }
  return events;
}

function parseStatuses(value: unknown, phoneNumberId: string): ProviderEvent[] {
  const events: ProviderEvent[] = [];
  for (const item of array(value)) {
    const statusRecord = record(item);
    const providerMessageId = string(statusRecord?.id);
    const recipientE164 = e164(statusRecord?.recipient_id);
    const occurredAt = timestamp(statusRecord?.timestamp);
    const providerStatus = string(statusRecord?.status)?.toUpperCase();
    const status = statusValue(providerStatus);
    if (
      statusRecord === undefined ||
      providerMessageId === undefined ||
      recipientE164 === undefined ||
      occurredAt === undefined ||
      status === undefined
    ) {
      continue;
    }
    const error = record(array(statusRecord.errors).at(0));
    const errorCode = error?.code;
    const errorMessage = string(error?.message);
    const errorTitle = string(error?.title);
    const rawCorrelationId = string(statusRecord.biz_opaque_callback_data);
    const parsedCorrelationId = correlationIdSchema.safeParse(rawCorrelationId);
    const clientCorrelationId = parsedCorrelationId.success
      ? parsedCorrelationId.data
      : undefined;
    const failure =
      status !== 'FAILED' ||
      (typeof errorCode !== 'number' && typeof errorCode !== 'string')
        ? undefined
        : {
            code: String(errorCode),
            ...(errorMessage === undefined ? {} : { message: errorMessage }),
            ...(errorTitle === undefined ? {} : { title: errorTitle }),
          };
    events.push({
      ...(clientCorrelationId === undefined ? {} : { clientCorrelationId }),
      ...(failure === undefined ? {} : { failure }),
      occurredAt,
      phoneNumberId,
      providerEventId: `${providerMessageId}:${status}:${occurredAt}`,
      providerMessageId,
      recipientE164,
      status,
      type: 'MESSAGE_STATUS',
    });
  }
  return events;
}

function inboundContent(
  message: Record<string, unknown>,
  providerType: string,
): ProviderInboundContent {
  if (providerType === 'text') {
    const body = string(record(message.text)?.body);
    if (body !== undefined) return { text: body, type: 'TEXT' };
  }
  if (providerType === 'interactive') {
    const interactive = record(message.interactive);
    const interactiveType = string(interactive?.type);
    if (interactiveType === 'button_reply') {
      const reply = record(interactive?.button_reply);
      const id = string(reply?.id);
      const title = string(reply?.title);
      if (id !== undefined && title !== undefined) {
        return { id, title, type: 'BUTTON_REPLY' };
      }
    }
    if (interactiveType === 'list_reply') {
      const reply = record(interactive?.list_reply);
      const id = string(reply?.id);
      const title = string(reply?.title);
      const description = string(reply?.description);
      if (id !== undefined && title !== undefined) {
        return {
          ...(description === undefined ? {} : { description }),
          id,
          title,
          type: 'LIST_REPLY',
        };
      }
    }
  }
  if (providerType === 'location') {
    const location = record(message.location);
    const latitude = number(location?.latitude);
    const longitude = number(location?.longitude);
    if (latitude !== undefined && longitude !== undefined) {
      const address = string(location?.address);
      const name = string(location?.name);
      return {
        ...(address === undefined ? {} : { address }),
        latitude,
        longitude,
        ...(name === undefined ? {} : { name }),
        type: 'LOCATION',
      };
    }
  }
  if (
    providerType === 'image' ||
    providerType === 'audio' ||
    providerType === 'document'
  ) {
    const media = record(message[providerType]);
    const mediaId = string(media?.id);
    if (mediaId !== undefined) {
      const caption = string(media?.caption);
      if (providerType === 'document') {
        const filename = string(media?.filename);
        return {
          ...(caption === undefined ? {} : { caption }),
          ...(filename === undefined ? {} : { filename }),
          mediaId,
          type: 'DOCUMENT',
        };
      }
      return {
        ...(caption === undefined ? {} : { caption }),
        mediaId,
        type: providerType === 'image' ? 'IMAGE' : 'AUDIO',
      };
    }
  }
  return { providerType, type: 'UNSUPPORTED' };
}

function statusValue(
  value: string | undefined,
): 'DELIVERED' | 'FAILED' | 'READ' | 'SENT' | undefined {
  return value === 'SENT' ||
    value === 'DELIVERED' ||
    value === 'READ' ||
    value === 'FAILED'
    ? value
    : undefined;
}

function timestamp(value: unknown): string | undefined {
  const seconds = Number(string(value));
  if (!Number.isSafeInteger(seconds) || seconds < 0) return undefined;
  const date = new Date(seconds * 1_000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function e164(value: unknown): string | undefined {
  const raw = string(value)?.replace(/^\+/, '');
  return raw !== undefined && /^[1-9]\d{6,14}$/.test(raw)
    ? `+${raw}`
    : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}
