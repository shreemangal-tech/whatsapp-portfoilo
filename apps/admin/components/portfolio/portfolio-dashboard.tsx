'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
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
import {
  ActivityMixBar,
  InteractiveMetricCard,
  MotionPanel,
  ReadinessRing,
  SkeletonList,
  useSpotlightPointer,
} from './portfolio-dashboard-ui';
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
        <div
          role="alert"
          className="portfolio-inquiry-notification-bar is-error"
        >
          <div className="portfolio-inquiry-notification-text">
            <CircleAlert size={18} aria-hidden="true" />
            <span>Couldn’t check new inquiries.</span>
          </div>
          <MaterialButton
            type="button"
            variant="outlined"
            size="small"
            onClick={reload}
          >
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
            size="small"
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
        <div
          role="alert"
          className="portfolio-inquiry-notification-bar is-error"
        >
          <div className="portfolio-inquiry-notification-text">
            <CircleAlert size={18} aria-hidden="true" />
            <span>Couldn’t check for conversations that need a reply.</span>
          </div>
          <MaterialButton
            type="button"
            variant="outlined"
            size="small"
            onClick={reload}
          >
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
          <MaterialButton
            type="button"
            variant="contained"
            size="small"
            onClick={onReview}
          >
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

function customerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts.at(0);
  if (!first) return '?';
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  const last = parts.at(-1) ?? '';
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function LoadingCard({ label }: { label: string }) {
  return <SkeletonList label={label} rows={label === 'requests' ? 2 : 3} />;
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
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const onHeroPointerMove = useSpotlightPointer();

  useEffect(() => {
    if (!refreshing) return;
    const timer = window.setTimeout(() => {
      setRefreshing(false);
    }, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [refreshing]);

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
  const checksTotal = canManageWhatsApp ? 3 : 2;
  const checksReady =
    (booking.state.status === 'ready' && bookingStatus.ready ? 1 : 0) +
    (canManageWhatsApp
      ? connection.state.status === 'ready' && whatsappReady
        ? 1
        : 0
      : 0) +
    (publishedAnswers !== null && publishedAnswers > 0 ? 1 : 0);
  const summaryValues =
    summary.state.status === 'ready' ? summary.state.data : null;
  const maxWorkload = Math.max(
    1,
    summaryValues?.todayMeetings ?? 0,
    summaryValues?.pendingMeetings ?? 0,
    summaryValues?.newInquiries ?? 0,
    publishedAnswers ?? 0,
  );
  const jumpToInquiries = () => {
    if (onOpenLeads) {
      onOpenLeads();
      return;
    }
    const heading = document.getElementById('portfolio-dash-inquiries-title');
    heading?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    heading?.focus();
  };
  const jumpToRequests = () => {
    const heading = document.getElementById('portfolio-dash-requests-title');
    heading?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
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
          className="portfolio-dash-setup-alert"
          aria-label="Next setup step"
          role="status"
        >
          <span className="portfolio-dash-setup-alert-icon" aria-hidden="true">
            <AlertTriangle size={19} />
          </span>
          <div className="portfolio-dash-setup-alert-copy">
            <h2>{nextStep.title}</h2>
            <p>{nextStep.detail}</p>
          </div>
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
        onPointerMove={onHeroPointerMove}
      >
        <div className="portfolio-dash-hero-aura" aria-hidden="true" />
        <div className="portfolio-dash-hero-copy">
          <div className="portfolio-dash-hero-meta">
            <span className="portfolio-dash-kicker">{today}</span>
            {canManageWhatsApp && connection.state.status === 'ready' && (
              <span
                className={`portfolio-dash-live-pill ${whatsappReady ? 'live' : 'attention'}`}
              >
                <span className="portfolio-dash-live-dot" aria-hidden="true" />
                {whatsappReady ? 'WhatsApp live' : 'Setup needed'}
              </span>
            )}
          </div>
          <h1 id="business-dashboard-heading">Welcome to {businessName}</h1>
          <p className="portfolio-dash-hero-sub">
            Bookings, WhatsApp leads, and automated readiness in {timezone}.
          </p>
          {(onOpenCalendar ?? onOpenInbox ?? onOpenLeads ?? onOpenSettings) && (
            <div
              className="portfolio-dash-hero-actions"
              aria-label="Workspace shortcuts"
            >
              {onOpenCalendar && (
                <button
                  type="button"
                  className="portfolio-dash-hero-chip"
                  onClick={onOpenCalendar}
                >
                  <CalendarDays size={15} aria-hidden="true" />
                  <span>Calendar</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              )}
              {onOpenInbox && (
                <button
                  type="button"
                  className="portfolio-dash-hero-chip"
                  onClick={() => {
                    onOpenInbox();
                  }}
                >
                  <Inbox size={15} aria-hidden="true" />
                  <span>Inbox</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              )}
              {onOpenLeads && (
                <button
                  type="button"
                  className="portfolio-dash-hero-chip"
                  onClick={onOpenLeads}
                >
                  <MessageCircleMore size={15} aria-hidden="true" />
                  <span>Leads</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              )}
              {onOpenSettings && (
                <button
                  type="button"
                  className="portfolio-dash-hero-chip"
                  onClick={() => {
                    onOpenSettings('assistant');
                  }}
                >
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>Assistant setup</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
        <div className="portfolio-dash-hero-aside">
          <div className="portfolio-dash-hero-aside-head">
            <small>Next confirmed meeting</small>
            {nextMeeting && (
              <span className="portfolio-dash-hero-badge">
                <CheckCircle2 size={12} aria-hidden="true" />
                Confirmed
              </span>
            )}
          </div>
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
              {nextMeeting.purpose && (
                <span className="portfolio-dash-hero-purpose">
                  {nextMeeting.purpose}
                </span>
              )}
            </>
          ) : (
            <>
              <strong>No upcoming meetings</strong>
              <span>
                {checksReady === checksTotal
                  ? 'All setup checks are green and ready for customers.'
                  : `${String(checksReady)} of ${String(checksTotal)} setup checks completed.`}
              </span>
            </>
          )}
        </div>
      </section>

      <section
        className="portfolio-dash-overview"
        aria-labelledby="portfolio-dash-stats-title"
      >
        <div className="portfolio-dash-section-head">
          <div className="portfolio-dash-section-title">
            <h2 id="portfolio-dash-stats-title">Your business today</h2>
            {lastSyncedAt && (
              <span className="portfolio-dash-synced-tag" aria-live="polite">
                Updated {lastSyncedAt}
              </span>
            )}
          </div>
          <button
            type="button"
            className={`portfolio-dash-icon-button${refreshing ? ' is-refreshing' : ''}`}
            aria-label="Refresh dashboard"
            onClick={() => {
              setRefreshing(true);
              setLastSyncedAt(localTime(new Date(), timezone));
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
          <InteractiveMetricCard
            index={0}
            title="Meetings today"
            actionLabel="Open calendar"
            value={summaryValues ? summaryValues.todayMeetings : null}
            caption="Confirmed for today"
            icon={CalendarCheck2}
            tone="green"
            barRatio={(summaryValues?.todayMeetings ?? 0) / maxWorkload}
            onClick={onOpenCalendar}
          />
          <InteractiveMetricCard
            index={1}
            title="Pending requests"
            actionLabel="Review meeting requests"
            value={summaryValues ? summaryValues.pendingMeetings : null}
            caption={pendingRequestsCaption(policy?.mode ?? null)}
            icon={Clock3}
            tone="amber"
            barRatio={(summaryValues?.pendingMeetings ?? 0) / maxWorkload}
            onClick={onOpenCalendar}
          />
          <InteractiveMetricCard
            index={2}
            title="New inquiries"
            actionLabel={
              onOpenLeads ? 'Open Leads' : 'Jump to recent inquiries'
            }
            value={summaryValues ? summaryValues.newInquiries : null}
            caption="Waiting to be reviewed"
            icon={Inbox}
            tone="blue"
            barRatio={(summaryValues?.newInquiries ?? 0) / maxWorkload}
            onClick={jumpToInquiries}
          />
          <InteractiveMetricCard
            index={3}
            title="Answers ready"
            actionLabel="Manage published answers"
            value={publishedAnswers}
            caption="Customer questions covered"
            icon={MessageCircleMore}
            tone="purple"
            barRatio={(publishedAnswers ?? 0) / maxWorkload}
            onClick={
              onOpenSettings
                ? () => {
                    onOpenSettings('assistant');
                  }
                : undefined
            }
          />
        </div>
        <ActivityMixBar
          todayMeetings={summaryValues ? summaryValues.todayMeetings : null}
          pendingMeetings={summaryValues ? summaryValues.pendingMeetings : null}
          newInquiries={summaryValues ? summaryValues.newInquiries : null}
          publishedAnswers={publishedAnswers}
          onSelectToday={onOpenCalendar}
          onSelectPending={pending.length > 0 ? jumpToRequests : onOpenCalendar}
          onSelectInquiries={jumpToInquiries}
        />
        {summary.state.status === 'error' && (
          <ErrorCard
            label="overview"
            message={summary.state.message}
            onRetry={summary.reload}
          />
        )}
      </section>

      <MotionPanel
        index={0}
        className="portfolio-dash-panel"
        labelledBy="portfolio-dash-requests-title"
      >
        <div className="portfolio-dash-panel-head">
          <div className="portfolio-dash-heading-group">
            <h2 id="portfolio-dash-requests-title" tabIndex={-1}>
              Meeting requests
            </h2>
            {pending.length > 0 && (
              <span className="portfolio-dash-count-badge amber">
                {pending.length} pending
              </span>
            )}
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
                    <div className="portfolio-request-customer">
                      <span
                        className="portfolio-dash-avatar"
                        aria-hidden="true"
                      >
                        {customerInitials(meeting.customerName)}
                      </span>
                      <div className="portfolio-dash-row-content">
                        <strong>{meeting.customerName}</strong>
                        {meeting.customerEmail && (
                          <a
                            href={`mailto:${encodeURIComponent(meeting.customerEmail).replace('%40', '@')}`}
                          >
                            {meeting.customerEmail}
                          </a>
                        )}
                        {meeting.purpose && <p>{meeting.purpose}</p>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="portfolio-request-time">
                      <strong>{localDate(meeting.startsAt, timezone)}</strong>
                      <small>{localTime(meeting.startsAt, timezone)}</small>
                    </span>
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
      </MotionPanel>

      <div className="portfolio-dash-main-grid">
        <MotionPanel
          index={1}
          className="portfolio-dash-panel"
          labelledBy="portfolio-dash-upcoming-title"
        >
          <div className="portfolio-dash-panel-head">
            <div className="portfolio-dash-heading-group">
              <h2 id="portfolio-dash-upcoming-title">Upcoming meetings</h2>
              {upcoming.length > 0 && (
                <span className="portfolio-dash-count-badge green">
                  {upcoming.length}
                </span>
              )}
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
            <ol className="portfolio-dash-rows portfolio-dash-timeline">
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
        </MotionPanel>

        <MotionPanel
          index={2}
          className="portfolio-dash-panel"
          labelledBy="portfolio-dash-inquiries-title"
        >
          <div className="portfolio-dash-panel-head">
            <div className="portfolio-dash-heading-group">
              <h2 id="portfolio-dash-inquiries-title" tabIndex={-1}>
                Recent inquiries
              </h2>
              {recentInquiries.length > 0 && (
                <span className="portfolio-dash-count-badge blue">
                  {recentInquiries.length}
                </span>
              )}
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
          <label className="portfolio-dash-switch">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(event) => {
                setShowClosed(event.target.checked);
                setInquiryPages([]);
                setSelectedInquiry(null);
              }}
            />
            <span className="portfolio-dash-switch-track" aria-hidden="true">
              <span className="portfolio-dash-switch-thumb" />
            </span>
            <span className="portfolio-dash-switch-label">
              Show closed inquiries
            </span>
          </label>
          {inquiryMessage && (
            <p
              role={inquiryMessage.error ? 'alert' : 'status'}
              className={
                inquiryMessage.error ? 'inline-error' : 'success-banner'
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
                <li
                  className={`portfolio-dash-meeting portfolio-inquiry-row${selectedInquiry === inquiry.id ? ' is-selected' : ''}`}
                  key={inquiry.id}
                >
                  <span
                    className="portfolio-dash-avatar message"
                    aria-hidden="true"
                  >
                    {inquiry.customerName?.trim() ? (
                      customerInitials(inquiry.customerName)
                    ) : (
                      <MessageCircleMore size={18} />
                    )}
                  </span>
                  <div className="portfolio-dash-row-content">
                    <button
                      type="button"
                      className="portfolio-inquiry-name-btn"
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
                    className={`portfolio-dash-status-select status-${inquiry.status.toLowerCase()}`}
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
            <nav
              className="portfolio-dash-pagination"
              aria-label="Inquiry pages"
            >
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
        </MotionPanel>

        <MotionPanel
          index={3}
          className="portfolio-dash-panel portfolio-dash-setup"
          labelledBy="portfolio-dash-setup-title"
        >
          <div className="portfolio-dash-panel-head">
            <div className="portfolio-dash-readiness-heading">
              <ReadinessRing
                readyCount={checksReady}
                totalCount={checksTotal}
              />
              <div>
                <h2 id="portfolio-dash-setup-title">Business readiness</h2>
                <p className="portfolio-dash-readiness-sub">
                  {checksReady} of {checksTotal} core channels verified
                </p>
              </div>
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
            {onOpenSettings && !readOnly ? (
              <button
                type="button"
                className="portfolio-dash-readiness-row clickable"
                onClick={() => {
                  onOpenSettings('booking');
                }}
              >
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
              </button>
            ) : (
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
            )}
            {onOpenSettings && !readOnly && canManageWhatsApp ? (
              <button
                type="button"
                className="portfolio-dash-readiness-row clickable"
                onClick={() => {
                  onOpenSettings('whatsapp');
                }}
              >
                <span className="portfolio-dash-readiness-icon whatsapp">
                  <MessageCircleMore size={19} aria-hidden="true" />
                </span>
                <div>
                  <strong>WhatsApp Business</strong>
                  <small>
                    {connection.state.status === 'loading'
                      ? 'Checking connection…'
                      : connection.state.status === 'error'
                        ? 'Connection status unavailable'
                        : whatsappReady
                          ? (whatsApp?.displayPhoneNumber ??
                            'Business number connected')
                          : 'Connection needs attention'}
                  </small>
                </div>
                {connection.state.status === 'ready' && (
                  <span
                    className={`portfolio-dash-status ${whatsappReady ? 'confirmed' : 'waiting'}`}
                  >
                    {whatsappReady ? 'Connected' : 'Review'}
                  </span>
                )}
              </button>
            ) : (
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
            )}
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
        </MotionPanel>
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
    <section aria-label="Inquiry details" className="portfolio-inquiry-drawer">
      <div className="portfolio-inquiry-drawer-head">
        <h3>
          Inquiry:{' '}
          {inquiry.customerName?.trim()
            ? inquiry.customerName
            : inquiry.customerPhone}
        </h3>
        <span className="portfolio-inquiry-phone-pill">
          {inquiry.customerPhone}
        </span>
      </div>
      {inquiry.events.length > 0 ? (
        <ul className="portfolio-inquiry-events">
          {inquiry.events.map((event) => (
            <li key={event.id} className="portfolio-inquiry-event">
              <span
                className="portfolio-inquiry-event-dot"
                aria-hidden="true"
              />
              <span>{event.content}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="portfolio-dash-empty-inline">
          No message history recorded for this inquiry.
        </p>
      )}
      {inquiry.conversationId && onOpenInbox && (
        <div>
          <MaterialButton
            type="button"
            variant="outlined"
            onClick={() => {
              onOpenInbox(inquiry.conversationId ?? undefined);
            }}
          >
            Open conversation
          </MaterialButton>
        </div>
      )}
      <form
        className="portfolio-inquiry-note-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="portfolio-inquiry-note-label">
          <span>
            Private note
            {isDirty && (
              <small className="portfolio-dirty-badge">Unsaved</small>
            )}
          </span>
          <textarea
            className="portfolio-inquiry-textarea"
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
            className={notice.error ? 'inline-error' : 'success-banner'}
          >
            {notice.text}
          </p>
        )}
      </form>
    </section>
  );
}
