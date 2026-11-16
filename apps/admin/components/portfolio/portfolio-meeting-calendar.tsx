'use client';

import { useMemo, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { formatBusinessMeetingNotice } from '@clinic/contracts';
import { errorMessage } from '../../lib/api-client';
import { SettingsConfirmDialog } from '../settings/settings-ui';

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
    <section aria-label="Meeting agenda" className="portfolio-agenda">
      <div className="portfolio-agenda-header">
        <div>
          <h2>Meeting agenda</h2>
          <p className="text-sm text-slate-600">Times shown in {timezone}</p>
        </div>
        {days.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            Day
            <select
              value={activeDay}
              onChange={(event) => {
                setSelectedDay(event.target.value);
              }}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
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
        <div
          role="alert"
          className="rounded-lg border border-red-200 p-3 text-sm text-red-700"
        >
          {error}{' '}
          {onRetry && (
            <button type="button" className="underline" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
      {actionError && (
        <p role="alert" className="text-sm text-red-700">
          {actionError}
        </p>
      )}
      {loading ? (
        <p role="status" className="py-8 text-center text-slate-600">
          Loading meetings…
        </p>
      ) : error ? null : visible.length === 0 ? (
        <div className="portfolio-empty">
          <CalendarDays aria-hidden="true" size={28} />
          <h3>No meetings yet</h3>
          <p>Meeting requests and confirmed bookings will appear here.</p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {visible.map((meeting) => (
            <li
              key={meeting.id}
              className="rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-slate-900">
                    {meeting.customerName}
                  </p>
                  {meeting.purpose && (
                    <p className="break-words text-sm text-slate-700">
                      {meeting.purpose}
                    </p>
                  )}
                  {meeting.customerEmail && (
                    <a
                      className="break-all text-sm underline"
                      href={`mailto:${encodeURIComponent(meeting.customerEmail).replace('%40', '@')}`}
                    >
                      {meeting.customerEmail}
                    </a>
                  )}
                  <p className="text-sm text-slate-600">
                    {formatter.format(new Date(meeting.startsAt))} ·{' '}
                    {timeFormatter.format(new Date(meeting.startsAt))}–
                    {timeFormatter.format(new Date(meeting.endsAt))}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                  {meeting.status === 'PENDING'
                    ? 'Awaiting approval'
                    : meeting.status.charAt(0) +
                      meeting.status.slice(1).toLowerCase()}
                </span>
              </div>
              {meeting.notices && meeting.notices.length > 0 && (
                <div
                  className="mt-3 flex flex-wrap gap-2"
                  aria-label="WhatsApp delivery updates"
                >
                  {meeting.notices.map((notice) => (
                    <span
                      key={notice.kind}
                      className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700"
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
                            ? notice.lastError === 'OUTBOUND_DELIVERY_UNCERTAIN'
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
                  ))}
                </div>
              )}
              <div className="mt-3 rounded-lg bg-slate-50 p-3">
                <p className="text-sm text-slate-700">
                  {formatBusinessMeetingNotice(meeting, timezone)}
                </p>
                <button
                  type="button"
                  className="mt-2 min-h-11 rounded-lg border border-slate-300 px-3 text-sm"
                  onClick={() => {
                    if (!('clipboard' in navigator)) {
                      setActionError(
                        'Clipboard is unavailable. Please select and copy the text above.',
                      );
                      return;
                    }
                    void navigator.clipboard
                      .writeText(formatBusinessMeetingNotice(meeting, timezone))
                      .catch(() => {
                        setActionError('Could not copy the customer message.');
                      });
                  }}
                >
                  Copy customer message
                </button>
              </div>
              {onDecision &&
                (meeting.status === 'PENDING' ||
                  meeting.status === 'CONFIRMED') && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {meeting.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(busyMeetingId)}
                          onClick={() => {
                            void decide(meeting.id, 'CONFIRMED');
                          }}
                          className="min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-50"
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
                          className="min-h-11 rounded-lg border px-4 text-sm font-medium text-red-700 disabled:opacity-50"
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
                            className="min-h-11 rounded-lg border px-4 text-sm font-medium disabled:opacity-50"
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
                          className="min-h-11 rounded-lg border px-4 text-sm font-medium text-red-700 disabled:opacity-50"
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
