'use client';

import { MaterialPanel } from '../ui/material-controls';
import { MaterialAnchor } from '../ui/material-controls';
import { MaterialButton } from '../ui/material-controls';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  CalendarDays,
  Clock3,
  ExternalLink,
  LogOut,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  TicketCheck,
} from 'lucide-react';

import {
  patientPortalAppointmentSchema,
  portalCsrfSchema,
  type PatientPortalAppointment,
} from '@clinic/contracts';

import { getApiOrigin } from '../../lib/api-url';
import {
  directionsUrl,
  portalDateLabel,
  portalFeeLabel,
  portalTokenFromHash,
} from './portal-runtime';
import { PortalActions } from './portal-actions';

type PortalState =
  | { status: 'loading' }
  | { status: 'ready'; value: PatientPortalAppointment }
  | { status: 'error' }
  | { status: 'signed-out' };

const endpoint = `${getApiOrigin()}/api/v1/patient-portal`;

export function PatientPortal() {
  const [state, setState] = useState<PortalState>({ status: 'loading' });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const mounted = useRef(true);

  const loadAppointment = useCallback(async (portalToken?: string) => {
    const response = await fetch(
      portalToken === undefined
        ? `${endpoint}/appointment`
        : `${endpoint}/exchange`,
      {
        cache: 'no-store',
        credentials: 'include',
        ...(portalToken === undefined
          ? {}
          : {
              body: JSON.stringify({ portalToken }),
              headers: { 'Content-Type': 'application/json' },
              method: 'POST',
            }),
      },
    );
    if (!response.ok) throw new Error('Portal access failed.');
    return patientPortalAppointmentSchema.parse(await response.json());
  }, []);

  useEffect(() => {
    mounted.current = true;
    const portalToken = portalTokenFromHash(window.location.hash);
    if (window.location.hash !== '') {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
    }
    void loadAppointment(portalToken ?? undefined)
      .then((value) => {
        if (mounted.current) setState({ status: 'ready', value });
      })
      .catch(() => {
        if (mounted.current) setState({ status: 'error' });
      });
    return () => {
      mounted.current = false;
    };
  }, [loadAppointment]);

  const refreshAppointment = useCallback(async () => {
    setIsRefreshing(true);
    setRefreshError('');
    try {
      const value = await loadAppointment();
      if (mounted.current) setState({ status: 'ready', value });
    } catch {
      if (mounted.current) {
        setRefreshError(
          'Queue status could not be refreshed. The last known values are still shown.',
        );
      }
      throw new Error('Portal refresh failed.');
    } finally {
      if (mounted.current) setIsRefreshing(false);
    }
  }, [loadAppointment]);

  const isTokenQueue =
    state.status === 'ready' &&
    state.value.appointment.bookingMode === 'TOKEN_QUEUE';

  useEffect(() => {
    if (!isTokenQueue) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void refreshAppointment().catch(() => undefined);
    }, 30_000);
    return () => {
      window.clearInterval(interval);
    };
  }, [isTokenQueue, refreshAppointment]);

  if (state.status === 'loading') return <PortalLoading />;
  if (state.status === 'error')
    return (
      <PortalError
        retry={() => {
          window.location.reload();
        }}
      />
    );
  if (state.status === 'signed-out') return <PortalSignedOut />;

  const { appointment, lastUpdatedAt } = state.value;
  const mapUrl = directionsUrl(appointment.clinic);
  const fee = portalFeeLabel(appointment.service);
  return (
    <main className="portal-shell" id="main-content" tabIndex={-1}>
      <header className="portal-brand">
        <span aria-hidden="true">CR</span>
        <div>
          <strong>{appointment.clinic.name}</strong>
          <small>Secure appointment access</small>
        </div>
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="portal-quiet-button"
          onClick={() => {
            void fetch(`${endpoint}/csrf`, {
              cache: 'no-store',
              credentials: 'include',
            })
              .then(async (response) => {
                if (!response.ok) throw new Error('CSRF unavailable.');
                const { csrfToken } = portalCsrfSchema.parse(
                  await response.json(),
                );
                return fetch(`${endpoint}/logout`, {
                  body: JSON.stringify({}),
                  credentials: 'include',
                  headers: {
                    'Content-Type': 'application/json',
                    'X-Portal-CSRF': csrfToken,
                  },
                  method: 'POST',
                });
              })
              .catch(() => undefined)
              .finally(() => {
                setState({ status: 'signed-out' });
              });
          }}
          type="button"
        >
          <LogOut aria-hidden="true" size={17} /> Log out
        </MaterialButton>
      </header>

      <MaterialPanel className="portal-card" aria-labelledby="portal-title">
        <p className="portal-eyebrow">
          <ShieldCheck aria-hidden="true" size={17} /> Appointment details
        </p>
        <h1 id="portal-title">{statusTitle(appointment.status)}</h1>
        <p className="portal-reference">
          Booking reference <strong>{appointment.bookingReference}</strong>
        </p>

        {appointment.bookingMode === 'TOKEN_QUEUE' ? (
          <div className="portal-token-panel" aria-live="polite">
            <div>
              <span>Your token</span>
              <strong>{appointment.token.yourTokenNumber}</strong>
            </div>
            <div>
              <span>Now serving</span>
              <strong>{appointment.token.currentTokenNumber ?? '—'}</strong>
            </div>
            <div>
              <span>Patients ahead</span>
              <strong>{appointment.token.patientsAhead}</strong>
            </div>
            <small>
              <RefreshCw aria-hidden="true" size={14} /> Updated{' '}
              {new Date(lastUpdatedAt).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </small>
            <MaterialButton
              className="portal-refresh-button"
              disabled={isRefreshing}
              onClick={() => {
                void refreshAppointment().catch(() => undefined);
              }}
              type="button"
            >
              <RefreshCw aria-hidden="true" size={15} />
              {isRefreshing ? 'Refreshing…' : 'Refresh queue'}
            </MaterialButton>
            {refreshError !== '' && (
              <p className="portal-refresh-error" role="alert">
                {refreshError}
              </p>
            )}
          </div>
        ) : null}

        <dl className="portal-details">
          <Detail
            icon={<CalendarDays />}
            label="Date"
            value={portalDateLabel(appointment.localDate)}
          />
          <Detail
            icon={<Clock3 />}
            label={
              appointment.bookingMode === 'TOKEN_QUEUE' ? 'Session' : 'Time'
            }
            value={
              appointment.bookingMode === 'TOKEN_QUEUE'
                ? `${appointment.tokenSession.startLocalTime}–${appointment.tokenSession.endLocalTime}`
                : `${appointment.timeSlot.startLocalTime}–${appointment.timeSlot.endLocalTime}`
            }
          />
          <Detail
            icon={<Stethoscope />}
            label="Doctor"
            value={`${appointment.doctor.name}${appointment.doctor.specialization === null ? '' : ` · ${appointment.doctor.specialization}`}`}
          />
          <Detail
            icon={<TicketCheck />}
            label="Service"
            value={`${appointment.service?.name ?? 'Appointment'}${fee === null ? '' : ` · ${fee}`}`}
          />
        </dl>

        <div className="portal-patient-note">
          Appointment for{' '}
          <strong>{appointment.patient.displayName ?? 'Patient'}</strong>
          <span>WhatsApp {appointment.patient.maskedWhatsapp}</span>
        </div>

        <PortalActions
          endpoint={endpoint}
          portal={state.value}
          onChanged={(value) => {
            setState({ status: 'ready', value });
          }}
        />

        <div className="portal-actions">
          {mapUrl !== null && (
            <MaterialAnchor href={mapUrl} rel="noreferrer" target="_blank">
              <MapPin aria-hidden="true" size={18} /> Directions{' '}
              <ExternalLink aria-hidden="true" size={14} />
            </MaterialAnchor>
          )}
          {appointment.clinic.phone !== null && (
            <MaterialAnchor href={`tel:${appointment.clinic.phone}`}>
              <Phone aria-hidden="true" size={18} /> Call clinic
            </MaterialAnchor>
          )}
        </div>
        {appointment.clinic.address !== null && (
          <p className="portal-address">{appointment.clinic.address}</p>
        )}
      </MaterialPanel>
      <p className="portal-privacy">
        <ShieldCheck aria-hidden="true" size={15} /> This page shows only this
        appointment. Close it when using a shared device.
      </p>
    </main>
  );
}

function Detail({
  icon,
  label,
  value,
}: Readonly<{ icon: ReactElement; label: string; value: string }>) {
  return (
    <div>
      <dt>
        {icon}
        <span>{label}</span>
      </dt>
      <dd>{value}</dd>
    </div>
  );
}

function PortalLoading() {
  return (
    <main
      className="portal-shell portal-state"
      id="main-content"
      aria-busy="true"
    >
      <div className="portal-loader" />
      <h1>Opening your appointment…</h1>
      <p>Checking the secure link.</p>
    </main>
  );
}

function PortalError({ retry }: Readonly<{ retry: () => void }>) {
  return (
    <main className="portal-shell portal-state" id="main-content">
      <ShieldCheck aria-hidden="true" size={38} />
      <h1>This appointment link is unavailable</h1>
      <p>
        It may have expired or been replaced. Ask the clinic for a new link if
        you still need access.
      </p>
      <MaterialButton
        className="portal-primary-button"
        onClick={retry}
        type="button"
      >
        Try again
      </MaterialButton>
    </main>
  );
}

function PortalSignedOut() {
  return (
    <main className="portal-shell portal-state" id="main-content">
      <ShieldCheck aria-hidden="true" size={38} />
      <h1>You’re logged out</h1>
      <p>
        You can safely close this page. Use your latest appointment link to
        return.
      </p>
    </main>
  );
}

function statusTitle(
  status: PatientPortalAppointment['appointment']['status'],
): string {
  if (status === 'CANCELLED') return 'Appointment cancelled';
  if (status === 'COMPLETED') return 'Appointment completed';
  if (status === 'NO_SHOW') return 'Appointment closed';
  return 'Your appointment';
}
