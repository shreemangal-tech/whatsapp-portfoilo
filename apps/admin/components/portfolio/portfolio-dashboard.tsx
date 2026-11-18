'use client';

import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  CalendarCheck2,
  CalendarDays,
  Clock3,
  Inbox,
  MessageCircleMore,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  businessAssistantConfigSchema,
  businessBookingPolicySchema,
  conversationSummarySchema,
  whatsappConnectionSchema,
  type BusinessBookingPolicy,
  type WhatsappConnection,
} from '@clinic/contracts';
import { z, type ZodType } from 'zod';
import type { LucideIcon } from 'lucide-react';

import {
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../../lib/api-client';
import {
  bookingReadiness,
  whatsappReady as isWhatsappReady,
  type PortfolioSetupTarget,
} from '../../lib/portfolio-readiness';
import { MaterialButton } from '../ui/material-controls';
import { PortfolioDayTasks } from './portfolio-day-tasks';

const summarySchema = z.object({
  todayMeetings: z.number().int().nonnegative(),
  pendingMeetings: z.number().int().nonnegative(),
  newInquiries: z.number().int().nonnegative(),
});
const handoffAlertSchema = conversationSummarySchema.array().max(1);
const meetingSchema = z.object({
  id: z.uuid(),
  customerName: z.string(),
  customerEmail: z.email().nullish(),
  purpose: z.string().nullish(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED']),
});
const inquirySchema = z.object({
  id: z.uuid(),
  customerName: z.string().nullable().optional(),
  customerPhone: z.string(),
  subject: z.string(),
  status: z.enum(['NEW', 'FOLLOW_UP', 'WON', 'LOST']),
  lastMessageAt: z.iso.datetime().nullable().optional(),
  updatedAt: z.iso.datetime(),
});
const inquiryDetailSchema = inquirySchema.extend({
  notes: z.string(),
  conversationId: z.uuid().nullable(),
  events: z.array(
    z.object({
      id: z.uuid(),
      content: z.string(),
      receivedAt: z.iso.datetime(),
    }),
  ),
});
const meetingsSchema = meetingSchema.array();
const meetingDecisionSchema = meetingSchema.extend({
  customerNotification: z
    .object({
      state: z.enum([
        'QUEUED',
        'SENT',
        'MANUAL_REQUIRED',
        'FAILED',
        'PENDING',
        'UNCHANGED',
      ]),
    })
    .optional(),
});
const inquiriesSchema = inquirySchema.array();
const INQUIRY_PAGE_SIZE = 5;
type InquiryCursor = Pick<z.infer<typeof inquirySchema>, 'id' | 'updatedAt'>;
const connectionSchema = whatsappConnectionSchema.nullable();

type Resource<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T };

interface Access {
  clinicId: string;
  token: string;
}

function businessErrorMessage(reason: unknown): string {
  if (reason instanceof ApiRequestError) {
    if (reason.code === 'PLAN_FEATURE_NOT_AVAILABLE') {
      return 'This feature is not included in your current business subscription.';
    }
    if (reason.code === 'CLINIC_SUBSCRIPTION_INACTIVE') {
      return 'Your business subscription is inactive. Please review your subscription settings.';
    }
  }
  return errorMessage(reason);
}

function useBusinessData<T>(
  path: string,
  schema: ZodType<T>,
  access: Access,
  onUnauthorized: () => void,
  enabled = true,
  refreshMs?: number,
) {
  const [state, setState] = useState<Resource<T>>({ status: 'loading' });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const data = await apiRequest(path, schema, {
          clinicId: access.clinicId,
          token: access.token,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setState({ status: 'ready', data });
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401)
          onUnauthorized();
        setState({ status: 'error', message: businessErrorMessage(reason) });
      } finally {
        pending = false;
      }
    }

    function refreshVisible() {
      if (!document.hidden) void load();
    }
    void load();
    const interval =
      refreshMs === undefined
        ? undefined
        : window.setInterval(refreshVisible, refreshMs);
    if (interval !== undefined)
      document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      controller.abort();
      if (interval !== undefined) {
        window.clearInterval(interval);
        document.removeEventListener('visibilitychange', refreshVisible);
      }
    };
  }, [
    access.clinicId,
    access.token,
    enabled,
    onUnauthorized,
    path,
    refreshMs,
    revision,
    schema,
  ]);

  return {
    state,
    reload: () => {
      setRevision((value) => value + 1);
    },
  };
}

export function PortfolioInquiryAlert({
  onReview,
  onUnauthorized,
  readOnly = false,
  ...access
}: Access & {
  onReview: () => void;
  onUnauthorized: () => void;
  readOnly?: boolean;
}) {
  const { state, reload } = useBusinessData(
    '/business/current/summary',
    summarySchema,
    access,
    onUnauthorized,
    true,
    60_000,
  );
  const count = state.status === 'ready' ? state.data.newInquiries : 0;
  return (
    <div aria-live="polite">
      {state.status === 'error' && (
        <div role="alert">
          <span>Couldn’t check new inquiries. </span>
          <MaterialButton type="button" variant="outlined" onClick={reload}>
            Retry
          </MaterialButton>
        </div>
      )}
      {count > 0 && (
        <div className="portfolio-inquiry-notification-bar">
          <div className="portfolio-inquiry-notification-text">
            <MessageCircleMore size={18} aria-hidden="true" />
            <span>
              <strong>
                {count} new {count === 1 ? 'inquiry' : 'inquiries'}
              </strong>{' '}
              {readOnly ? 'recorded in this business' : 'awaiting owner review'}
            </span>
          </div>
          <MaterialButton
            type="button"
            variant="contained"
            color="primary"
            onClick={onReview}
          >
            {readOnly ? 'View inquiries' : 'Review inquiries'}
          </MaterialButton>
        </div>
      )}
    </div>
  );
}

export function PortfolioHandoffAlert({
  onReview,
  onUnauthorized,
  ...access
}: Access & { onReview: () => void; onUnauthorized: () => void }) {
  const { state, reload } = useBusinessData(
    '/conversations?handoffOnly=true&limit=1',
    handoffAlertSchema,
    access,
    onUnauthorized,
    true,
    30_000,
  );
  return (
    <div aria-live="polite">
      {state.status === 'error' && (
        <div role="alert">
          <span>Couldn’t check for conversations that need a reply. </span>
          <MaterialButton type="button" variant="outlined" onClick={reload}>
            Retry Inbox check
          </MaterialButton>
        </div>
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <div className="portfolio-inquiry-notification-bar">
          <div className="portfolio-inquiry-notification-text">
            <Inbox size={18} aria-hidden="true" />
            <strong>Customers are waiting for your reply</strong>
          </div>
          <MaterialButton type="button" variant="contained" onClick={onReview}>
            Review handoffs
          </MaterialButton>
        </div>
      )}
    </div>
  );
}

function localDate(date: string | Date, timezone: string): string {
  return new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(date));
}

function localTime(date: string | Date, timezone: string): string {
  return new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(date));
}

function LoadingCard({ label }: { label: string }) {
  return (
    <div className="portfolio-dash-loading" role="status">
      Loading {label}…
    </div>
  );
}

function ErrorCard({
  label,
  message,
  onRetry,
}: {
  label: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="portfolio-dash-error" role="alert">
      <strong>Couldn’t load {label}</strong>
      <p>{message}</p>
      <MaterialButton variant="outlined" type="button" onClick={onRetry}>
        <RefreshCw size={15} aria-hidden="true" /> Retry
      </MaterialButton>
    </div>
  );
}

function Empty({ children }: { children: string }) {
  return <p className="portfolio-dash-empty">{children}</p>;
}

/** Business-only owner dashboard. Never consumes clinical, doctor or patient APIs. */
export function meetingRequestsEmptyMessage(
  mode: BusinessBookingPolicy['mode'] | null,
): string {
  if (mode === 'REQUEST_ONLY') {
    return 'Meeting bookings are turned off. Customer inquiries will appear in Recent inquiries.';
  }
  if (mode === 'INSTANT') {
    return 'Available meetings confirm automatically. Check Upcoming meetings for confirmed bookings.';
  }
  if (mode === null) {
    return 'Booking mode is not available yet. Review availability in Settings.';
  }
  return 'No meeting requests need approval right now. New requests will appear here.';
}

export function pendingRequestsCaption(
  mode: BusinessBookingPolicy['mode'] | null,
): string {
  if (mode === 'OWNER_APPROVAL') return 'Need your approval';
  if (mode === 'INSTANT') return 'Review unexpected pending requests';
  if (mode === 'REQUEST_ONLY') return 'Review any existing requests';
  return 'Booking mode unavailable';
}

/** Accessible table description must not claim approval is required in every mode. */
export function pendingRequestsTableLabel(
  mode: BusinessBookingPolicy['mode'] | null,
): string {
  if (mode === 'OWNER_APPROVAL')
    return 'Meeting requests awaiting owner approval';
  if (mode === 'INSTANT') return 'Pending meetings requiring review';
  if (mode === 'REQUEST_ONLY') return 'Existing pending meeting requests';
  return 'Pending meeting requests';
}

/** Distinguish a saved booking from a WhatsApp notification delivery result. */
export function meetingConfirmationFeedback(
  state:
    | 'QUEUED'
    | 'SENT'
    | 'MANUAL_REQUIRED'
    | 'FAILED'
    | 'PENDING'
    | 'UNCHANGED'
    | undefined,
): string {
  if (state === 'SENT') return 'Meeting confirmed. Customer notification sent.';
  if (state === 'QUEUED' || state === 'PENDING')
    return 'Meeting confirmed. Customer notification is pending; delivery is not confirmed.';
  if (state === 'FAILED' || state === 'MANUAL_REQUIRED')
    return 'Meeting confirmed. Customer notification was not delivered automatically. Follow up with the customer.';
  return 'Meeting confirmed. Customer notification delivery has not been verified.';
}

export function PortfolioDashboard({
  businessName,
  timezone,
  onOpenCalendar,
  onOpenInbox,
  onOpenLeads,
  onOpenSettings,
  canManageWhatsApp,
  readOnly = false,
  canManageDay = false,
  onUnauthorized,
  ...access
}: Access & {
  businessName: string;
  timezone: string;
  onOpenCalendar?: (() => void) | undefined;
  onOpenInbox?: ((conversationId?: string) => void) | undefined;
  onOpenLeads?: (() => void) | undefined;
  onOpenSettings?: ((section?: PortfolioSetupTarget) => void) | undefined;
  canManageWhatsApp: boolean;
  readOnly?: boolean;
  canManageDay?: boolean;
  onUnauthorized: () => void;
}) {
  const [showClosed, setShowClosed] = useState(false);
  const [inquiryPages, setInquiryPages] = useState<InquiryCursor[]>([]);
  const cursor = inquiryPages.at(-1);
  const inquiryQuery = new URLSearchParams({
    group: showClosed ? 'CLOSED' : 'OPEN',
    limit: String(INQUIRY_PAGE_SIZE + 1),
    ...(cursor
      ? { beforeUpdatedAt: cursor.updatedAt, beforeId: cursor.id }
      : {}),
  });
  const summary = useBusinessData(
    '/business/current/summary',
    summarySchema,
    access,
    onUnauthorized,
    true,
    60_000,
  );
  const upcomingMeetings = useBusinessData(
    '/business/current/meetings?status=CONFIRMED&upcoming=true&limit=5',
    meetingsSchema,
    access,
    onUnauthorized,
  );
  const pendingMeetings = useBusinessData(
    '/business/current/meetings?status=PENDING&upcoming=true&limit=4',
    meetingsSchema,
    access,
    onUnauthorized,
  );
  const inquiries = useBusinessData(
    `/business/current/inquiries?${inquiryQuery.toString()}`,
    inquiriesSchema,
    access,
    onUnauthorized,
  );
  const booking = useBusinessData(
    '/business/current/booking-policy',
    businessBookingPolicySchema,
    access,
    onUnauthorized,
  );
  const assistant = useBusinessData(
    '/business/current/assistant',
    businessAssistantConfigSchema,
    access,
    onUnauthorized,
  );
  const connection = useBusinessData(
    '/whatsapp/connection',
    connectionSchema,
    access,
    onUnauthorized,
    canManageWhatsApp,
  );

  const [selectedInquiry, setSelectedInquiry] = useState<string | null>(null);
  const [inquiryPending, setInquiryPending] = useState(false);
  const [inquiryMessage, setInquiryMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const [confirming, setConfirming] = useState<string | null>(null);
  const [decision, setDecision] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  async function confirmMeeting(id: string) {
    if (readOnly || !canManageDay || confirming) return;
    setConfirming(id);
    setDecision(null);
    try {
      const confirmed = await apiRequest(
        `/business/current/meetings/${id}/decision`,
        meetingDecisionSchema,
        { ...access, method: 'PATCH', body: { status: 'CONFIRMED' } },
      );
      const state = confirmed.customerNotification?.state;
      setDecision({
        text: meetingConfirmationFeedback(state),
        error: false,
      });
      pendingMeetings.reload();
      upcomingMeetings.reload();
      summary.reload();
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401)
        onUnauthorized();
      setDecision({ text: businessErrorMessage(reason), error: true });
    } finally {
      setConfirming(null);
    }
  }

  async function updateInquiry(
    id: string,
    status: 'NEW' | 'FOLLOW_UP' | 'WON' | 'LOST',
  ) {
    setInquiryPending(true);
    setInquiryMessage(null);
    try {
      await apiRequest(`/business/current/inquiries/${id}`, inquirySchema, {
        ...access,
        method: 'PATCH',
        body: { status },
      });
      setInquiryMessage({ text: 'Inquiry updated.', error: false });
      setInquiryPages([]);
      setSelectedInquiry(null);
      inquiries.reload();
      summary.reload();
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401)
        onUnauthorized();
      setInquiryMessage({ text: businessErrorMessage(reason), error: true });
    } finally {
      setInquiryPending(false);
    }
  }

  const pending =
    pendingMeetings.state.status === 'ready' ? pendingMeetings.state.data : [];
  const upcoming =
    upcomingMeetings.state.status === 'ready'
      ? upcomingMeetings.state.data
      : [];
  const nextMeeting = upcoming[0];
  const inquiryRows =
    inquiries.state.status === 'ready' ? inquiries.state.data : [];
  const recentInquiries = inquiryRows.slice(0, INQUIRY_PAGE_SIZE);
  const nextCursor =
    inquiryRows.length > INQUIRY_PAGE_SIZE ? recentInquiries.at(-1) : undefined;
  const policy: BusinessBookingPolicy | null =
    booking.state.status === 'ready' ? booking.state.data : null;
  const whatsApp: WhatsappConnection | null =
    connection.state.status === 'ready' ? connection.state.data : null;
  // Show connected only after every configured Meta readiness gate succeeds.
  const whatsappReady = isWhatsappReady(whatsApp);
  const bookingStatus = bookingReadiness(policy);
  const today = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date());
  const taskDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const publishedAnswers =
    assistant.state.status === 'ready'
      ? assistant.state.data.items.filter((item) => item.enabled).length
      : null;
  const nextStep: {
    title: string;
    detail: string;
    action: string;
    target: PortfolioSetupTarget;
  } | null =
    canManageWhatsApp && connection.state.status === 'ready' && !whatsappReady
      ? {
          title: 'Connect WhatsApp to receive messages',
          detail:
            'Replies may be saved, but no messages can be delivered until Meta connection is ready.',
          action: 'Connect WhatsApp',
          target: 'whatsapp',
        }
      : booking.state.status === 'ready' && !bookingStatus.ready
        ? {
            title: 'Finish meeting availability',
            detail: bookingStatus.detail,
            action: bookingStatus.action ?? 'Configure availability',
            target: 'booking',
          }
        : publishedAnswers === 0
          ? {
              title: 'Add your first customer answer',
              detail:
                'Publish an answer so customers can find your business information.',
              action: 'Add questions & replies',
              target: 'assistant',
            }
          : null;

  return (
    <div
      className="workspace-content portfolio-page portfolio-dashboard"
      aria-label="Business dashboard"
    >
      {!readOnly && nextStep && onOpenSettings && (
        <section
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 mb-4"
          aria-label="Next setup step"
          role="status"
        >
          <h2 className="text-lg font-semibold text-slate-900">
            {nextStep.title}
          </h2>
          <p className="text-sm text-slate-700">{nextStep.detail}</p>
          <MaterialButton
            type="button"
            variant="contained"
            onClick={() => {
              onOpenSettings(nextStep.target);
            }}
          >
            {nextStep.action} <ArrowUpRight size={16} aria-hidden="true" />
          </MaterialButton>
        </section>
      )}
      <section
        className="portfolio-dash-hero"
        aria-labelledby="business-dashboard-heading"
      >
        <div className="portfolio-dash-hero-copy">
          <span className="portfolio-dash-kicker">{today}</span>
          <h1 id="business-dashboard-heading">Welcome to {businessName}</h1>
        </div>
        <div className="portfolio-dash-hero-aside">
          <small>Next confirmed meeting</small>
          {upcomingMeetings.state.status === 'loading' ? (
            <span>Checking your schedule…</span>
          ) : upcomingMeetings.state.status === 'error' ? (
            <>
              <strong>Schedule unavailable</strong>
              <span>Refresh to check your next confirmed meeting.</span>
            </>
          ) : nextMeeting ? (
            <>
              <strong>{localTime(nextMeeting.startsAt, timezone)}</strong>
              <span>
                {localDate(nextMeeting.startsAt, timezone)} ·{' '}
                {nextMeeting.customerName}
              </span>
            </>
          ) : (
            <strong>No upcoming meetings</strong>
          )}
        </div>
      </section>

      <section
        className="portfolio-dash-overview"
        aria-labelledby="portfolio-dash-stats-title"
      >
        <div className="portfolio-dash-section-head">
          <div>
            <h2 id="portfolio-dash-stats-title">Your business today</h2>
          </div>
          <button
            type="button"
            className="portfolio-dash-icon-button"
            aria-label="Refresh dashboard"
            onClick={() => {
              summary.reload();
              upcomingMeetings.reload();
              pendingMeetings.reload();
              inquiries.reload();
              booking.reload();
              assistant.reload();
              connection.reload();
            }}
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
        </div>
        <div className="portfolio-dash-metrics">
          <Metric
            title="Meetings today"
            actionLabel="Open calendar"
            value={
              summary.state.status === 'ready'
                ? summary.state.data.todayMeetings
                : null
            }
            caption="Confirmed for today"
            icon={CalendarCheck2}
            tone="green"
            onClick={onOpenCalendar}
          />
          <Metric
            title="Pending requests"
            actionLabel="Review meeting requests"
            value={
              summary.state.status === 'ready'
                ? summary.state.data.pendingMeetings
                : null
            }
            caption={pendingRequestsCaption(policy?.mode ?? null)}
            icon={Clock3}
            tone="amber"
            onClick={onOpenCalendar}
          />
          <Metric
            title="New inquiries"
            actionLabel={
              onOpenLeads ? 'Open Leads' : 'Jump to recent inquiries'
            }
            value={
              summary.state.status === 'ready'
                ? summary.state.data.newInquiries
                : null
            }
            caption="Waiting to be reviewed"
            icon={Inbox}
            tone="blue"
            onClick={() => {
              if (onOpenLeads) {
                onOpenLeads();
                return;
              }
              const heading = document.getElementById(
                'portfolio-dash-inquiries-title',
              );
              heading?.scrollIntoView({ block: 'start' });
              heading?.focus();
            }}
          />
          <Metric
            title="Answers ready"
            actionLabel="Manage published answers"
            value={publishedAnswers}
            caption="Customer questions covered"
            icon={MessageCircleMore}
            tone="purple"
            onClick={
              onOpenSettings
                ? () => {
                    onOpenSettings('assistant');
                  }
                : undefined
            }
          />
        </div>
        {summary.state.status === 'error' && (
          <ErrorCard
            label="overview"
            message={summary.state.message}
            onRetry={summary.reload}
          />
        )}
      </section>

      <section
        className="portfolio-dash-panel"
        aria-labelledby="portfolio-dash-requests-title"
      >
        <div className="portfolio-dash-panel-head">
          <div>
            <h2 id="portfolio-dash-requests-title">Meeting requests</h2>
          </div>
          {onOpenCalendar && (
            <button
              className="portfolio-dash-text-link"
              type="button"
              onClick={onOpenCalendar}
            >
              Review all <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {decision && (
          <p
            role={decision.error ? 'alert' : 'status'}
            className={decision.error ? 'inline-error' : 'success-banner'}
          >
            {decision.text}
          </p>
        )}
        {pendingMeetings.state.status === 'loading' ? (
          <LoadingCard label="requests" />
        ) : pendingMeetings.state.status === 'error' ? (
          <ErrorCard
            label="requests"
            message={pendingMeetings.state.message}
            onRetry={pendingMeetings.reload}
          />
        ) : pending.length === 0 ? (
          <Empty>{meetingRequestsEmptyMessage(policy?.mode ?? null)}</Empty>
        ) : (
          <table
            className="portfolio-appointment-requests"
            aria-label={pendingRequestsTableLabel(policy?.mode ?? null)}
          >
            <thead>
              <tr>
                <th scope="col">Customer and reason</th>
                <th scope="col">Requested time</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((meeting) => (
                <tr key={meeting.id}>
                  <td>
                    <strong>{meeting.customerName}</strong>
                    {meeting.customerEmail && (
                      <a
                        href={`mailto:${encodeURIComponent(meeting.customerEmail).replace('%40', '@')}`}
                      >
                        {meeting.customerEmail}
                      </a>
                    )}
                    {meeting.purpose && <p>{meeting.purpose}</p>}
                  </td>
                  <td>
                    {localDate(meeting.startsAt, timezone)}
                    <br />
                    {localTime(meeting.startsAt, timezone)}
                  </td>
                  <td>
                    {canManageDay && !readOnly ? (
                      <MaterialButton
                        type="button"
                        variant="contained"
                        size="small"
                        disabled={confirming !== null}
                        aria-label={`Confirm meeting for ${meeting.customerName}`}
                        onClick={() => {
                          void confirmMeeting(meeting.id);
                        }}
                      >
                        {confirming === meeting.id ? 'Confirming…' : 'Confirm'}
                      </MaterialButton>
                    ) : (
                      <span className="portfolio-dash-status waiting">
                        Pending
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="portfolio-dash-main-grid">
        <section
          className="portfolio-dash-panel"
          aria-labelledby="portfolio-dash-upcoming-title"
        >
          <div className="portfolio-dash-panel-head">
            <div>
              <h2 id="portfolio-dash-upcoming-title">Upcoming meetings</h2>
            </div>
            {onOpenCalendar && (
              <button
                className="portfolio-dash-text-link"
                type="button"
                onClick={onOpenCalendar}
              >
                View calendar <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          {upcomingMeetings.state.status === 'loading' ? (
            <LoadingCard label="meetings" />
          ) : upcomingMeetings.state.status === 'error' ? (
            <ErrorCard
              label="meetings"
              message={upcomingMeetings.state.message}
              onRetry={upcomingMeetings.reload}
            />
          ) : upcoming.length === 0 ? (
            <Empty>
              No confirmed meetings coming up. New bookings will appear here.
            </Empty>
          ) : (
            <ol className="portfolio-dash-rows">
              {upcoming.map((meeting) => (
                <li className="portfolio-dash-meeting" key={meeting.id}>
                  <span className="portfolio-dash-date-badge">
                    <strong>{localTime(meeting.startsAt, timezone)}</strong>
                    <small>{localDate(meeting.startsAt, timezone)}</small>
                  </span>
                  <div className="portfolio-dash-row-content">
                    <strong>{meeting.customerName}</strong>
                    {meeting.purpose && <span>{meeting.purpose}</span>}
                    {meeting.customerEmail && (
                      <a
                        href={`mailto:${encodeURIComponent(meeting.customerEmail).replace('%40', '@')}`}
                      >
                        {meeting.customerEmail}
                      </a>
                    )}
                  </div>
                  <span className="portfolio-dash-status confirmed">
                    Confirmed
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section
          className="portfolio-dash-panel"
          aria-labelledby="portfolio-dash-inquiries-title"
        >
          <div className="portfolio-dash-panel-head">
            <div>
              <h2 id="portfolio-dash-inquiries-title" tabIndex={-1}>
                Recent inquiries
              </h2>
            </div>
            {onOpenInbox && (
              <button
                className="portfolio-dash-text-link"
                type="button"
                onClick={() => {
                  onOpenInbox();
                }}
              >
                Open inbox <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(event) => {
                setShowClosed(event.target.checked);
                setInquiryPages([]);
                setSelectedInquiry(null);
              }}
            />
            Show closed inquiries
          </label>
          {inquiryMessage && (
            <p
              role={inquiryMessage.error ? 'alert' : 'status'}
              className={
                inquiryMessage.error
                  ? 'text-xs text-red-700 font-medium'
                  : 'text-xs text-emerald-700 font-medium'
              }
            >
              {inquiryMessage.text}
            </p>
          )}
          {inquiries.state.status === 'loading' ? (
            <LoadingCard label="inquiries" />
          ) : inquiries.state.status === 'error' ? (
            <ErrorCard
              label="inquiries"
              message={inquiries.state.message}
              onRetry={inquiries.reload}
            />
          ) : recentInquiries.length === 0 ? (
            <Empty>
              {showClosed
                ? 'No recently closed inquiries.'
                : 'No open inquiries. New customer inquiries will appear here.'}
            </Empty>
          ) : (
            <ul className="portfolio-dash-rows">
              {recentInquiries.map((inquiry) => (
                <li className="portfolio-dash-meeting" key={inquiry.id}>
                  <span
                    className="portfolio-dash-avatar message"
                    aria-hidden="true"
                  >
                    <MessageCircleMore size={18} />
                  </span>
                  <div className="portfolio-dash-row-content">
                    <button
                      type="button"
                      className="min-h-11 text-left font-semibold underline focus-visible:outline-2"
                      aria-expanded={selectedInquiry === inquiry.id}
                      aria-label={`View inquiry from ${inquiry.customerName?.trim() ? inquiry.customerName : inquiry.customerPhone}`}
                      onClick={() => {
                        setSelectedInquiry(
                          selectedInquiry === inquiry.id ? null : inquiry.id,
                        );
                      }}
                    >
                      {inquiry.customerName?.trim()
                        ? inquiry.customerName
                        : inquiry.customerPhone}
                    </button>
                    <span>{inquiry.subject || 'Customer inquiry'}</span>
                  </div>
                  <select
                    aria-label={`Status for ${inquiry.customerName?.trim() ? inquiry.customerName : inquiry.customerPhone}`}
                    className="min-h-11 rounded-md border border-slate-300 bg-white px-2 text-sm"
                    disabled={readOnly || inquiryPending}
                    value={inquiry.status}
                    onChange={(event) => {
                      const status = event.target.value;
                      if (
                        status === 'NEW' ||
                        status === 'FOLLOW_UP' ||
                        status === 'WON' ||
                        status === 'LOST'
                      ) {
                        void updateInquiry(inquiry.id, status);
                      }
                    }}
                  >
                    <option value="NEW">New</option>
                    <option value="FOLLOW_UP">Follow-up</option>
                    <option value="WON">Won</option>
                    <option value="LOST">Lost</option>
                  </select>
                </li>
              ))}
            </ul>
          )}
          {(inquiryPages.length > 0 || nextCursor) && (
            <nav className="flex flex-wrap gap-2" aria-label="Inquiry pages">
              <MaterialButton
                type="button"
                variant="outlined"
                disabled={inquiryPages.length === 0 || inquiryPending}
                onClick={() => {
                  setSelectedInquiry(null);
                  setInquiryPages((pages) => pages.slice(0, -1));
                }}
              >
                Previous
              </MaterialButton>
              <MaterialButton
                type="button"
                variant="outlined"
                disabled={!nextCursor || inquiryPending}
                onClick={() => {
                  if (!nextCursor) return;
                  setSelectedInquiry(null);
                  setInquiryPages((pages) => [...pages, nextCursor]);
                }}
              >
                Next
              </MaterialButton>
            </nav>
          )}
          {selectedInquiry && (
            <InquiryDetails
              key={selectedInquiry}
              {...access}
              id={selectedInquiry}
              onUnauthorized={onUnauthorized}
              onOpenInbox={onOpenInbox}
              readOnly={readOnly}
            />
          )}
        </section>

        <section
          className="portfolio-dash-panel portfolio-dash-setup"
          aria-labelledby="portfolio-dash-setup-title"
        >
          <div className="portfolio-dash-panel-head">
            <div>
              <h2 id="portfolio-dash-setup-title">Business readiness</h2>
            </div>
            {onOpenSettings && (
              <button
                className="portfolio-dash-text-link"
                type="button"
                onClick={() => {
                  onOpenSettings();
                }}
              >
                Settings <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="portfolio-dash-readiness">
            <div className="portfolio-dash-readiness-row">
              <span className="portfolio-dash-readiness-icon">
                <CalendarDays size={19} aria-hidden="true" />
              </span>
              <div>
                <strong>Booking availability</strong>
                <small>
                  {booking.state.status === 'ready'
                    ? bookingStatus.detail
                    : booking.state.status === 'error'
                      ? 'Booking settings unavailable'
                      : 'Checking availability…'}
                </small>
              </div>
              {booking.state.status === 'ready' && (
                <span
                  className={`portfolio-dash-status ${bookingStatus.ready ? 'confirmed' : 'waiting'}`}
                >
                  {bookingStatus.label}
                </span>
              )}
            </div>
            <div className="portfolio-dash-readiness-row">
              <span className="portfolio-dash-readiness-icon whatsapp">
                <MessageCircleMore size={19} aria-hidden="true" />
              </span>
              <div>
                <strong>WhatsApp Business</strong>
                <small>
                  {!canManageWhatsApp
                    ? 'View connection in Settings'
                    : connection.state.status === 'loading'
                      ? 'Checking connection…'
                      : connection.state.status === 'error'
                        ? 'Connection status unavailable'
                        : whatsappReady
                          ? (whatsApp?.displayPhoneNumber ??
                            'Business number connected')
                          : 'Connection needs attention'}
                </small>
              </div>
              {canManageWhatsApp && connection.state.status === 'ready' && (
                <span
                  className={`portfolio-dash-status ${whatsappReady ? 'confirmed' : 'waiting'}`}
                >
                  {whatsappReady ? 'Connected' : 'Review'}
                </span>
              )}
            </div>
            <div className="portfolio-dash-readiness-row">
              <span className="portfolio-dash-readiness-icon">
                <ShieldCheck size={19} aria-hidden="true" />
              </span>
              <div>
                <strong>Business timezone</strong>
                <small>{timezone}</small>
              </div>
              <span className="portfolio-dash-status neutral">Local</span>
            </div>
          </div>
        </section>
      </div>

      {/* Customer actions and readiness come before optional personal planning. */}
      {canManageDay && !readOnly && (
        <PortfolioDayTasks
          {...access}
          onUnauthorized={onUnauthorized}
          today={taskDate}
        />
      )}
    </div>
  );
}

type MetricTone = 'green' | 'amber' | 'blue' | 'purple';

function Metric({
  title,
  actionLabel,
  value,
  caption,
  icon: Icon,
  tone,
  onClick,
}: {
  title: string;
  actionLabel: string;
  value: number | null;
  caption: string;
  icon: LucideIcon;
  tone: MetricTone;
  onClick?: (() => void) | undefined;
}) {
  const body = (
    <>
      <span className={`portfolio-dash-metric-icon ${tone}`}>
        <Icon size={19} aria-hidden="true" />
      </span>
      <span className="portfolio-dash-metric-name">{title}</span>
      <strong className="portfolio-dash-metric-value">{value ?? '—'}</strong>
      <span className="portfolio-dash-metric-caption">{caption}</span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      className="portfolio-dash-metric clickable"
      onClick={onClick}
      aria-label={`${title}: ${String(value ?? 'unavailable')}. ${actionLabel}`}
    >
      {body}
      <ArrowUpRight
        className="portfolio-dash-metric-arrow"
        size={16}
        aria-hidden="true"
      />
    </button>
  ) : (
    <div className="portfolio-dash-metric">{body}</div>
  );
}

function InquiryDetails({
  id,
  onUnauthorized,
  onOpenInbox,
  readOnly,
  ...access
}: Access & {
  id: string;
  readOnly: boolean;
  onUnauthorized: () => void;
  onOpenInbox: ((conversationId?: string) => void) | undefined;
}) {
  const path = `/business/current/inquiries/${id}`;
  const details = useBusinessData(
    path,
    inquiryDetailSchema,
    access,
    onUnauthorized,
  );
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(
    null,
  );

  async function save() {
    if (draft === null) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiRequest(path, inquiryDetailSchema, {
        ...access,
        method: 'PATCH',
        body: { notes: draft },
      });
      setDraft(null);
      setNotice({ text: 'Private note saved.', error: false });
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401)
        onUnauthorized();
      setNotice({ text: businessErrorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  if (details.state.status === 'loading')
    return <LoadingCard label="inquiry details" />;
  if (details.state.status === 'error') {
    return (
      <ErrorCard
        label="inquiry details"
        message={details.state.message}
        onRetry={details.reload}
      />
    );
  }
  const inquiry = details.state.data;
  const isDirty = draft !== null && draft !== inquiry.notes;
  return (
    <section
      aria-label="Inquiry details"
      className="mt-3 grid gap-3 rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <h3 className="text-base font-semibold text-slate-900">
          Inquiry:{' '}
          {inquiry.customerName?.trim()
            ? inquiry.customerName
            : inquiry.customerPhone}
        </h3>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
          {inquiry.customerPhone}
        </span>
      </div>
      {inquiry.events.length > 0 ? (
        <ul className="grid max-h-48 gap-2 overflow-auto">
          {inquiry.events.map((event) => (
            <li key={event.id} className="break-words">
              {event.content}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">
          No message history recorded for this inquiry.
        </p>
      )}
      {inquiry.conversationId && onOpenInbox && (
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            onOpenInbox(inquiry.conversationId ?? undefined);
          }}
        >
          Open conversation
        </MaterialButton>
      )}
      <form
        className="grid gap-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
          Private note
          <textarea
            className="block w-full rounded border border-slate-300 p-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            maxLength={2000}
            rows={3}
            value={draft ?? inquiry.notes}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            readOnly={readOnly}
            disabled={busy}
          />
        </label>
        <div>
          <MaterialButton
            type="submit"
            variant="contained"
            color="primary"
            disabled={readOnly || busy || !isDirty}
          >
            {busy ? 'Saving…' : 'Save note'}
          </MaterialButton>
        </div>
        {notice && (
          <p
            role={notice.error ? 'alert' : 'status'}
            className={
              notice.error
                ? 'text-xs text-red-700 font-medium'
                : 'text-xs text-emerald-700 font-medium'
            }
          >
            {notice.text}
          </p>
        )}
      </form>
    </section>
  );
}
