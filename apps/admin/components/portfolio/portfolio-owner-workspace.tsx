'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, Clock3, Inbox } from 'lucide-react';
import { z, type ZodType } from 'zod';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton } from '../ui/material-controls';
import { PortfolioMeetingCalendar } from './portfolio-meeting-calendar';

const summarySchema = z.object({
  todayMeetings: z.number().int().nonnegative(),
  pendingMeetings: z.number().int().nonnegative(),
  newInquiries: z.number().int().nonnegative(),
});

const meetingSchema = z.object({
  id: z.uuid(),
  customerName: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED']),
  notices: z.array(z.object({
    kind: z.string(), status: z.string(),
    lastError: z.string().nullable(), scheduledFor: z.iso.datetime(),
  })).optional(),
  customerNotification: z.discriminatedUnion('state', [
    z.object({ state: z.literal('QUEUED'), messageId: z.uuid() }),
    z.object({ state: z.literal('MANUAL_REQUIRED'), reason: z.string() }),
    z.object({ state: z.literal('FAILED'), reason: z.string() }),
    z.object({ state: z.literal('PENDING'), reason: z.string() }),
    z.object({ state: z.literal('UNCHANGED') }),
  ]).optional(),
});
const meetingsSchema = meetingSchema.array();

interface Access {
  clinicId: string;
  token: string;
}
type Resource<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T };

function usePortfolioResource<T>(
  path: string,
  schema: ZodType<T>,
  { clinicId, token }: Access,
) {
  const [state, setState] = useState<Resource<T>>({ status: 'loading' });
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest(path, schema, {
      clinicId,
      token,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({ status: 'error', message: errorMessage(error) });
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, path, request, schema, token]);

  function reload() {
    setRequest((value) => value + 1);
  }

  return { state, reload, setState };
}

export function PortfolioToday({
  businessName,
  timezone,
  onOpenCalendar,
  onOpenInbox,
  ...access
}: Access & {
  businessName: string;
  timezone: string;
  onOpenCalendar: (() => void) | undefined;
  onOpenInbox: (() => void) | undefined;
}) {
  const { state, reload } = usePortfolioResource(
    '/business/current/summary',
    summarySchema,
    access,
  );
  const date = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
  return (
    <div className="workspace-content portfolio-page">
      <section
        className="portfolio-welcome"
        aria-labelledby="portfolio-today-title"
      >
        <div>
          <p className="portfolio-eyebrow">{date}</p>
          <h1 id="portfolio-today-title">Today at {businessName}</h1>
          <p>See what’s on your calendar and what needs a reply.</p>
        </div>
        {onOpenCalendar && (
          <MaterialButton
            type="button"
            className="portfolio-hero-action"
            onClick={onOpenCalendar}
          >
            Open calendar <ArrowUpRight size={17} aria-hidden="true" />
          </MaterialButton>
        )}
      </section>
      <section aria-labelledby="portfolio-overview-title">
        <div className="portfolio-section-heading">
          <h2 id="portfolio-overview-title">Business overview</h2>
          <p>A quick look at meetings, requests, and new inquiries.</p>
        </div>
        {state.status === 'loading' && (
          <p className="portfolio-empty" role="status">
            Loading your overview…
          </p>
        )}
        {state.status === 'error' && (
          <div className="portfolio-empty" role="alert">
            <p>{state.message}</p>
            <MaterialButton type="button" variant="outlined" onClick={reload}>
              Try again
            </MaterialButton>
          </div>
        )}
        {state.status === 'ready' && (
          <ul className="portfolio-stat-grid">
            {[
              {
                label: 'Meetings today',
                icon: CalendarDays,
                value: state.data.todayMeetings,
                detail: 'Confirmed on your calendar',
              },
              {
                label: 'Pending requests',
                icon: Clock3,
                value: state.data.pendingMeetings,
                detail: 'Waiting for your decision',
              },
              {
                label: 'New inquiries',
                icon: Inbox,
                value: state.data.newInquiries,
                detail: 'Inquiries marked new',
              },
            ].map(({ label, icon: Icon, value, detail }) => (
              <li key={label} className="portfolio-stat">
                <span className="portfolio-stat-icon">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <h3>{label}</h3>
                <strong>{value}</strong>
                <p>{detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {onOpenInbox && (
        <section
          className="portfolio-inbox-link"
          aria-labelledby="portfolio-inbox-title"
        >
          <div>
            <h2 id="portfolio-inbox-title">Customer conversations</h2>
            <p>Read and respond to WhatsApp messages from your inbox.</p>
          </div>
          <MaterialButton
            type="button"
            variant="outlined"
            onClick={onOpenInbox}
          >
            Open inbox <ArrowUpRight size={17} aria-hidden="true" />
          </MaterialButton>
        </section>
      )}
    </div>
  );
}

export function PortfolioCalendar({
  timezone,
  canDecide,
  ...access
}: Access & {
  timezone: string;
  canDecide: boolean;
}) {
  const { state, reload, setState } = usePortfolioResource(
    '/business/current/meetings',
    meetingsSchema,
    access,
  );
  const [busyMeetingId, setBusyMeetingId] = useState<string | null>(null);
  const [customerNotice, setCustomerNotice] = useState<string | null>(null);

  async function decide(
    id: string,
    status: 'CONFIRMED' | 'REJECTED' | 'CANCELLED',
  ) {
    setBusyMeetingId(id);
    setCustomerNotice(null);
    try {
      const updated = await apiRequest(
        `/business/current/meetings/${id}/decision`,
        meetingSchema,
        {
          ...access,
          method: 'PATCH',
          body: { status },
        },
      );
      const notification = updated.customerNotification;
      if (notification?.state === 'QUEUED') {
        setCustomerNotice('The customer WhatsApp message has been queued. Delivery is not yet confirmed.');
      } else if (notification?.state === 'PENDING') {
        setCustomerNotice(notification.reason);
      } else if (notification?.state === 'MANUAL_REQUIRED' || notification?.state === 'FAILED') {
        setCustomerNotice(`${notification.reason} You can copy the customer message below.`);
      }
      setState((current) =>
        current.status === 'ready'
          ? {
              status: 'ready',
              data: current.data.map((meeting) =>
                meeting.id === id ? updated : meeting,
              ),
            }
          : current,
      );
    } finally {
      setBusyMeetingId(null);
    }
  }

  return (
    <div className="workspace-content portfolio-page">
      <header className="portfolio-section-heading portfolio-calendar-heading">
        <p className="portfolio-eyebrow">Scheduling</p>
        <h1>Calendar</h1>
        <p>See confirmed meetings and review new requests.</p>
      </header>
      {customerNotice && (
        <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
          {customerNotice}
        </p>
      )}
      <PortfolioMeetingCalendar
        meetings={state.status === 'ready' ? state.data : []}
        timezone={timezone}
        loading={state.status === 'loading'}
        error={state.status === 'error' ? state.message : null}
        busyMeetingId={busyMeetingId}
        {...(canDecide ? { onDecision: decide } : {})}
        onRetry={reload}
      />
    </div>
  );
}
