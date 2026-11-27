'use client';

import { MaterialAnchor } from '../ui/material-controls';
import { MaterialButton, MaterialCard } from '../ui/material-controls';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, CircleAlert, LoaderCircle, Mic } from 'lucide-react';

import {
  conversationMessageText,
  type ConversationMessage,
  type ConversationTemplateOption,
} from '@clinic/contracts';

import { formatClinicTime } from '../../lib/clinic-format';
import { humanizeTemplateName, isNearThreadBottom } from './inbox-runtime';

export function InboxMessageThread({
  clinicTimezone,
  conversationId,
  hasEarlierMessages,
  loadingEarlier,
  messages,
  onLoadEarlier,
  templates,
}: {
  clinicTimezone: string;
  conversationId: string;
  hasEarlierMessages: boolean;
  loadingEarlier: boolean;
  messages: ConversationMessage[];
  onLoadEarlier: () => Promise<void>;
  templates: ConversationTemplateOption[];
}) {
  const container = useRef<HTMLDivElement>(null);
  const previousConversationId = useRef('');
  const stayAtLatest = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const latestMessageId = messages.at(-1)?.id ?? '';

  useLayoutEffect(() => {
    const element = container.current;
    if (element === null) return;
    const conversationChanged =
      previousConversationId.current !== conversationId;
    if (conversationChanged || stayAtLatest.current) {
      element.scrollTop = element.scrollHeight;
      stayAtLatest.current = true;
      setShowJumpToLatest(false);
    }
    previousConversationId.current = conversationId;
  }, [conversationId, latestMessageId]);

  function updateScrollState(): void {
    const element = container.current;
    if (element === null) return;
    const nearBottom = isNearThreadBottom(element);
    stayAtLatest.current = nearBottom;
    setShowJumpToLatest(!nearBottom);
  }

  function jumpToLatest(): void {
    const element = container.current;
    if (element === null) return;
    element.scrollTop = element.scrollHeight;
    stayAtLatest.current = true;
    setShowJumpToLatest(false);
  }

  async function loadEarlier(): Promise<void> {
    const element = container.current;
    const previousHeight = element?.scrollHeight ?? 0;
    const previousTop = element?.scrollTop ?? 0;
    stayAtLatest.current = false;
    await onLoadEarlier();
    requestAnimationFrame(() => {
      if (element === null) return;
      const addedHeight = Math.max(0, element.scrollHeight - previousHeight);
      element.scrollTop = previousTop + addedHeight;
      updateScrollState();
    });
  }

  return (
    <div className="inbox-v2-message-area">
      <div
        aria-label="Conversation messages"
        aria-live="polite"
        aria-relevant="additions"
        className="inbox-v2-message-thread"
        ref={container}
        role="log"
        tabIndex={0}
        onScroll={updateScrollState}
      >
        {hasEarlierMessages && messages.length > 0 && (
          <div className="inbox-v2-history-control">
            <MaterialButton
              className="plain-button inbox-v2-history-button"
              disabled={loadingEarlier}
              onClick={() => void loadEarlier()}
              type="button"
            >
              {loadingEarlier && (
                <LoaderCircle aria-hidden="true" className="spin" size={14} />
              )}
              {loadingEarlier
                ? 'Loading earlier messages…'
                : 'Load earlier messages'}
            </MaterialButton>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="inbox-v2-thread-empty">
            <strong>No messages yet</strong>
            <span>The conversation will appear here when messages arrive.</span>
          </div>
        ) : (
          messages.map((message) => (
            <MessageBubble
              clinicTimezone={clinicTimezone}
              key={message.id}
              message={message}
              templates={templates}
            />
          ))
        )}
      </div>
      {showJumpToLatest && (
        <MaterialButton
          className="inbox-v2-jump-latest"
          onClick={jumpToLatest}
          type="button"
        >
          <ArrowDown aria-hidden="true" size={15} /> Latest message
        </MaterialButton>
      )}
    </div>
  );
}

function MessageBubble({
  clinicTimezone,
  message,
  templates,
}: {
  clinicTimezone: string;
  message: ConversationMessage;
  templates: ConversationTemplateOption[];
}) {
  const outbound = message.direction === 'OUTBOUND';
  const uncertain =
    outbound &&
    message.status === 'QUEUED' &&
    message.failureCode === 'OUTBOUND_DELIVERY_UNCERTAIN';
  const body = displayMessageText(message, templates);

  return (
    <MaterialCard
      className={`inbox-v2-message-bubble ${outbound ? `outbound ${message.senderType === 'BOT' ? 'bot-reply' : 'human-reply'}` : 'inbound'}`}
    >
      {message.messageType === 'AUDIO' ? (
        <div className="inbox-v2-audio-message">
          <span className="inbox-v2-audio-icon">
            <Mic aria-hidden="true" size={16} />
          </span>
          <div className="inbox-v2-audio-content">
            <strong>Voice note</strong>
            <span className="inbox-v2-audio-caption">
              {body || 'Audio message'}
            </span>
          </div>
        </div>
      ) : (
        <p>{body}</p>
      )}
      <MessageMetadata message={message} />
      <div className="inbox-v2-message-footer">
        <span>{formatClinicTime(message.createdAt, clinicTimezone)}</span>
        {outbound && (
          <span
            className={`inbox-v2-delivery delivery-${uncertain ? 'uncertain' : message.status.toLowerCase()}`}
          >
            {uncertain
              ? 'Delivery uncertain'
              : deliveryStatusLabel(message.status)}
          </span>
        )}
        {message.sentByUser !== null && <span>{message.sentByUser.name}</span>}
      </div>
      {(message.status === 'FAILED' || uncertain) && (
        <div className="inbox-v2-message-failure" role="status">
          <CircleAlert aria-hidden="true" size={14} />
          <span>{friendlyDeliveryError(message)}</span>
        </div>
      )}
    </MaterialCard>
  );
}

function displayMessageText(
  message: ConversationMessage,
  templates: ConversationTemplateOption[],
): string {
  if (message.messageType === 'TEMPLATE') {
    const payload = asRecord(message.structuredPayload);
    const templateName =
      payload === null ? null : stringValue(payload.templateName);
    const languageCode =
      payload === null ? null : stringValue(payload.languageCode);
    if (templateName !== null) {
      const matchingTemplate = templates.find(
        (template) =>
          template.name === templateName &&
          (languageCode === null || template.languageCode === languageCode),
      );
      if (matchingTemplate !== undefined) return matchingTemplate.preview;
    }
  }
  return conversationMessageText(message) ?? messageTypeLabel(message);
}

function MessageMetadata({ message }: { message: ConversationMessage }) {
  const payload = asRecord(message.structuredPayload);
  if (payload === null) return null;

  if (message.messageType === 'TEMPLATE') {
    const templateName = stringValue(payload.templateName);
    const languageCode = stringValue(payload.languageCode);
    return (
      <span className="inbox-v2-message-metadata">
        Approved starting message
        {templateName === null
          ? ''
          : ` · ${humanizeTemplateName(templateName)}`}
        {languageCode === null ? '' : ` · ${languageCode}`}
      </span>
    );
  }
  if (message.messageType === 'DOCUMENT') {
    const filename = stringValue(payload.filename);
    return filename === null ? null : (
      <span className="inbox-v2-message-metadata">File: {filename}</span>
    );
  }
  if (message.messageType === 'IMAGE') {
    const caption = stringValue(payload.caption);
    return caption === null ? null : (
      <span className="inbox-v2-message-metadata">Caption: {caption}</span>
    );
  }
  if (message.messageType === 'LOCATION') {
    const latitude = numberValue(payload.latitude);
    const longitude = numberValue(payload.longitude);
    if (latitude === null || longitude === null) return null;
    return (
      <MaterialAnchor
        className="inbox-v2-message-metadata inbox-v2-message-link"
        href={`https://www.openstreetmap.org/?mlat=${String(latitude)}&mlon=${String(longitude)}#map=16/${String(latitude)}/${String(longitude)}`}
        rel="noreferrer"
        target="_blank"
      >
        Open shared location
      </MaterialAnchor>
    );
  }
  if (message.messageType === 'UNSUPPORTED') {
    return (
      <span className="inbox-v2-message-metadata">
        This WhatsApp message type is not supported yet.
      </span>
    );
  }
  return null;
}

function deliveryStatusLabel(status: ConversationMessage['status']): string {
  const labels: Record<ConversationMessage['status'], string> = {
    DELIVERED: 'Delivered',
    FAILED: 'Failed',
    QUEUED: 'Sending…',
    READ: 'Read',
    RECEIVED: 'Received',
    SENT: 'Sent',
  };
  return labels[status];
}

function messageTypeLabel(message: ConversationMessage): string {
  const labels: Record<ConversationMessage['messageType'], string> = {
    AUDIO: 'Audio message',
    DOCUMENT: 'Document',
    IMAGE: 'Image',
    INTERACTIVE: 'WhatsApp selection',
    LOCATION: 'Shared location',
    TEMPLATE: 'Starting message',
    TEXT: 'Message',
    UNSUPPORTED: 'Unsupported WhatsApp message',
  };
  return labels[message.messageType];
}

function friendlyDeliveryError(message: ConversationMessage): string {
  if (message.failureCode === 'OUTBOUND_DELIVERY_UNCERTAIN') {
    return 'WhatsApp may have accepted this message. Automatic resend is paused while delivery is checked.';
  }
  if (
    message.failureCode === '190' ||
    message.failureCode === 'PROVIDER_AUTHENTICATION_FAILED'
  ) {
    return 'WhatsApp needs attention. Ask the business owner to check the connection.';
  }
  if (message.failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE') {
    return 'The message could not be queued. Try again in a moment.';
  }
  if (message.failureCode === 'OUTBOUND_RETRY_EXHAUSTED') {
    return 'WhatsApp could not send this message after several attempts.';
  }
  if (
    message.failureCode?.startsWith('131') === true ||
    message.failureCode === 'PROVIDER_REQUEST_INVALID'
  ) {
    return 'WhatsApp rejected this message. Check the customer phone number and try again.';
  }
  return message.failureMessage ?? 'WhatsApp could not deliver this message.';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
