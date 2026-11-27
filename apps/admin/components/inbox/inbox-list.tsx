'use client';

import { MaterialButton } from '../ui/material-controls';
import { useEffect, useRef } from 'react';
import {
  CircleAlert,
  LoaderCircle,
  MessageCircleMore,
  UserRoundCheck,
} from 'lucide-react';

import type {
  ConversationMessage,
  ConversationSummary,
} from '@clinic/contracts';
import { conversationMessageText } from '@clinic/contracts';

import type { ConversationCollection } from './inbox-types';
import {
  conversationStateLabel,
  handoffWaitLabel,
  isHandoffOverdue,
  relativeConversationTime,
} from './inbox-runtime';

export function InboxConversationList({
  collection,
  connectionReady,
  loadingMore,
  nowMs,
  onLoadMore,
  onOpenSettings,
  onSelect,
  onShowAll,
  portfolio = false,
  selectedId,
  viewFiltered,
}: {
  collection: ConversationCollection;
  connectionReady?: boolean | null;
  loadingMore: boolean;
  nowMs: number;
  onLoadMore: () => void;
  onOpenSettings?: () => void;
  onSelect: (id: string) => void;
  onShowAll: () => void;
  portfolio?: boolean;
  selectedId: string;
  viewFiltered: boolean;
}) {
  const loadMoreTarget = useRef<HTMLDivElement>(null);
  const loadRequested = useRef(false);

  useEffect(() => {
    if (!loadingMore) loadRequested.current = false;
  }, [loadingMore]);

  useEffect(() => {
    if (
      collection.status !== 'ready' ||
      !collection.hasMore ||
      loadingMore ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }
    const target = loadMoreTarget.current;
    if (target === null) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        if (loadRequested.current) return;
        loadRequested.current = true;
        onLoadMore();
      },
      { rootMargin: '180px 0px' },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [collection, loadingMore, onLoadMore]);

  if (collection.status === 'loading') {
    return (
      <aside className="inbox-v2-list" aria-label="Conversations">
        <div className="inbox-v2-list-header">
          <strong>Chats</strong>
          <span>Loading…</span>
        </div>
        <div className="inbox-v2-list-state" role="status">
          <span className="inbox-v2-skeleton-row" />
          <span className="inbox-v2-skeleton-row" />
          <span className="inbox-v2-skeleton-row" />
        </div>
      </aside>
    );
  }

  if (collection.status === 'error') {
    return (
      <aside className="inbox-v2-list" aria-label="Conversations">
        <div className="inbox-v2-list-header">
          <strong>Chats</strong>
        </div>
        <div className="inbox-v2-list-state inbox-v2-list-error" role="alert">
          <CircleAlert aria-hidden="true" size={22} />
          <strong>Chats could not be loaded</strong>
          <p>{collection.message}</p>
        </div>
      </aside>
    );
  }

  return (
    <aside className="inbox-v2-list" aria-label="Conversations">
      <div className="inbox-v2-list-header">
        <strong>Chats</strong>
        <span>{collection.conversations.length}</span>
      </div>
      {collection.conversations.length === 0 ? (
        <div className="inbox-v2-list-state">
          <MessageCircleMore aria-hidden="true" size={26} />
          <strong>
            {viewFiltered
              ? 'No chats in this view'
              : connectionReady === false
                ? 'WhatsApp is not connected'
                : 'No conversations yet'}
          </strong>
          <p>
            {viewFiltered
              ? 'Nothing matches the current search or filter.'
              : connectionReady === false
                ? 'Connect WhatsApp before customers can send new chats.'
                : 'New WhatsApp conversations will appear here.'}
          </p>
          {!viewFiltered && connectionReady === false && onOpenSettings && (
            <MaterialButton type="button" onClick={onOpenSettings}>
              Connect WhatsApp
            </MaterialButton>
          )}
          {viewFiltered && (
            <MaterialButton
              className="plain-button inbox-v3-show-all"
              onClick={onShowAll}
              type="button"
            >
              Show all conversations
            </MaterialButton>
          )}
        </div>
      ) : (
        <div className="inbox-v2-conversation-list">
          {collection.conversations.map((conversation) => (
            <ConversationRow
              conversation={conversation}
              key={conversation.id}
              nowMs={nowMs}
              portfolio={portfolio}
              selected={conversation.id === selectedId}
              onSelect={() => {
                onSelect(conversation.id);
              }}
            />
          ))}
          {collection.hasMore && (
            <div
              className="inbox-v3-load-more"
              ref={loadMoreTarget}
              role="status"
            >
              {loadingMore ? (
                <>
                  <LoaderCircle aria-hidden="true" className="spin" size={15} />
                  Loading older chats…
                </>
              ) : (
                <MaterialButton
                  className="plain-button"
                  onClick={onLoadMore}
                  type="button"
                >
                  Load older chats
                </MaterialButton>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function ConversationRow({
  conversation,
  nowMs,
  onSelect,
  portfolio = false,
  selected,
}: {
  conversation: ConversationSummary;
  nowMs: number;
  onSelect: () => void;
  portfolio?: boolean;
  selected: boolean;
}) {
  const patientName =
    conversation.patient.name ?? conversation.patient.whatsappE164;
  const state = conversationStateLabel(conversation);
  const human = conversation.mode === 'HUMAN';
  const needsStaff = state === 'Needs staff';
  const waiting =
    portfolio && needsStaff
      ? handoffWaitLabel(conversation.handoffRequestedAt, nowMs)
      : null;

  return (
    <MaterialButton
      aria-current={selected ? 'true' : undefined}
      className={`inbox-v2-conversation-row${selected ? ' selected' : ''}`}
      onClick={onSelect}
      type="button"
    >
      <span className="inbox-v2-patient-avatar" aria-hidden="true">
        {contactInitials(patientName)}
      </span>
      <span className="inbox-v2-conversation-copy">
        <span className="inbox-v2-conversation-name-row">
          <strong>{patientName}</strong>
          <small>
            {relativeConversationTime(conversation.lastMessageAt, nowMs)}
          </small>
        </span>
        <span className="inbox-v2-preview">
          {messagePreview(conversation.lastMessage, portfolio)}
        </span>
        {(human || (!portfolio && conversation.assignedUser !== null)) && (
          <span className="inbox-v2-row-footer">
            {human && (
              <span
                className={`inbox-v2-state-chip ${
                  needsStaff ? 'needs-staff' : 'staff-handling'
                }`}
              >
                <UserRoundCheck aria-hidden="true" size={12} />
                {needsStaff
                  ? 'Needs reply'
                  : portfolio
                    ? 'Owner replies'
                    : 'Staff handling'}
              </span>
            )}
            {waiting && <small>{waiting}</small>}
            {portfolio &&
              needsStaff &&
              conversation.handoffReason === 'AI_FALLBACK' && (
                <small>AI could not answer</small>
              )}
            {portfolio && isHandoffOverdue(conversation, nowMs) && (
              <small>Response target passed</small>
            )}
            {!portfolio && conversation.assignedUser !== null && (
              <span className="inbox-v2-assigned-to">
                {conversation.assignedUser.name}
              </span>
            )}
          </span>
        )}
      </span>
      {conversation.unreadCount > 0 && (
        <span
          aria-label={`${String(conversation.unreadCount)} unread messages`}
          className="inbox-v2-unread-count"
        >
          {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
        </span>
      )}
    </MaterialButton>
  );
}

function contactInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '?';
  const words = cleaned.split(/\s+/).filter(Boolean);
  const first = words.at(0);
  if (!first) return '?';
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  const last = words.at(-1) ?? '';
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function messagePreview(
  message: ConversationMessage | null,
  portfolio: boolean,
): string {
  if (message === null) return 'No messages yet';
  const text = conversationMessageText(message) ?? messageTypeLabel(message);
  if (message.direction === 'INBOUND') return text;
  if (message.senderType === 'USER')
    return `${portfolio ? 'Owner' : 'Staff'}: ${text}`;
  if (message.senderType === 'BOT')
    return `${portfolio ? 'Automatic reply' : 'Bot'}: ${text}`;
  return text;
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
