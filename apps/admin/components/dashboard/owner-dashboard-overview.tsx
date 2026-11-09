'use client';

import { MaterialButton } from '../ui/material-controls';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  MessageSquareText,
  RefreshCw,
  Stethoscope,
  UsersRound,
} from 'lucide-react';

import type { OwnerDashboardOverview } from '@clinic/contracts';

import {
  ownerMessageReadinessLabel,
  ownerSetupSummary,
  ownerWhatsappLabel,
} from './dashboard-runtime';

type OwnerOverviewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; overview: OwnerDashboardOverview };

export function OwnerDashboardOverviewPanel({
  onOpenDoctors,
  onOpenServices,
  onOpenSettings,
  onRetry,
  state,
}: {
  onOpenDoctors: () => void;
  onOpenServices: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
  state: OwnerOverviewState;
}) {
  if (state.status === 'loading') {
    return (
      <section
        aria-label="Loading owner overview"
        className="owner-dashboard-loading"
      >
        <LoaderCircle aria-hidden="true" className="spin" size={18} />
        <span>Checking clinic setup…</span>
      </section>
    );
  }

  if (state.status === 'error') {
    return (
      <section className="owner-dashboard-status owner-dashboard-status-attention">
        <CircleAlert aria-hidden="true" size={22} />
        <div>
          <strong>Clinic setup status could not be refreshed</strong>
          <span>
            Daily operations are still available. Try the owner status again.
          </span>
        </div>
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-button"
          onClick={onRetry}
          type="button"
        >
          <RefreshCw aria-hidden="true" size={15} /> Retry
        </MaterialButton>
      </section>
    );
  }

  const { overview } = state;
  const setup = ownerSetupSummary(overview);
  const setupReady = setup.completed === setup.total;
  const doctorNeedsSetup =
    overview.counts.activeDoctors - overview.counts.readyDoctors;

  return (
    <section aria-label="Owner overview" className="owner-dashboard-overview">
      <div
        className={`owner-dashboard-status${
          setupReady
            ? ' owner-dashboard-status-ready'
            : ' owner-dashboard-status-attention'
        }`}
      >
        {setupReady ? (
          <CheckCircle2 aria-hidden="true" size={23} />
        ) : (
          <CircleAlert aria-hidden="true" size={23} />
        )}
        <div>
          <span>Current clinic setup</span>
          <strong>
            {setupReady
              ? 'Everything essential is ready'
              : `${String(setup.total - setup.completed)} setup ${
                  setup.total - setup.completed === 1
                    ? 'item needs'
                    : 'items need'
                } attention`}
          </strong>
          <small>
            {setupReady
              ? `${String(setup.completed)} of ${String(setup.total)} essential setup items are ready.`
              : `Next: ${setup.next?.label ?? 'Review clinic setup'}.`}
          </small>
        </div>
        <MaterialButton
          className={setupReady ? 'secondary-button' : 'primary-action-button'}
          onClick={onOpenSettings}
          type="button"
        >
          {setupReady ? 'Review setup' : 'Continue setup'}
          <ArrowRight aria-hidden="true" size={15} />
        </MaterialButton>
      </div>

      <div className="owner-dashboard-cards">
        <MaterialButton
          className={`owner-dashboard-card${
            overview.setup.doctors ? '' : ' needs-attention'
          }`}
          onClick={onOpenDoctors}
          type="button"
        >
          <span className="owner-dashboard-card-icon">
            <Stethoscope aria-hidden="true" size={18} />
          </span>
          <span className="owner-dashboard-card-copy">
            <small>Doctors</small>
            <strong>
              {overview.counts.readyDoctors} of {overview.counts.activeDoctors}{' '}
              ready
            </strong>
            <span>
              {doctorNeedsSetup > 0
                ? `${String(doctorNeedsSetup)} active ${doctorNeedsSetup === 1 ? 'doctor needs' : 'doctors need'} services or working hours.`
                : overview.counts.activeDoctors === 0
                  ? 'Add the first doctor to start booking.'
                  : 'All active doctors are ready for booking.'}
            </span>
          </span>
          <ArrowRight aria-hidden="true" size={16} />
        </MaterialButton>

        <MaterialButton
          className={`owner-dashboard-card${
            overview.setup.services ? '' : ' needs-attention'
          }`}
          onClick={onOpenServices}
          type="button"
        >
          <span className="owner-dashboard-card-icon owner-dashboard-service-icon">
            <MessageSquareText aria-hidden="true" size={18} />
          </span>
          <span className="owner-dashboard-card-copy">
            <small>Services</small>
            <strong>{overview.counts.activeServices} active</strong>
            <span>
              {overview.counts.activeServices > 0
                ? 'Available services can be assigned to doctors.'
                : 'Add at least one service before taking bookings.'}
            </span>
          </span>
          <ArrowRight aria-hidden="true" size={16} />
        </MaterialButton>

        <MaterialButton
          className={`owner-dashboard-card${
            overview.setup.staff ? '' : ' needs-attention'
          }`}
          onClick={onOpenSettings}
          type="button"
        >
          <span className="owner-dashboard-card-icon owner-dashboard-staff-icon">
            <UsersRound aria-hidden="true" size={18} />
          </span>
          <span className="owner-dashboard-card-copy">
            <small>Staff access</small>
            <strong>{overview.counts.activeStaff} active staff</strong>
            <span>
              {overview.counts.activeStaff > 0
                ? 'Receptionists and managers with active access.'
                : 'Add a staff login so daily work is not tied to the owner account.'}
            </span>
          </span>
          <ArrowRight aria-hidden="true" size={16} />
        </MaterialButton>

        <MaterialButton
          className={`owner-dashboard-card${
            overview.whatsapp.ready ? '' : ' needs-attention'
          }`}
          onClick={onOpenSettings}
          type="button"
        >
          <span className="owner-dashboard-card-icon owner-dashboard-whatsapp-icon">
            <MessageSquareText aria-hidden="true" size={18} />
          </span>
          <span className="owner-dashboard-card-copy">
            <small>WhatsApp</small>
            <strong>{ownerWhatsappLabel(overview)}</strong>
            <span>
              {overview.whatsapp.displayPhoneNumber ??
                'No clinic number connected'}
              {' · '}
              {ownerMessageReadinessLabel(overview)}
            </span>
          </span>
          <ArrowRight aria-hidden="true" size={16} />
        </MaterialButton>
      </div>
    </section>
  );
}

export type { OwnerOverviewState };
