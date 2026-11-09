import type { ConversationMessage } from './conversation.js';

type DisplayMessage = Pick<
  ConversationMessage,
  'messageType' | 'structuredPayload' | 'textBody'
>;

export function conversationMessageText(
  message: DisplayMessage,
): string | null {
  const savedText = nonEmptyString(message.textBody);
  if (savedText !== null) return savedText;

  const payload = record(message.structuredPayload);
  if (payload === null) return null;
  const payloadType = nonEmptyString(payload.type);

  if (message.messageType === 'INTERACTIVE') {
    if (payloadType === 'BUTTON_REPLY' || payloadType === 'LIST_REPLY') {
      const title = nonEmptyString(payload.title);
      return title === null ? null : `Selected: ${title}`;
    }
    if (payloadType === 'INTERACTIVE') {
      return nonEmptyString(payload.body);
    }
  }

  if (message.messageType === 'TEMPLATE') {
    const templateName = nonEmptyString(payload.templateName);
    if (templateName === null) return null;
    const languageCode = nonEmptyString(payload.languageCode);
    return languageCode === null
      ? `Template: ${templateName}`
      : `Template: ${templateName} · ${languageCode}`;
  }

  if (message.messageType === 'DOCUMENT') {
    return nonEmptyString(payload.caption) ?? nonEmptyString(payload.filename);
  }
  if (message.messageType === 'IMAGE' || message.messageType === 'AUDIO') {
    return nonEmptyString(payload.caption);
  }
  if (message.messageType === 'LOCATION') {
    return (
      nonEmptyString(payload.name) ??
      nonEmptyString(payload.address) ??
      'Shared a location'
    );
  }

  return null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
