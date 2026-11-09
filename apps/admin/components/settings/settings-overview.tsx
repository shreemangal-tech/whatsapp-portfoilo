'use client';

import { MaterialButton } from '../ui/material-controls';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  ShieldCheck,
} from 'lucide-react';

import type {
  ClinicProfile,
  ClinicRole,
  Doctor,
  Service,
  TeamMember,
  WhatsappConnection,
} from '@clinic/contracts';

import { setupReadiness } from '../../lib/setup-readiness';
import type { SettingsSection } from './settings-runtime';
import { SettingsCard, SettingsSectionHeader } from './settings-ui';

export function SettingsOverview({
  clinicRole,
  connection,
  doctors,
  onNavigate,
  onOpenCatalog,
  profile,
  services,
  team,
}: {
  clinicRole: ClinicRole;
  connection: WhatsappConnection | null;
  doctors: Doctor[];
  onNavigate: (section: SettingsSection) => void;
  onOpenCatalog: (view: 'Doctors' | 'Services') => void;
  profile: ClinicProfile;
  services: Service[];
  team: TeamMember[];
}) {
  const readiness = setupReadiness({
    connection,
    doctors,
    profile,
    services,
    team,
  });
  const steps = [
    {
      action: () => {
        onNavigate('clinic');
      },
      done: readiness.clinicDetails,
      label: 'Clinic details',
      text: 'Add the contact and location information patients should see.',
    },
    {
      action: () => {
        onOpenCatalog('Services');
      },
      done: readiness.services,
      label: 'Services',
      text: 'Add at least one active service with its duration and fee.',
    },
    {
      action: () => {
        onOpenCatalog('Doctors');
      },
      done: readiness.doctors,
      label: 'Doctors',
      text: 'Assign a service and working hours to at least one active doctor.',
    },
    {
      action: () => {
        onNavigate('hours');
      },
      done: readiness.clinicHours,
      label: 'Clinic hours',
      text: 'Tell patients the clinic’s general opening hours.',
    },
    ...(clinicRole === 'OWNER'
      ? [
          {
            action: () => {
              onNavigate('whatsapp' as const);
            },
            done: readiness.whatsapp,
            label: 'WhatsApp',
            text: 'Connect the clinic number so patients and staff can message.',
          },
          {
            action: () => {
              onNavigate('staff' as const);
            },
            done: readiness.staff,
            label: 'Staff access',
            text: 'Give at least one staff member their own clinic login.',
          },
        ]
      : []),
  ];
  const completed = steps.filter(({ done }) => done).length;
  const nextStep = steps.find(({ done }) => !done) ?? null;
  const allReady = nextStep === null;
  const progress =
    steps.length === 0 ? 100 : Math.round((completed / steps.length) * 100);

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        description="Complete the essentials in order. You can come back and change any setting later."
        eyebrow="Getting started"
        title="Setup guide"
      />

      <section className={`settings-v2-next-step${allReady ? ' ready' : ''}`}>
        <div className="settings-v2-next-step-icon">
          {allReady ? (
            <CheckCircle2 aria-hidden="true" size={24} />
          ) : (
            <Circle aria-hidden="true" size={24} />
          )}
        </div>
        <div>
          <span>{allReady ? 'Setup complete' : 'Recommended next step'}</span>
          <h3>{allReady ? 'Your clinic setup is ready' : nextStep.label}</h3>
          <p>
            {allReady
              ? 'The core clinic setup is complete. Review Booking & messages if you want to change patient booking rules or reminders.'
              : nextStep.text}
          </p>
        </div>
        {allReady ? (
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            onClick={() => {
              onNavigate('booking');
            }}
            type="button"
          >
            Review booking settings
          </MaterialButton>
        ) : (
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            onClick={() => {
              nextStep.action();
            }}
            type="button"
          >
            Continue setup <ArrowRight aria-hidden="true" size={16} />
          </MaterialButton>
        )}
      </section>

      <SettingsCard>
        <div className="settings-v2-progress-heading">
          <div>
            <strong>
              {completed} of {steps.length} ready
            </strong>
            <span>{progress}% complete</span>
          </div>
          <div
            aria-label={`${String(progress)} percent of clinic setup complete`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={progress}
            className="settings-v2-progress"
            role="progressbar"
          >
            <span style={{ width: `${String(progress)}%` }} />
          </div>
        </div>
        <div className="settings-v2-checklist">
          {steps.map((step, index) => (
            <MaterialButton
              key={step.label}
              onClick={step.action}
              type="button"
            >
              <span
                className={`settings-v2-step-number${step.done ? ' done' : ''}`}
              >
                {step.done ? <Check aria-hidden="true" size={15} /> : index + 1}
              </span>
              <span>
                <strong>{step.label}</strong>
                <small>{step.done ? 'Ready' : step.text}</small>
              </span>
              <b>{step.done ? 'Ready' : 'Set up'}</b>
              <ArrowRight aria-hidden="true" size={16} />
            </MaterialButton>
          ))}
        </div>
      </SettingsCard>

      <div className="settings-v2-privacy-note">
        <ShieldCheck aria-hidden="true" size={19} />
        <div>
          <strong>Appointment operations only</strong>
          <span>
            No diagnosis, symptoms, prescriptions, or clinical notes are
            collected in this workspace.
          </span>
        </div>
      </div>
    </div>
  );
}
