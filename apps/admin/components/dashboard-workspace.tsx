'use client';

import { MaterialPanel } from './ui/material-controls';
import { MaterialButton, MaterialInput } from './ui/material-controls';
import { useEffect, useState } from 'react';
import {
  CalendarClock,
  CircleAlert,
  MessageCircleMore,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import {
  dashboardAnalyticsSchema,
  ownerDashboardOverviewSchema,
  type ClinicRole,
  type DashboardAnalytics,
} from '@clinic/contracts';

import {
  appointmentDateTimeLabel,
  appointmentDisplayStart,
  dateInTimezone,
} from '../lib/appointment-view';
import { ApiRequestError, apiRequest, errorMessage } from '../lib/api-client';
import { patientMessageFailureText } from '../lib/dashboard-view';
import { conversationHandlingLabel } from './dashboard/dashboard-runtime';
import {
  OwnerDashboardOverviewPanel,
  type OwnerOverviewState,
} from './dashboard/owner-dashboard-overview';

type DashboardState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; dashboard: DashboardAnalytics };

export function DashboardWorkspace({
  clinicId,
  clinicRole,
  clinicTimezone,
  onOpenAppointments,
  onOpenDoctors,
  onOpenInbox,
  onOpenServices,
  onOpenSettings,
  onUnauthorized,
  ownerOverviewAvailable = false,
  token,
}: {
  clinicId: string;
  clinicRole: ClinicRole;
  clinicTimezone: string;
  onOpenAppointments: () => void;
  onOpenDoctors: () => void;
  onOpenInbox: (conversationId?: string) => void;
  onOpenServices: () => void;
  onOpenSettings: () => void;
  onUnauthorized: () => void;
  ownerOverviewAvailable?: boolean;
  token: string;
}) {
  const [date, setDate] = useState(() =>
    dateInTimezone(new Date(), clinicTimezone),
  );
  const [reload, setReload] = useState(0);
  const [ownerReload, setOwnerReload] = useState(0);
  const [state, setState] = useState<DashboardState>({ status: 'loading' });
  const [ownerState, setOwnerState] = useState<OwnerOverviewState>({
    status: 'loading',
  });

  useEffect(() => {
    setDate(dateInTimezone(new Date(), clinicTimezone));
  }, [clinicId, clinicTimezone]);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void apiRequest(
      `/analytics/dashboard?date=${encodeURIComponent(date)}`,
      dashboardAnalyticsSchema,
      { clinicId, signal: controller.signal, token },
    )
      .then((dashboard) => {
        setState({ dashboard, status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setState({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, date, onUnauthorized, reload, token]);

  useEffect(() => {
    if (clinicRole !== 'OWNER' || !ownerOverviewAvailable) return;
    const controller = new AbortController();
    setOwnerState({ status: 'loading' });
    void apiRequest('/analytics/owner-overview', ownerDashboardOverviewSchema, {
      clinicId,
      signal: controller.signal,
      token,
    })
      .then((overview) => {
        setOwnerState({ overview, status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setOwnerState({
          message:
            reason instanceof ApiRequestError
              ? reason.message
              : 'Owner status is temporarily unavailable.',
          status: 'error',
        });
      });
    return () => {
      controller.abort();
    };
  }, [
    clinicId,
    clinicRole,
    onUnauthorized,
    ownerOverviewAvailable,
    ownerReload,
    token,
  ]);

  const today = dateInTimezone(new Date(), clinicTimezone);

  return (
    <div className="workspace-content dashboard-workspace">
      <section className="page-heading dashboard-heading">
        <div>
          <p className="section-kicker">
            {clinicRole === 'OWNER' ? 'Owner overview' : 'Clinic overview'}
          </p>
          <h1>Dashboard</h1>
          <p>
            {date === today
              ? clinicRole === 'OWNER'
                ? "Today's operations, clinic readiness, and anything needing your attention."
                : "Today's clinic activity and items needing attention."
              : `Clinic activity for ${formatDateLabel(date)}.`}
          </p>
        </div>
        <div className="dashboard-date-actions">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={date === today}
            type="button"
            onClick={() => {
              setDate(today);
            }}
          >
            Today
          </MaterialButton>
          <label>
            <span>Date</span>
            <MaterialInput
              type="date"
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
              }}
            />
          </label>
          <MaterialButton
            variant="outlined"
            color="secondary"
            aria-label="Refresh dashboard"
            className="refresh-button"
            type="button"
            onClick={() => {
              setReload((value) => value + 1);
              if (clinicRole === 'OWNER') {
                setOwnerReload((value) => value + 1);
              }
            }}
          >
            <RefreshCw aria-hidden="true" size={18} /> Refresh
          </MaterialButton>
        </div>
      </section>

      {state.status === 'loading' ? (
        <DashboardSkeleton />
      ) : state.status === 'error' ? (
        <section className="collection-state error-collection">
          <CircleAlert aria-hidden="true" size={28} />
          <h2>Dashboard could not be loaded</h2>
          <p>{state.message}</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
          >
            Try again
          </MaterialButton>
        </section>
      ) : (
        <DashboardContent
          dashboard={state.dashboard}
          onOpenAppointments={onOpenAppointments}
          onOpenInbox={onOpenInbox}
        />
      )}

      {clinicRole === 'OWNER' && ownerOverviewAvailable && (
        <OwnerDashboardOverviewPanel
          onOpenDoctors={onOpenDoctors}
          onOpenServices={onOpenServices}
          onOpenSettings={onOpenSettings}
          onRetry={() => {
            setOwnerReload((value) => value + 1);
          }}
          state={ownerState}
        />
      )}
    </div>
  );
}

function DashboardContent({
  dashboard,
  onOpenAppointments,
  onOpenInbox,
}: {
  dashboard: DashboardAnalytics;
  onOpenAppointments: () => void;
  onOpenInbox: (conversationId?: string) => void;
}) {
  const priorityCards = [
    {
      action: () => {
        onOpenInbox();
      },
      actionLabel: 'Open inbox',
      label: 'Needs staff now',
      tone: 'handoff',
      value: dashboard.handoffWaiting,
    },
    {
      action: onOpenAppointments,
      actionLabel: 'Open appointments',
      label: 'Appointments that day',
      tone: 'total',
      value: dashboard.counts.total,
    },
    {
      action: onOpenAppointments,
      actionLabel: 'Open appointments',
      label: 'Confirmed that day',
      tone: 'confirmed',
      value: dashboard.counts.confirmed,
    },
    {
      action: onOpenAppointments,
      actionLabel: 'Open appointments',
      label: 'Pending that day',
      tone: 'pending',
      value: dashboard.counts.pending,
    },
  ] as const;
  const outcomes = [
    ['Completed', dashboard.counts.completed],
    ['Cancelled', dashboard.counts.cancelled],
    ['No-show', dashboard.counts.noShow],
  ] as const;

  return (
    <>
      <section
        aria-label="Daily summary"
        className="metric-grid dashboard-action-metrics"
      >
        {priorityCards.map((card) => (
          <MaterialButton
            className={`metric-card metric-${card.tone} dashboard-metric-button`}
            key={card.label}
            type="button"
            onClick={card.action}
          >
            <span>{card.label}</span>
            <strong>{card.value}</strong>
            <small>{card.actionLabel} →</small>
          </MaterialButton>
        ))}
      </section>

      <section aria-label="Daily outcomes" className="outcome-summary">
        <span>Day outcomes</span>
        {outcomes.map(([label, value]) => (
          <div key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </section>

      <div className="dashboard-grid">
        <MaterialPanel className="dashboard-panel dashboard-panel-wide">
          <PanelHeading
            kicker="Coming up"
            title="Next appointments"
            action="View schedule"
            onAction={onOpenAppointments}
          />
          {dashboard.upcomingAppointments.length === 0 ? (
            <PanelEmpty
              icon={CalendarClock}
              text="No upcoming confirmed or pending appointments."
            />
          ) : (
            <div className="dashboard-list">
              {dashboard.upcomingAppointments.map((appointment) => (
                <MaterialButton
                  className="dashboard-list-row dashboard-clickable-row"
                  key={appointment.id}
                  type="button"
                  onClick={onOpenAppointments}
                >
                  <time dateTime={appointmentDisplayStart(appointment)}>
                    {appointmentDateTimeLabel(appointment, dashboard.timezone)}
                  </time>
                  <div>
                    <strong>
                      {appointment.patientName ?? appointment.patientPhone}
                    </strong>
                    <span>
                      {appointment.serviceName ?? 'General appointment'} ·{' '}
                      {appointment.doctorName}
                    </span>
                  </div>
                  <span
                    className={`status-badge status-${appointment.status.toLowerCase()}`}
                  >
                    {appointment.status === 'HELD' ? 'Pending' : 'Confirmed'}
                  </span>
                </MaterialButton>
              ))}
            </div>
          )}
        </MaterialPanel>

        <MaterialPanel className="dashboard-panel">
          <PanelHeading
            kicker="Selected date"
            title="Conversations that day"
            action="Open inbox"
            onAction={() => {
              onOpenInbox();
            }}
          />
          {dashboard.recentConversations.length === 0 ? (
            <PanelEmpty
              icon={MessageCircleMore}
              text="No patient conversations on this date."
            />
          ) : (
            <div className="dashboard-list compact-list">
              {dashboard.recentConversations.map((conversation) => (
                <MaterialButton
                  className="conversation-summary-row dashboard-clickable-row"
                  key={conversation.id}
                  type="button"
                  onClick={() => {
                    onOpenInbox(conversation.id);
                  }}
                >
                  <div>
                    <strong>
                      {conversation.patientName ?? conversation.patientPhone}
                    </strong>
                    <span>
                      {conversation.lastMessagePreview ?? 'No message preview'}
                    </span>
                  </div>
                  <div className="conversation-signals">
                    <span>
                      {conversationHandlingLabel(conversation.handling)}
                    </span>
                    {conversation.unreadCount > 0 && (
                      <b>{conversation.unreadCount}</b>
                    )}
                  </div>
                </MaterialButton>
              ))}
            </div>
          )}
        </MaterialPanel>

        <MaterialPanel className="dashboard-panel attention-panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Selected date</p>
              <h2>Message failures that day</h2>
            </div>
          </div>
          {dashboard.messageFailures.length === 0 ? (
            <PanelEmpty
              icon={TriangleAlert}
              text="No message delivery issues on this date."
            />
          ) : (
            <div className="dashboard-list compact-list">
              {dashboard.messageFailures.map((failure) => (
                <MaterialButton
                  className="failure-row dashboard-clickable-row"
                  key={failure.id}
                  type="button"
                  onClick={() => {
                    onOpenInbox(failure.conversationId);
                  }}
                >
                  <TriangleAlert aria-hidden="true" size={18} />
                  <div>
                    <strong>
                      {failure.patientName ?? failure.patientPhone}
                    </strong>
                    <span>
                      {patientMessageFailureText(failure.failureCode)}
                    </span>
                  </div>
                  <small>Open conversation →</small>
                </MaterialButton>
              ))}
            </div>
          )}
        </MaterialPanel>
      </div>
    </>
  );
}

function PanelHeading({
  action,
  kicker,
  onAction,
  title,
}: {
  action: string;
  kicker: string;
  onAction: () => void;
  title: string;
}) {
  return (
    <div className="panel-heading">
      <div>
        <p className="section-kicker">{kicker}</p>
        <h2>{title}</h2>
      </div>
      <MaterialButton type="button" onClick={onAction}>
        {action}
      </MaterialButton>
    </div>
  );
}

function PanelEmpty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="panel-empty">
      <Icon aria-hidden="true" size={22} />
      <span>{text}</span>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-label="Loading dashboard">
      <div className="metric-grid">
        {[1, 2, 3, 4].map((value) => (
          <div className="metric-card skeleton-card" key={value}>
            <div className="skeleton skeleton-line-short" />
            <div className="skeleton dashboard-number-skeleton" />
          </div>
        ))}
      </div>
      <div className="dashboard-grid dashboard-skeleton-grid">
        {[1, 2, 3].map((value) => (
          <div className="dashboard-panel skeleton-card" key={value}>
            <div className="skeleton skeleton-line-long" />
            <div className="skeleton skeleton-line-short" />
          </div>
        ))}
      </div>
    </div>
  );
}

function formatDateLabel(value: string): string {
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`));
}
