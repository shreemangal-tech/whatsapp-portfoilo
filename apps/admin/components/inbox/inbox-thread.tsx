'use client';

import {
  MaterialButton,
  MaterialSelect,
  MaterialTextarea,
} from '../ui/material-controls';
import type { KeyboardEvent, SyntheticEvent, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  CalendarClock,
  CircleAlert,
  LoaderCircle,
  MoreVertical,
  Send,
  ShieldCheck,
  UserRoundCheck,
} from 'lucide-react';

import type {
  ConversationHandoffReason,
  ConversationTemplateOption,
} from '@clinic/contracts';

import { appointmentDateTimeLabel } from '../../lib/appointment-view';
import { formatClinicDateTime } from '../../lib/clinic-format';
import { manualReplyWindow } from '../../lib/reply-window';
import {
  handoffWaitLabel,
  isHandoffOverdue,
  humanizeTemplateName,
  needsStaffAttention,
} from './inbox-runtime';
import type {
  AssigneeState,
  PendingInboxAction,
  ThreadState,
} from './inbox-types';
import { InboxMessageThread } from './inbox-message-thread';

const handoffReasons: Record<ConversationHandoffReason, string> = {
  OWNER_REQUESTED: 'Customer asked to talk to the owner',
  INQUIRY_SUBMITTED: 'Customer submitted an inquiry',
  BOOKING_CHANGE_HELP: 'Customer needs help changing a booking',
  AI_FALLBACK: 'Automatic reply could not answer the question',
  MANUAL_TAKEOVER: 'Owner switched to manual replies',
};

export function InboxConversationThread({
  obligationPanel,
  canWrite = true,
  actionError,
  assignees,
  clinicTimezone,
  portfolio = false,
  loadingEarlier,
  nowMs,
  onBack,
  onAssign,
  onLoadEarlier,
  onModeChange,
  onReply,
  onShowAll,
  onTemplateSend,
  outsideCurrentView,
  pendingAction,
  reply,
  setReply,
  thread,
}: {
  obligationPanel?: ReactNode;
  canWrite?: boolean;
  actionError: string;
  assignees: AssigneeState;
  clinicTimezone: string;
  portfolio?: boolean;
  loadingEarlier: boolean;
  nowMs: number;
  onBack: () => void;
  onAssign: (userId: string | null) => void;
  onLoadEarlier: () => Promise<void>;
  onModeChange: (mode: 'BOT' | 'HUMAN') => void;
  onReply: (event: SyntheticEvent<HTMLFormElement>) => void;
  onShowAll: () => void;
  onTemplateSend: (
    templateId: string,
    customerConsentConfirmed?: boolean,
  ) => Promise<boolean>;
  outsideCurrentView: boolean;
  pendingAction: PendingInboxAction;
  reply: string;
  setReply: (value: string) => void;
  thread: ThreadState;
}) {
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const busy = pendingAction !== null;

  const conversationId = thread.status === 'ready' ? thread.detail.id : '';
  useEffect(() => {
    setSelectedTemplateId('');
  }, [conversationId]);

  if (thread.status === 'idle') {
    return (
      <section className="inbox-v2-thread inbox-v2-thread-state">
        <UserRoundCheck aria-hidden="true" size={30} />
        <h2>Select a conversation</h2>
        <p>Choose a conversation to read messages and reply.</p>
      </section>
    );
  }
  if (thread.status === 'loading') {
    return (
      <section className="inbox-v2-thread inbox-v2-thread-state" role="status">
        <LoaderCircle aria-hidden="true" className="spin" size={24} />
        <h2>Opening conversation…</h2>
      </section>
    );
  }
  if (thread.status === 'error') {
    return (
      <section
        className="inbox-v2-thread inbox-v2-thread-state error"
        role="alert"
      >
        <CircleAlert aria-hidden="true" size={26} />
        <h2>Conversation could not be opened</h2>
        <p>{thread.message}</p>
      </section>
    );
  }

  const { detail, hasEarlierMessages, messages, templates, templateStatus } =
    thread;
  const replyWindow = manualReplyWindow(detail.lastInboundAt, new Date(nowMs));
  const replyWindowClosing =
    replyWindow.allowed &&
    replyWindow.expiresAt !== null &&
    Date.parse(replyWindow.expiresAt) - nowMs <= 2 * 60 * 60 * 1000;
  const selectedTemplate =
    templates.find(({ id }) => id === selectedTemplateId) ?? null;
  const patientName = detail.patient.name ?? detail.patient.whatsappE164;
  const needsStaff = needsStaffAttention(detail);
  const waiting =
    portfolio && needsStaff
      ? handoffWaitLabel(detail.handoffRequestedAt, nowMs)
      : null;

  const handoffReason =
    portfolio && detail.mode === 'HUMAN'
      ? detail.handoffReason
        ? handoffReasons[detail.handoffReason]
        : 'Automatic replies are paused. This older handoff did not record a reason.'
      : null;

  const lastFailure = messages.findLast(
    (message) => message.direction === 'OUTBOUND',
  )?.failureCode;
  const manualRecovery =
    portfolio &&
    (lastFailure === 'BUSINESS_REPLY_MANUAL_REQUIRED' ||
      (lastFailure !== 'BUSINESS_AI_REPLY_SUPERSEDED' &&
        lastFailure?.startsWith('BUSINESS_AI_')));

  return (
    <section
      aria-label={`Conversation with ${patientName}`}
      className="inbox-v2-thread"
    >
      <header className="inbox-v2-thread-header">
        <MaterialButton
          aria-label="Back to conversations"
          className="inbox-v2-thread-back"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft aria-hidden="true" size={18} />
        </MaterialButton>
        <div className="inbox-v2-thread-person">
          <span className="inbox-v2-patient-avatar large" aria-hidden="true">
            {contactInitials(patientName)}
          </span>
          <div className="inbox-v3-thread-summary">
            <div className="inbox-v3-thread-identity">
              <strong>{patientName}</strong>
              {(!portfolio || patientName !== detail.patient.whatsappE164) && (
                <small>{detail.patient.whatsappE164}</small>
              )}
              <span
                className={`inbox-v2-thread-state-pill ${
                  detail.mode === 'BOT'
                    ? 'bot-active'
                    : needsStaff
                      ? 'needs-staff'
                      : 'staff-handling'
                }`}
              >
                {detail.mode === 'BOT'
                  ? portfolio
                    ? 'Automatic mode'
                    : 'Bot active'
                  : needsStaff
                    ? 'Needs reply'
                    : portfolio
                      ? 'Owner replies'
                      : 'Staff handling'}
                {!portfolio &&
                detail.mode === 'HUMAN' &&
                detail.takenOverBy !== null
                  ? ` · ${detail.takenOverBy.name}`
                  : ''}
              </span>
            </div>
            {(Boolean(waiting) ||
              (portfolio && needsStaff && Boolean(detail.handoffDueAt)) ||
              Boolean(handoffReason)) && (
              <div className="inbox-v3-thread-meta">
                {waiting && <small>{waiting}</small>}
                {portfolio && needsStaff && detail.handoffDueAt && (
                  <small>
                    {isHandoffOverdue(detail, nowMs)
                      ? 'Response target passed'
                      : `Response target ${formatClinicDateTime(detail.handoffDueAt, clinicTimezone)}`}
                  </small>
                )}
                {handoffReason && <small>{handoffReason}</small>}
              </div>
            )}
          </div>
        </div>

        {canWrite && !portfolio && (
          <details className="inbox-v3-thread-menu">
            <summary
              aria-label="Conversation options"
              title="Conversation options"
            >
              <MoreVertical aria-hidden="true" size={18} />
              <span className="sr-only">Conversation options</span>
            </summary>
            <div className="inbox-v3-thread-menu-popover">
              <div className="inbox-v2-assignment-control">
                <label htmlFor={`conversation-assignee-${detail.id}`}>
                  Assigned to
                </label>
                <MaterialSelect
                  id={`conversation-assignee-${detail.id}`}
                  disabled={busy || assignees.status !== 'ready'}
                  onChange={(event) => {
                    onAssign(
                      event.target.value === '' ? null : event.target.value,
                    );
                  }}
                  value={detail.assignedUser?.id ?? ''}
                >
                  <option value="">Unassigned</option>
                  {assignees.assignees.map((assignee) => (
                    <option key={assignee.id} value={assignee.id}>
                      {assignee.name}
                    </option>
                  ))}
                </MaterialSelect>
                {assignees.status === 'error' && (
                  <small title={assignees.message}>
                    Staff list unavailable
                  </small>
                )}
              </div>
            </div>
          </details>
        )}
      </header>

      {outsideCurrentView && (
        <div className="inbox-v3-outside-view" role="status">
          <span>This chat no longer matches the current filter.</span>
          <MaterialButton
            className="plain-button"
            onClick={onShowAll}
            type="button"
          >
            Show all
          </MaterialButton>
        </div>
      )}

      {!portfolio && detail.upcomingAppointment !== null && (
        <aside className="inbox-v2-appointment-card">
          <CalendarClock aria-hidden="true" size={17} />
          <div>
            <strong>
              {detail.upcomingAppointment.service?.name ?? 'Appointment'} ·{' '}
              {detail.upcomingAppointment.doctor.name}
            </strong>
            <small>
              {appointmentDateTimeLabel(
                detail.upcomingAppointment,
                clinicTimezone,
              )}
              {' · '}
              {appointmentStatusLabel(detail.upcomingAppointment.status)}
            </small>
          </div>
        </aside>
      )}

      {obligationPanel}
      <InboxMessageThread
        clinicTimezone={clinicTimezone}
        conversationId={detail.id}
        hasEarlierMessages={hasEarlierMessages}
        loadingEarlier={loadingEarlier}
        messages={messages}
        templates={templates}
        onLoadEarlier={onLoadEarlier}
      />

      {actionError !== '' && (
        <div className="inbox-v2-action-error" role="alert">
          <CircleAlert aria-hidden="true" size={16} />
          <span>{actionError}</span>
        </div>
      )}

      {!canWrite ? (
        <div className="inbox-v2-readonly-notice" role="status">
          <ShieldCheck size={18} aria-hidden="true" />
          <span>You have read-only access to this conversation.</span>
        </div>
      ) : detail.mode === 'BOT' ? (
        <div className="inbox-v2-next-action bot-mode">
          <div>
            <strong>
              {manualRecovery
                ? 'Automated reply needs attention'
                : portfolio
                  ? 'Automatic mode selected'
                  : 'Bot is replying'}
            </strong>
            <span>
              {manualRecovery
                ? 'Review the failed reply details and Settings, then take over to send a current reply.'
                : portfolio
                  ? 'Replies depend on your WhatsApp connection, published answers and messaging rules. Take over to reply yourself.'
                  : 'Take over when someone needs a personal reply.'}
            </span>
            <span>
              {replyWindow.allowed
                ? `Reply window open until ${formatClinicDateTime(replyWindow.expiresAt ?? '', clinicTimezone)}.`
                : '24-hour reply window closed; an approved starting message is required.'}
              {replyWindowClosing && ' Less than two hours remaining.'}
            </span>
          </div>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={busy}
            onClick={() => {
              onModeChange('HUMAN');
            }}
            type="button"
          >
            {pendingAction === 'mode' ? (
              <LoaderCircle aria-hidden="true" className="spin" size={16} />
            ) : (
              <UserRoundCheck aria-hidden="true" size={16} />
            )}
            Take over
          </MaterialButton>
        </div>
      ) : replyWindow.allowed ? (
        <div className="inbox-v2-human-composer-shell">
          <div className="inbox-v2-reply-status">
            <div>
              <strong>
                {portfolio ? 'You’re replying' : 'Staff reply mode'}
              </strong>
              <span>
                Reply window open until{' '}
                {formatClinicDateTime(
                  replyWindow.expiresAt ?? '',
                  clinicTimezone,
                )}
                .
              </span>
            </div>
            <MaterialButton
              variant="outlined"
              color="secondary"
              size="small"
              className="secondary-button compact inbox-v2-return-bot"
              disabled={busy}
              onClick={() => {
                onModeChange('BOT');
              }}
              type="button"
            >
              <Bot aria-hidden="true" size={15} />{' '}
              {portfolio ? 'Switch to automatic mode' : 'Return to bot'}
            </MaterialButton>
          </div>
          <form className="inbox-v2-reply-composer" onSubmit={onReply}>
            <label className="sr-only" htmlFor={`reply-${detail.id}`}>
              Message to {patientName}
            </label>
            <MaterialTextarea
              id={`reply-${detail.id}`}
              disabled={busy}
              maxLength={4096}
              rows={2}
              onChange={(event) => {
                setReply(event.target.value);
              }}
              onKeyDown={handleReplyShortcut}
              placeholder="Write a message…"
              value={reply}
            />
            <div className="inbox-v2-composer-footer">
              <small>Ctrl/⌘ + Enter to send</small>
              <MaterialButton
                variant="contained"
                color="primary"
                className="primary-action-button"
                disabled={busy || reply.trim() === ''}
                type="submit"
              >
                {pendingAction === 'reply' ? (
                  <LoaderCircle aria-hidden="true" className="spin" size={17} />
                ) : (
                  <Send aria-hidden="true" size={17} />
                )}
                {pendingAction === 'reply' ? 'Sending…' : 'Send'}
              </MaterialButton>
            </div>
          </form>
        </div>
      ) : (
        <StartingMessageComposer
          key={conversationId}
          portfolio={portfolio}
          busy={busy}
          pendingAction={pendingAction}
          selectedTemplate={selectedTemplate}
          selectedTemplateId={selectedTemplateId}
          templateStatus={templateStatus}
          templates={templates}
          onModeChange={onModeChange}
          onSelect={setSelectedTemplateId}
          onSend={async (templateId, consent) => {
            const sent = await onTemplateSend(templateId, consent);
            if (sent) setSelectedTemplateId('');
            return sent;
          }}
        />
      )}
    </section>
  );
}

function StartingMessageComposer({
  busy,
  portfolio,
  onModeChange,
  onSelect,
  onSend,
  pendingAction,
  selectedTemplate,
  selectedTemplateId,
  templateStatus,
  templates,
}: {
  busy: boolean;
  onModeChange: (mode: 'BOT' | 'HUMAN') => void;
  onSelect: (templateId: string) => void;
  onSend: (templateId: string, consent?: boolean) => Promise<boolean>;
  portfolio: boolean;
  pendingAction: PendingInboxAction;
  selectedTemplate: ConversationTemplateOption | null;
  selectedTemplateId: string;
  templateStatus: 'error' | 'loading' | 'ready';
  templates: ConversationTemplateOption[];
}) {
  const [consent, setConsent] = useState(false);
  return (
    <div className="inbox-v2-starting-message">
      <div className="inbox-v2-starting-message-heading">
        <div>
          <strong>24-hour reply window closed</strong>
          <span>
            Use an approved starting message. Normal replies return after the
            customer answers.
          </span>
        </div>
        <MaterialButton
          variant="outlined"
          color="secondary"
          size="small"
          className="secondary-button compact inbox-v2-return-bot"
          disabled={busy}
          onClick={() => {
            onModeChange('BOT');
          }}
          type="button"
        >
          <Bot aria-hidden="true" size={15} />{' '}
          {portfolio ? 'Switch to automatic mode' : 'Return to bot'}
        </MaterialButton>
      </div>

      {templateStatus === 'loading' && templates.length === 0 ? (
        <div className="inbox-v2-no-template" role="status">
          <LoaderCircle aria-hidden="true" className="spin" size={17} />
          <div>
            <strong>Loading approved starting messages…</strong>
          </div>
        </div>
      ) : templateStatus === 'error' && templates.length === 0 ? (
        <div className="inbox-v2-no-template" role="alert">
          <CircleAlert aria-hidden="true" size={17} />
          <div>
            <strong>Starting messages could not be loaded</strong>
            <span>Refresh Inbox and try again.</span>
          </div>
        </div>
      ) : templates.length === 0 ? (
        <div className="inbox-v2-no-template" role="status">
          <CircleAlert aria-hidden="true" size={17} />
          <div>
            <strong>No approved starting message is ready</strong>
            <span>
              {portfolio
                ? 'For open inquiries, assign an approved inquiry follow-up template in WhatsApp settings.'
                : 'Ask the Clinic Owner to finish Staff follow-up in WhatsApp setup.'}
            </span>
          </div>
        </div>
      ) : (
        <div className="inbox-v2-template-controls">
          <label>
            <span>Approved starting message</span>
            <MaterialSelect
              disabled={busy}
              onChange={(event) => {
                onSelect(event.target.value);
              }}
              value={selectedTemplateId}
            >
              <option value="">Choose a message</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {humanizeTemplateName(template.name)} ·{' '}
                  {template.languageCode}
                </option>
              ))}
            </MaterialSelect>
          </label>
          {selectedTemplate !== null && (
            <div className="inbox-v2-template-preview">
              <span>
                Approved starting message · {selectedTemplate.languageCode}
              </span>
              <q>{selectedTemplate.preview}</q>
            </div>
          )}
          {portfolio && (
            <label className="inbox-v2-consent-check">
              <input
                type="checkbox"
                checked={consent}
                disabled={busy}
                onChange={(event) => {
                  setConsent(event.target.checked);
                }}
              />
              <span>
                I have the customer’s permission to follow up about this
                inquiry.
              </span>
            </label>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={
              busy || selectedTemplate === null || (portfolio && !consent)
            }
            onClick={() => {
              if (selectedTemplate !== null) {
                void onSend(selectedTemplate.id, consent).then((sent) => {
                  if (sent) setConsent(false);
                });
              }
            }}
            type="button"
          >
            {pendingAction === 'template' ? (
              <LoaderCircle aria-hidden="true" className="spin" size={17} />
            ) : (
              <Send aria-hidden="true" size={17} />
            )}
            {pendingAction === 'template'
              ? 'Sending…'
              : 'Send starting message'}
          </MaterialButton>
        </div>
      )}
    </div>
  );
}

function handleReplyShortcut(event: KeyboardEvent<HTMLTextAreaElement>): void {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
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

function appointmentStatusLabel(status: string): string {
  if (status === 'HELD') return 'Pending';
  if (status === 'NO_SHOW') return 'No-show';
  return `${status.slice(0, 1)}${status.slice(1).toLowerCase()}`;
}
