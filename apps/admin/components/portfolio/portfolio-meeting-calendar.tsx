'use client';

import { useMemo, useState } from 'react';

export type PortfolioMeeting = {
  id: string;
  customerName: string;
  startsAt: string;
  endsAt: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
};

export type PortfolioMeetingCalendarProps = {
  meetings: PortfolioMeeting[];
  timezone: string;
  loading?: boolean;
  error?: string | null;
  busyMeetingId?: string | null;
  onDecision: (meetingId: string, status: 'CONFIRMED' | 'REJECTED' | 'CANCELLED') => Promise<void>;
  onRetry?: () => void;
};

/** Owner calendar view. All writes go through the existing authenticated API caller. */
export function PortfolioMeetingCalendar({
  meetings, timezone, loading = false, error, busyMeetingId, onDecision, onRetry,
}: PortfolioMeetingCalendarProps) {
  const [selectedDay, setSelectedDay] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const formatter = useMemo(() => new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }), [timezone]);
  const timeFormatter = useMemo(() => new Intl.DateTimeFormat('en', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  }), [timezone]);
  const days = useMemo(() => [...new Set(meetings.map((m) => formatter.format(new Date(m.startsAt))))]
    .sort(), [meetings, formatter]);
  const visible = meetings.filter((m) => !selectedDay || formatter.format(new Date(m.startsAt)) === selectedDay)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  async function decide(id: string, status: 'CONFIRMED' | 'REJECTED' | 'CANCELLED') {
    setActionError(null);
    try { await onDecision(id, status); }
    catch { setActionError('Could not update this appointment. Please retry.'); }
  }

  return (
    <section aria-label="Appointments" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Calendar</h2>
          <p className="text-sm text-slate-600">Appointments in {timezone}</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          Day
          <select value={selectedDay} onChange={(event) => setSelectedDay(event.target.value)}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
            <option value="">All days</option>
            {days.map((day) => <option key={day} value={day}>{day}</option>)}
          </select>
        </label>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 p-3 text-sm text-red-700">
        {error} {onRetry && <button type="button" className="underline" onClick={onRetry}>Retry</button>}
      </div>}
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
      {loading ? <p role="status" className="py-8 text-center text-slate-600">Loading appointments…</p> :
        visible.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-slate-600">No appointments for this selection.</p> :
        <ul className="grid gap-3">
          {visible.map((meeting) => <li key={meeting.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium text-slate-900">{meeting.customerName}</p>
                <p className="text-sm text-slate-600">
                  {formatter.format(new Date(meeting.startsAt))} · {timeFormatter.format(new Date(meeting.startsAt))}–{timeFormatter.format(new Date(meeting.endsAt))}
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">{meeting.status}</span>
            </div>
            {(meeting.status === 'PENDING' || meeting.status === 'CONFIRMED') && <div className="mt-4 flex flex-wrap gap-2">
              {meeting.status === 'PENDING' && <>
                <button type="button" disabled={Boolean(busyMeetingId)}
                  onClick={() => void decide(meeting.id, 'CONFIRMED')}
                  className="min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-50">Approve</button>
                <button type="button" disabled={Boolean(busyMeetingId)}
                  onClick={() => void decide(meeting.id, 'REJECTED')}
                  className="min-h-11 rounded-lg border px-4 text-sm font-medium disabled:opacity-50">Reject</button>
              </>}
              <button type="button" disabled={Boolean(busyMeetingId)}
                onClick={() => void decide(meeting.id, 'CANCELLED')}
                className="min-h-11 rounded-lg border px-4 text-sm font-medium text-red-700 disabled:opacity-50">Cancel</button>
            </div>}
          </li>)}
        </ul>}
    </section>
  );
}
