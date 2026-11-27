'use client';

import { useMemo, useState } from 'react';
import { CalendarDays, Check, Clock3, Copy, Mail } from 'lucide-react';
import { formatBusinessMeetingNotice } from '@clinic/contracts';
import { errorMessage } from '../../lib/api-client';
import { SettingsConfirmDialog } from '../settings/settings-ui';
import styles from './portfolio-calendar.module.css';

export interface PortfolioMeeting {
  id: string;
  customerName: string;
  customerEmail?: string | null | undefined;
  purpose?: string | null | undefined;
  meetingTypeId?: string | undefined;
  startsAt: string;
  endsAt: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
  notices?:
    | {
        kind: string;
        status: string;
        lastError: string | null;
        scheduledFor: string;
      }[]
    | undefined;
}

export interface PortfolioMeetingCalendarProps {
  meetings: PortfolioMeeting[];
  timezone: string;
  loading?: boolean;
  error?: string | null;
  busyMeetingId?: string | null;
  onDecision?: (
    meetingId: string,
    status: 'CONFIRMED' | 'REJECTED' | 'CANCELLED',
  ) => Promise<void>;
  onRetry?: () => void;
  onReschedule?: (meeting: { id: string; meetingTypeId: string }) => void;
}

/** Owner calendar view. All writes go through the existing authenticated API caller. */
export function PortfolioMeetingCalendar({
  meetings,
  timezone,
  loading = false,
  error,
  busyMeetingId,
  onDecision,
  onRetry,
  onReschedule,
}: PortfolioMeetingCalendarProps) {
  const [selectedDay, setSelectedDay] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    meeting: PortfolioMeeting;
    status: 'REJECTED' | 'CANCELLED';
  } | null>(null);
  const formatter = useMemo(
    () =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }),
    [timezone],
  );
  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat('en', {
        timeZone: timezone,
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'shortOffset',
      }),
    [timezone],
  );
  const days = useMemo(
    () =>
      [
        ...new Set(meetings.map((m) => formatter.format(new Date(m.startsAt)))),
      ].sort(),
    [meetings, formatter],
  );
  const activeDay =
    days.length > 1 && days.includes(selectedDay) ? selectedDay : '';
  const visible = meetings
    .filter(
      (m) => !activeDay || formatter.format(new Date(m.startsAt)) === activeDay,
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  async function decide(
    id: string,
    status: 'CONFIRMED' | 'REJECTED' | 'CANCELLED',
  ) {
    setActionError(null);
    try {
      await onDecision?.(id, status);
    } catch (error: unknown) {
      setActionError(errorMessage(error));
    }
  }

  return (
    <section aria-label="Meeting agenda" className={styles.agendaCard}>
      <div className={styles.agendaHeader}>
        <div>
          <h2>Meeting agenda</h2>
          <p>Times shown in {timezone}</p>
        </div>
        {days.length > 1 && (
          <label className={styles.dayFilter}>
            Day
            <select
              value={activeDay}
              onChange={(event) => {
                setSelectedDay(event.target.value);
              }}
              className={styles.daySelect}
            >
              <option value="">All days</option>
              {days.map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && (
        <div role="alert" className={styles.agendaError}>
          <span>{error}</span>
          {onRetry && (
            <button type="button" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
      {actionError && (
        <p role="alert" className={styles.agendaError}>
          {actionError}
        </p>
      )}
      {loading ? (
        <p role="status" className={styles.agendaLoading}>
          Loading meetings…
        </p>
      ) : error ? null : visible.length === 0 ? (
        <div className="portfolio-empty">
          <CalendarDays aria-hidden="true" size={28} />
          <h3>No meetings yet</h3>
          <p>Meeting requests and confirmed bookings will appear here.</p>
        </div>
      ) : (
        <ul className={styles.meetingList}>
          {visible.map((meeting) => (
            <li
              key={meeting.id}
              data-status={meeting.status}
              className={styles.meetingCard}
            >
              <div className={styles.meetingTop}>
                <div className={styles.meetingInfo}>
                  <p className={styles.meetingName}>{meeting.customerName}</p>
                  {meeting.purpose && (
                    <p className={styles.meetingPurpose}>{meeting.purpose}</p>
                  )}
                  {meeting.customerEmail && (
                    <a
                      className={styles.meetingEmail}
                      href={`mailto:${encodeURIComponent(meeting.customerEmail).replace('%40', '@')}`}
                    >
                      <Mail size={13} aria-hidden="true" />
                      {meeting.customerEmail}
                    </a>
                  )}
                  <p className={styles.meetingTime}>
                    <Clock3 size={14} aria-hidden="true" />
                    <span>
                      {formatter.format(new Date(meeting.startsAt))} ·{' '}
                      {timeFormatter.format(new Date(meeting.startsAt))}–
                      {timeFormatter.format(new Date(meeting.endsAt))}
                    </span>
                  </p>
                </div>
                <span
                  className={styles.statusPill}
                  data-status={meeting.status}
                >
                  {meeting.status === 'PENDING'
                    ? 'Awaiting approval'
                    : meeting.status.charAt(0) +
                      meeting.status.slice(1).toLowerCase()}
                </span>
              </div>
              {meeting.notices && meeting.notices.length > 0 && (
                <div
                  className={styles.noticesRow}
                  aria-label="WhatsApp delivery updates"
                >
                  {meeting.notices.map((notice) => {
                    const deliveryTone =
                      notice.status === 'SENT'
                        ? 'SENT'
                        : notice.status === 'MANUAL_REQUIRED' ||
                            notice.status === 'FAILED'
                          ? 'ATTENTION'
                          : 'DEFAULT';
                    return (
                      <span
                        key={notice.kind}
                        className={styles.noticeChip}
                        data-delivery={deliveryTone}
                        title={notice.lastError ?? undefined}
                      >
                        {notice.kind === 'DAY_BEFORE'
                          ? '24-hour reminder'
                          : notice.kind === 'HOUR_BEFORE'
                            ? '1-hour reminder'
                            : 'Customer update'}
                        :{' '}
                        {notice.status === 'SENT'
                          ? 'Sent'
                          : notice.status === 'MANUAL_REQUIRED'
                            ? 'Manual follow-up needed'
                            : notice.status === 'QUEUED'
                              ? notice.lastError ===
                                'OUTBOUND_DELIVERY_UNCERTAIN'
                                ? 'Awaiting provider status'
                                : 'Queued'
                              : notice.status === 'PENDING'
                                ? 'Scheduled'
                                : notice.status === 'FAILED'
                                  ? 'Needs attention'
                                  : notice.status === 'CANCELLED'
                                    ? 'Cancelled'
                                    : notice.status}
                      </span>
                    );
                  })}
                </div>
              )}
              <div className={styles.noticeCopyBox}>
                <span className={styles.noticeCopyLabel}>
                  WhatsApp customer message
                </span>
                <p className={styles.noticeCopyText}>
                  {formatBusinessMeetingNotice(meeting, timezone)}
                </p>
                <div className={styles.noticeCopyFooter}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      if (!('clipboard' in navigator)) {
                        setActionError(
                          'Clipboard is unavailable. Please select and copy the text above.',
                        );
                        return;
                      }
                      void navigator.clipboard
                        .writeText(
                          formatBusinessMeetingNotice(meeting, timezone),
                        )
                        .then(() => {
                          setCopiedId(meeting.id);
                        })
                        .catch(() => {
                          setActionError(
                            'Could not copy the customer message.',
                          );
                        });
                    }}
                  >
                    <Copy size={14} aria-hidden="true" />
                    Copy customer message
                  </button>
                  {copiedId === meeting.id && (
                    <span role="status" className={styles.copiedStatus}>
                      <Check size={14} aria-hidden="true" /> Copied
                    </span>
                  )}
                </div>
              </div>
              {onDecision &&
                (meeting.status === 'PENDING' ||
                  meeting.status === 'CONFIRMED') && (
                  <div className={styles.meetingActions}>
                    {meeting.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(busyMeetingId)}
                          onClick={() => {
                            void decide(meeting.id, 'CONFIRMED');
                          }}
                          className={styles.primaryButton}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyMeetingId)}
                          onClick={() => {
                            setConfirmAction({
                              meeting,
                              status: 'REJECTED',
                            });
                          }}
                          className={styles.dangerButton}
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {meeting.status === 'CONFIRMED' && (
                      <>
                        {onReschedule && meeting.meetingTypeId && (
                          <button
                            type="button"
                            disabled={Boolean(busyMeetingId)}
                            onClick={() => {
                              if (meeting.meetingTypeId) {
                                onReschedule({
                                  id: meeting.id,
                                  meetingTypeId: meeting.meetingTypeId,
                                });
                              }
                            }}
                            className={[
                              styles.secondaryButton,
                              styles.actionButton,
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          >
                            Reschedule
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyMeetingId)}
                          onClick={() => {
                            setConfirmAction({
                              meeting,
                              status: 'CANCELLED',
                            });
                          }}
                          className={styles.dangerButton}
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                )}
            </li>
          ))}
        </ul>
      )}
      {confirmAction && (
        <SettingsConfirmDialog
          cancelLabel={
            confirmAction.status === 'CANCELLED'
              ? 'Keep meeting'
              : 'Keep request'
          }
          confirmLabel={
            confirmAction.status === 'CANCELLED'
              ? 'Cancel meeting'
              : 'Reject request'
          }
          danger
          description={
            confirmAction.status === 'CANCELLED'
              ? `Cancel the meeting with ${confirmAction.meeting.customerName}? The app will try to notify the customer where WhatsApp messaging rules allow it. If a message cannot be delivered, a manual follow-up may be needed.`
              : `Are you sure you want to decline the meeting request from ${confirmAction.meeting.customerName}?`
          }
          onCancel={() => {
            setConfirmAction(null);
          }}
          onConfirm={() => {
            const target = confirmAction;
            setConfirmAction(null);
            void decide(target.meeting.id, target.status);
          }}
          pending={Boolean(busyMeetingId)}
          title={
            confirmAction.status === 'CANCELLED'
              ? `Cancel meeting with ${confirmAction.meeting.customerName}?`
              : `Reject request from ${confirmAction.meeting.customerName}?`
          }
        />
      )}
    </section>
  );
}
