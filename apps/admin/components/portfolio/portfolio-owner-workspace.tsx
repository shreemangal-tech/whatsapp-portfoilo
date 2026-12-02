'use client';

import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Inbox,
  RefreshCw,
} from 'lucide-react';
import { z, type ZodType } from 'zod';
import { businessBookingPolicySchema } from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import {
  bookingReadiness,
  type PortfolioSetupTarget,
} from '../../lib/portfolio-readiness';
import { MaterialButton } from '../ui/material-controls';
import { PortfolioMeetingCalendar } from './portfolio-meeting-calendar';
import styles from './portfolio-calendar.module.css';

const summarySchema = z.object({
  todayMeetings: z.number().int().nonnegative(),
  pendingMeetings: z.number().int().nonnegative(),
  newInquiries: z.number().int().nonnegative(),
});

const meetingSchema = z.object({
  id: z.uuid(),
  customerName: z.string(),
  customerEmail: z.email().nullish(),
  purpose: z.string().nullish(),
  meetingTypeId: z.uuid().optional(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED']),
  notices: z
    .array(
      z.object({
        kind: z.string(),
        status: z.string(),
        lastError: z.string().nullable(),
        scheduledFor: z.iso.datetime(),
      }),
    )
    .optional(),
  customerNotification: z
    .discriminatedUnion('state', [
      z.object({ state: z.literal('QUEUED'), messageId: z.uuid() }),
      z.object({ state: z.literal('SENT'), messageId: z.uuid() }),
      z.object({ state: z.literal('MANUAL_REQUIRED'), reason: z.string() }),
      z.object({ state: z.literal('FAILED'), reason: z.string() }),
      z.object({ state: z.literal('PENDING'), reason: z.string() }),
      z.object({ state: z.literal('UNCHANGED') }),
    ])
    .optional(),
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
  onOpenSettings,
  ...access
}: Access & {
  timezone: string;
  canDecide: boolean;
  onOpenSettings?: (section?: PortfolioSetupTarget) => void;
}) {
  const [showPast, setShowPast] = useState(false);
  const { state, reload, setState } = usePortfolioResource(
    `/business/current/meetings?upcoming=${String(!showPast)}`,
    meetingsSchema,
    access,
  );
  const policyResource = usePortfolioResource(
    '/business/current/booking-policy',
    businessBookingPolicySchema,
    access,
  );
  const bookingStatus = bookingReadiness(
    policyResource.state.status === 'ready' ? policyResource.state.data : null,
  );
  const [busyMeetingId, setBusyMeetingId] = useState<string | null>(null);
  const [customerNotice, setCustomerNotice] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [reschedule, setReschedule] = useState<{
    id: string;
    meetingTypeId: string;
  } | null>(null);

  async function changeTime(startsAt: string, idempotencyKey: string) {
    if (!reschedule) return;
    setBusyMeetingId(reschedule.id);
    try {
      const updated = await apiRequest(
        `/business/current/meetings/${reschedule.id}/reschedule`,
        meetingSchema,
        { ...access, method: 'POST', body: { startsAt, idempotencyKey } },
      );
      const notification = updated.customerNotification;
      const detail =
        notification && 'reason' in notification
          ? notification.reason
          : notification?.state === 'QUEUED'
            ? 'The WhatsApp update is queued.'
            : notification?.state === 'SENT'
              ? 'WhatsApp accepted the customer update.'
              : '';
      setCustomerNotice(
        ['Meeting rescheduled.', detail].filter(Boolean).join(' '),
      );
      setReschedule(null);
      reload();
    } finally {
      setBusyMeetingId(null);
    }
  }

  async function decide(
    id: string,
    status: 'CONFIRMED' | 'REJECTED' | 'CANCELLED',
  ) {
    setBusyMeetingId(id);
    setCustomerNotice(null);
    setDecisionError(null);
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
        setCustomerNotice(
          'The customer WhatsApp message has been queued. Delivery is not yet confirmed.',
        );
      } else if (notification?.state === 'SENT') {
        setCustomerNotice('WhatsApp accepted the customer update.');
      } else if (notification?.state === 'PENDING') {
        setCustomerNotice(notification.reason);
      } else if (
        notification?.state === 'MANUAL_REQUIRED' ||
        notification?.state === 'FAILED'
      ) {
        setCustomerNotice(
          `${notification.reason} You can copy the customer message below.`,
        );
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
      reload();
    } catch (reason: unknown) {
      setDecisionError(errorMessage(reason));
    } finally {
      setBusyMeetingId(null);
    }
  }

  return (
    <div className="workspace-content portfolio-page">
      <div className={styles.headerBar}>
        <header className="portfolio-section-heading portfolio-calendar-heading">
          <p className="portfolio-eyebrow">Scheduling</p>
          <h1>Calendar</h1>
          <p>See confirmed meetings and review new requests.</p>
        </header>
        <div className={styles.headerControls}>
          <div
            className={styles.segmentedTabs}
            role="group"
            aria-label="Calendar range"
          >
            <button
              type="button"
              className={[
                styles.tabButton,
                !showPast ? styles.tabButtonActive : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-pressed={!showPast}
              onClick={() => {
                if (showPast) {
                  setState({ status: 'loading' });
                  setShowPast(false);
                }
              }}
            >
              Upcoming
            </button>
            <button
              type="button"
              className={[
                styles.tabButton,
                showPast ? styles.tabButtonActive : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-pressed={showPast}
              onClick={() => {
                if (!showPast) {
                  setState({ status: 'loading' });
                  setReschedule(null);
                  setShowPast(true);
                }
              }}
            >
              History
            </button>
          </div>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={reload}
          >
            <RefreshCw size={15} aria-hidden="true" /> Refresh status
          </button>
        </div>
      </div>
      {!showPast &&
        policyResource.state.status === 'ready' &&
        !bookingStatus.ready && (
          <section className={styles.setupNotice} role="status">
            <div className={styles.setupNoticeBody}>
              <span className={styles.setupNoticeIcon} aria-hidden="true">
                <CircleAlert size={18} />
              </span>
              <div className={styles.setupNoticeText}>
                <strong>Meeting bookings are not ready</strong>
                <p>{bookingStatus.detail}</p>
              </div>
            </div>
            {onOpenSettings && (
              <MaterialButton
                type="button"
                variant="outlined"
                onClick={() => {
                  onOpenSettings('booking');
                }}
              >
                {bookingStatus.action ?? 'Configure availability'}{' '}
                <ArrowRight size={16} aria-hidden="true" />
              </MaterialButton>
            )}
          </section>
        )}
      {decisionError && <p role="alert">{decisionError}</p>}
      {customerNotice && (
        <p role="status" className={styles.customerNotice}>
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{customerNotice}</span>
        </p>
      )}
      {reschedule && (
        <RescheduleMeeting
          key={reschedule.id}
          {...access}
          meetingTypeId={reschedule.meetingTypeId}
          timezone={timezone}
          onSubmit={changeTime}
          onClose={() => {
            setReschedule(null);
          }}
          busy={busyMeetingId !== null}
        />
      )}
      <PortfolioMeetingCalendar
        meetings={state.status === 'ready' ? state.data : []}
        timezone={timezone}
        loading={state.status === 'loading'}
        error={state.status === 'error' ? state.message : null}
        busyMeetingId={busyMeetingId}
        {...(canDecide && !showPast
          ? { onDecision: decide, onReschedule: setReschedule }
          : {})}
        onRetry={reload}
      />
    </div>
  );
}

const slotsSchema = z.array(z.iso.datetime());

function RescheduleMeeting({
  meetingTypeId,
  timezone,
  onSubmit,
  onClose,
  busy,
  ...access
}: Access & {
  meetingTypeId: string;
  timezone: string;
  onSubmit: (startsAt: string, idempotencyKey: string) => Promise<void>;
  onClose: () => void;
  busy: boolean;
}) {
  const [date, setDate] = useState('');
  const [selection, setSelection] = useState<{
    startsAt: string;
    key: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [slots, setSlots] = useState<string[] | null>(null);

  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ meetingTypeId, date });
    void apiRequest(
      `/business/current/meetings/slots?${query.toString()}`,
      slotsSchema,
      {
        clinicId: access.clinicId,
        token: access.token,
        signal: controller.signal,
      },
    )
      .then((data) => {
        if (!controller.signal.aborted) setSlots(data);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, date, meetingTypeId]);

  const time = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  });

  return (
    <section
      className={styles.rescheduleCard}
      aria-labelledby="reschedule-title"
    >
      <h2 id="reschedule-title">Reschedule meeting</h2>
      <p>
        Choose a new time to confirm and update the customer. Times use{' '}
        {timezone}.
      </p>
      <form
        className={styles.rescheduleForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (!selection) return;
          setError('');
          void onSubmit(selection.startsAt, selection.key).catch(
            (reason: unknown) => {
              setError(errorMessage(reason));
            },
          );
        }}
      >
        <div className={styles.rescheduleFields}>
          <label className={styles.rescheduleField}>
            New meeting date
            <input
              type="date"
              required
              disabled={busy}
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                setSelection(null);
                setSlots(null);
                setError('');
              }}
            />
          </label>
          {slots && slots.length > 0 && (
            <label className={styles.rescheduleField}>
              New meeting time
              <select
                required
                disabled={busy}
                value={selection?.startsAt ?? ''}
                onChange={(event) => {
                  const startsAt = event.target.value;
                  setSelection(
                    startsAt ? { startsAt, key: crypto.randomUUID() } : null,
                  );
                }}
              >
                <option value="">Choose a time</option>
                {slots.map((slot) => (
                  <option key={slot} value={slot}>
                    {time.format(new Date(slot))}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {date && slots === null && !error && (
          <p role="status">Loading available times…</p>
        )}
        {slots?.length === 0 && <p>No times are available on this date.</p>}
        {error && (
          <p role="alert" className={styles.agendaError}>
            {error}
          </p>
        )}
        <div className={styles.rescheduleActions}>
          <MaterialButton
            type="submit"
            variant="contained"
            color="primary"
            disabled={busy || !selection}
          >
            {busy ? 'Rescheduling…' : 'Confirm new time'}
          </MaterialButton>
          <MaterialButton
            type="button"
            variant="outlined"
            disabled={busy}
            onClick={onClose}
          >
            Close
          </MaterialButton>
        </div>
      </form>
    </section>
  );
}
