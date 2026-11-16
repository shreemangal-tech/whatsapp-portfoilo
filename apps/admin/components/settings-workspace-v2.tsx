'use client';

import { MaterialButton, MaterialSelect } from './ui/material-controls';
import type { LucideIcon } from 'lucide-react';
import {
  Building2,
  CalendarClock,
  CircleAlert,
  Clock3,
  LoaderCircle,
  MessageSquareText,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  clinicMessageCapabilitiesSchema,
  clinicProfileSchema,
  doctorSchema,
  serviceSchema,
  teamMemberSchema,
  whatsappConnectionSchema,
  planFeatureKeyValues,
  type ClinicMessageCapabilities,
  type ClinicPermission,
  type ClinicProfile,
  type ClinicRole,
  type Doctor,
  type PlanFeatureKey,
  type Service,
  type TeamMember,
  type WhatsappConnection,
} from '@clinic/contracts';

import { ApiRequestError, apiRequest } from '../lib/api-client';
import type { PortfolioSetupTarget } from '../lib/portfolio-readiness';
import { clinicRoleLabel } from '../lib/clinic-role';
import { SettingsBooking } from './settings/settings-booking';
import { SettingsBusinessBooking } from './settings/settings-business-booking';
import { SettingsBusinessDetails } from './settings/settings-business-details';
import { SettingsBusinessAssistant } from './settings/settings-business-assistant';
import { SettingsClinicDetails } from './settings/settings-clinic-details';
import { SettingsClinicHours } from './settings/settings-clinic-hours';
import { SettingsOverview } from './settings/settings-overview';
import { SettingsPermissions } from './settings/settings-permissions';
import type { SettingsSection } from './settings/settings-runtime';
import { SettingsStaff } from './settings/settings-staff';
import {
  SettingsConfirmDialog,
  SettingsDirtyProvider,
  SettingsNotice,
} from './settings/settings-ui';
import { SettingsWhatsapp } from './settings/settings-whatsapp';

type SettingsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      connection: WhatsappConnection | null;
      doctors: Doctor[];
      failedAreas: string[];
      messageCapabilities: ClinicMessageCapabilities;
      profile: ClinicProfile | null;
      services: Service[];
      status: 'ready';
      team: TeamMember[];
    };

interface NavItem {
  icon: LucideIcon;
  id: SettingsSection;
  label: string;
  requiredPermission?: ClinicPermission;
  requiredFeature?: PlanFeatureKey;
  text: string;
}

const navItems: readonly NavItem[] = [
  {
    icon: Building2,
    id: 'business',
    label: 'Business profile',
    requiredPermission: 'CLINIC_UPDATE',
    text: 'Your public identity',
  },
  {
    icon: MessageSquareText,
    id: 'assistant',
    label: 'Questions & replies',
    requiredPermission: 'CLINIC_UPDATE',
    text: 'Your FAQs and menu options',
  },
  {
    icon: ShieldCheck,
    id: 'setup',
    label: 'Setup guide',
    text: 'What to finish next',
  },
  {
    icon: Building2,
    id: 'clinic',
    label: 'Clinic details',
    requiredPermission: 'CLINIC_UPDATE',
    text: 'Contact, location and region',
  },
  {
    icon: Clock3,
    id: 'hours',
    label: 'Clinic hours',
    requiredPermission: 'CLINIC_UPDATE',
    text: 'General opening hours',
  },
  {
    icon: CalendarClock,
    id: 'booking',
    label: 'Booking & messages',
    requiredPermission: 'CLINIC_UPDATE',
    text: 'Booking limits and reminders',
  },
  {
    icon: MessageSquareText,
    id: 'whatsapp',
    label: 'WhatsApp',
    requiredPermission: 'WHATSAPP_MANAGE',
    requiredFeature: 'whatsapp',
    text: 'Connection health',
  },
  {
    icon: UsersRound,
    id: 'staff',
    label: 'Staff access',
    requiredPermission: 'TEAM_MANAGE',
    requiredFeature: 'staff_management',
    text: 'People, roles and access',
  },
];

const unavailableMessageCapabilities: ClinicMessageCapabilities = {
  appointmentConfirmationReady: false,
  reminderReady: false,
  staffFollowUpReady: false,
};

export function SettingsWorkspace({
  clinicId,
  clinicRole,
  onDirtyChange,
  initialSection,
  onOpenCatalog,
  onUnauthorized,
  permissions,
  planFeatures = planFeatureKeyValues,
  portfolio = false,
  readOnly = false,
  token,
}: {
  clinicId: string;
  clinicRole: ClinicRole;
  onDirtyChange?: (dirty: boolean) => void;
  initialSection?: PortfolioSetupTarget;
  onOpenCatalog: (view: 'Doctors' | 'Services') => void;
  onUnauthorized: () => void;
  permissions: readonly ClinicPermission[];
  planFeatures?: readonly PlanFeatureKey[];
  portfolio?: boolean;
  readOnly?: boolean;
  token: string;
}) {
  const [section, setSection] = useState<SettingsSection>(
    portfolio ? (initialSection ?? 'business') : 'setup',
  );
  const [state, setState] = useState<SettingsState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingSection, setPendingSection] = useState<SettingsSection | null>(
    null,
  );
  const permissionSet = new Set(permissions);
  const featureSet = new Set(planFeatures);
  const canManageWhatsApp =
    permissionSet.has('WHATSAPP_MANAGE') && featureSet.has('whatsapp');
  const canManageTeam =
    !portfolio &&
    permissionSet.has('TEAM_MANAGE') &&
    featureSet.has('staff_management');
  const canManagePermissions =
    !portfolio &&
    permissionSet.has('STAFF_PERMISSIONS_MANAGE') &&
    featureSet.has('staff_custom_permissions');
  const canUpdateClinic = permissionSet.has('CLINIC_UPDATE');
  const canReadDoctors =
    !portfolio &&
    permissionSet.has('DOCTOR_READ') &&
    featureSet.has('doctor_availability');
  const canReadServices =
    !portfolio &&
    permissionSet.has('SERVICE_READ') &&
    featureSet.has('services');

  useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
    return () => onDirtyChange?.(false);
  }, [hasUnsavedChanges, onDirtyChange]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    function preventUnload(event: BeforeUnloadEvent): void {
      event.preventDefault();
    }
    window.addEventListener('beforeunload', preventUnload);
    return () => {
      window.removeEventListener('beforeunload', preventUnload);
    };
  }, [hasUnsavedChanges]);

  useEffect(() => {
    const controller = new AbortController();
    setState((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    const access = { clinicId, signal: controller.signal, token };

    void Promise.all([
      portfolio
        ? Promise.resolve(null)
        : apiRequest('/clinics/current', clinicProfileSchema, access),
      optionalRequest(
        canManageWhatsApp
          ? apiRequest('/whatsapp/connection', whatsappConnectionSchema, access)
          : Promise.resolve(null),
        null,
        'WhatsApp status',
      ),
      optionalRequest(
        canManageTeam || canManagePermissions
          ? apiRequest('/team', teamMemberSchema.array(), access)
          : Promise.resolve([]),
        [] as TeamMember[],
        'Staff access',
      ),
      optionalRequest(
        canManageWhatsApp && !portfolio
          ? apiRequest(
              '/whatsapp/templates/capabilities',
              clinicMessageCapabilitiesSchema,
              access,
            )
          : Promise.resolve(unavailableMessageCapabilities),
        unavailableMessageCapabilities,
        'Message readiness',
      ),
      optionalRequest(
        canReadDoctors
          ? apiRequest('/doctors', doctorSchema.array(), access)
          : Promise.resolve([]),
        [] as Doctor[],
        'Doctor readiness',
      ),
      optionalRequest(
        canReadServices
          ? apiRequest('/services', serviceSchema.array(), access)
          : Promise.resolve([]),
        [] as Service[],
        'Service readiness',
      ),
    ])
      .then(
        ([
          profile,
          connection,
          team,
          messageCapabilities,
          doctors,
          services,
        ]) => {
          if (controller.signal.aborted) return;
          setState({
            connection: connection.value,
            doctors: doctors.value,
            failedAreas: [
              connection,
              team,
              messageCapabilities,
              doctors,
              services,
            ].flatMap((item) => (item.failed ? [item.label] : [])),
            messageCapabilities: messageCapabilities.value,
            profile,
            services: services.value,
            status: 'ready',
            team: team.value,
          });
        },
      )
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setState({
          message:
            reason instanceof ApiRequestError
              ? reason.message
              : 'Settings are temporarily unavailable. Try again in a moment.',
          status: 'error',
        });
      });

    return () => {
      controller.abort();
    };
  }, [
    canReadDoctors,
    canReadServices,
    canManagePermissions,
    canManageTeam,
    canManageWhatsApp,
    clinicId,
    onUnauthorized,
    planFeatures,
    portfolio,
    reload,
    token,
  ]);

  const visibleNav = navItems
    .filter(
      ({ id, requiredFeature, requiredPermission }) =>
        (portfolio
          ? id === 'business' ||
            id === 'assistant' ||
            id === 'booking' ||
            id === 'whatsapp'
          : id !== 'business' && id !== 'assistant') &&
        (!portfolio || id !== 'booking' || clinicRole === 'OWNER') &&
        ((id !== 'business' && id !== 'assistant') || clinicRole === 'OWNER') &&
        (requiredPermission === undefined ||
          permissionSet.has(requiredPermission)) &&
        (requiredFeature === undefined || featureSet.has(requiredFeature)),
    )
    .map((item) =>
      portfolio && item.id === 'booking'
        ? {
            ...item,
            label: 'Availability & meetings',
            text: 'Hours, meeting types, approval',
          }
        : item,
    );

  useEffect(() => {
    if (visibleNav.some(({ id }) => id === section)) return;
    setHasUnsavedChanges(false);
    const next = visibleNav[0]?.id;
    if (next !== undefined) setSection(next);
  }, [section, visibleNav]);

  function requestSection(nextSection: SettingsSection): void {
    if (!visibleNav.some(({ id }) => id === nextSection)) return;
    if (nextSection === section) return;
    if (hasUnsavedChanges) {
      setPendingSection(nextSection);
      return;
    }
    setSection(nextSection);
  }

  return (
    <div className="workspace-content settings-v2-page">
      <section className="page-heading settings-v2-page-heading">
        <div>
          <p className="section-kicker">
            {portfolio ? 'Preferences' : 'Clinic setup'}
          </p>
          <h1>Settings</h1>
          <p>
            {portfolio
              ? 'Manage business details, customer answers, meeting availability and WhatsApp.'
              : 'Manage the clinic rules your account is allowed to change.'}
          </p>
        </div>
      </section>

      <div className="settings-v2-layout">
        <label className="settings-v2-section-picker">
          <span>Settings section</span>
          <MaterialSelect
            aria-label="Settings section"
            onChange={(event) => {
              requestSection(event.target.value as SettingsSection);
            }}
            value={section}
          >
            {visibleNav.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </MaterialSelect>
        </label>
        <nav aria-label="Settings sections" className="settings-v2-nav">
          <div className="settings-v2-nav-heading">
            <strong>Settings</strong>
            <span>
              {portfolio
                ? clinicRole === 'OWNER'
                  ? 'Business owner'
                  : 'Business team'
                : clinicRoleLabel(clinicRole)}
            </span>
          </div>
          {visibleNav.map(({ icon: Icon, id, label, text }) => (
            <MaterialButton
              aria-current={section === id ? 'page' : undefined}
              className={section === id ? 'active' : ''}
              key={id}
              onClick={() => {
                requestSection(id);
              }}
              type="button"
            >
              <Icon aria-hidden="true" size={18} />
              <span>
                <strong>{label}</strong>
                <small>{text}</small>
              </span>
            </MaterialButton>
          ))}
        </nav>

        <div className="settings-v2-panel">
          {state.status === 'loading' ? (
            <SettingsLoading />
          ) : state.status === 'error' ? (
            <SettingsError
              message={state.message}
              onRetry={() => {
                setReload((value) => value + 1);
              }}
            />
          ) : (
            <>
              {state.failedAreas.length > 0 && (
                <SettingsNotice
                  title="Some status information could not be refreshed"
                  tone="attention"
                >
                  <p>
                    {state.failedAreas.join(', ')}{' '}
                    {state.failedAreas.length === 1 ? 'is' : 'are'} temporarily
                    unavailable. Other settings can still be changed safely.
                  </p>
                  <MaterialButton
                    className="plain-button"
                    disabled={hasUnsavedChanges}
                    onClick={() => {
                      setReload((value) => value + 1);
                    }}
                    title={
                      hasUnsavedChanges
                        ? 'Save or discard your changes before refreshing status.'
                        : undefined
                    }
                    type="button"
                  >
                    Try status refresh again
                  </MaterialButton>
                </SettingsNotice>
              )}
              <SettingsDirtyProvider onDirtyChange={setHasUnsavedChanges}>
                {readOnly && !portfolio && (
                  <p role="status">Read-only platform support view</p>
                )}
                <fieldset className="min-w-0 border-0 p-0" disabled={readOnly}>
                  <SettingsContent
                    readOnly={readOnly}
                    access={{ clinicId, token }}
                    canManagePermissions={canManagePermissions}
                    canManageTeam={canManageTeam}
                    canManageWhatsApp={canManageWhatsApp}
                    canUpdateClinic={canUpdateClinic}
                    clinicRole={clinicRole}
                    connection={state.connection}
                    doctors={state.doctors}
                    failedAreas={state.failedAreas}
                    messageCapabilities={state.messageCapabilities}
                    onNavigate={requestSection}
                    onOpenCatalog={onOpenCatalog}
                    onSaved={() => {
                      setReload((value) => value + 1);
                    }}
                    portfolio={portfolio}
                    profile={state.profile}
                    remindersEnabled={
                      featureSet.has('whatsapp') && featureSet.has('reminders')
                    }
                    section={section}
                    services={state.services}
                    team={state.team}
                  />
                </fieldset>
              </SettingsDirtyProvider>
            </>
          )}
        </div>
      </div>

      {pendingSection !== null && (
        <SettingsConfirmDialog
          confirmLabel="Discard changes"
          description="You have changes that have not been saved. Discard them and open the selected Settings section?"
          onCancel={() => {
            setPendingSection(null);
          }}
          onConfirm={() => {
            const nextSection = pendingSection;
            setPendingSection(null);
            setHasUnsavedChanges(false);
            setSection(nextSection);
          }}
          pending={false}
          title="Leave without saving?"
        />
      )}
    </div>
  );
}

function SettingsContent({
  access,
  canManagePermissions,
  canManageTeam,
  canManageWhatsApp,
  canUpdateClinic,
  clinicRole,
  connection,
  doctors,
  failedAreas,
  messageCapabilities,
  onNavigate,
  onOpenCatalog,
  onSaved,
  portfolio,
  profile,
  readOnly,
  remindersEnabled,
  section,
  services,
  team,
}: {
  access: { clinicId: string; token: string };
  canManagePermissions: boolean;
  canManageTeam: boolean;
  canManageWhatsApp: boolean;
  canUpdateClinic: boolean;
  clinicRole: ClinicRole;
  connection: WhatsappConnection | null;
  doctors: Doctor[];
  failedAreas: string[];
  messageCapabilities: ClinicMessageCapabilities;
  onNavigate: (section: SettingsSection) => void;
  onOpenCatalog: (view: 'Doctors' | 'Services') => void;
  onSaved: () => void;
  portfolio: boolean;
  profile: ClinicProfile | null;
  readOnly: boolean;
  remindersEnabled: boolean;
  section: SettingsSection;
  services: Service[];
  team: TeamMember[];
}) {
  if (section === 'business' && clinicRole === 'OWNER' && canUpdateClinic) {
    return (
      <SettingsBusinessDetails
        key={access.clinicId}
        access={access}
        connection={connection}
        onOpenWhatsApp={() => {
          onNavigate('whatsapp');
        }}
        onSaved={onSaved}
      />
    );
  }
  if (
    section === 'assistant' &&
    portfolio &&
    clinicRole === 'OWNER' &&
    canUpdateClinic
  ) {
    return (
      <SettingsBusinessAssistant
        key={access.clinicId}
        access={access}
        onSaved={onSaved}
      />
    );
  }
  if (section === 'clinic' && canUpdateClinic && profile) {
    return (
      <SettingsClinicDetails
        access={access}
        onSaved={onSaved}
        profile={profile}
      />
    );
  }
  if (section === 'hours' && canUpdateClinic && profile) {
    return (
      <SettingsClinicHours
        access={access}
        onSaved={onSaved}
        profile={profile}
      />
    );
  }
  if (
    section === 'booking' &&
    canUpdateClinic &&
    portfolio &&
    clinicRole === 'OWNER'
  ) {
    return (
      <SettingsBusinessBooking
        access={access}
        onOpenProfile={() => {
          onNavigate('business');
        }}
        onSaved={onSaved}
      />
    );
  }
  if (section === 'booking' && canUpdateClinic && profile) {
    return (
      <SettingsBooking
        access={access}
        clinicRole={clinicRole}
        messageCapabilities={messageCapabilities}
        onNavigate={onNavigate}
        onSaved={onSaved}
        profile={profile}
        remindersEnabled={remindersEnabled}
      />
    );
  }
  if (section === 'whatsapp' && canManageWhatsApp) {
    if (failedAreas.includes('WhatsApp status')) {
      return (
        <SettingsSectionUnavailable
          text="WhatsApp status could not be loaded. Refresh status before making connection changes."
          title="WhatsApp is temporarily unavailable"
        />
      );
    }
    return (
      <SettingsWhatsapp
        portfolio={portfolio}
        readOnly={readOnly}
        canConfigureBusinessTemplates={portfolio && clinicRole === 'OWNER'}
        access={access}
        connection={connection}
        onSaved={onSaved}
      />
    );
  }
  if (section === 'staff' && canManageTeam && profile) {
    if (failedAreas.includes('Staff access')) {
      return (
        <SettingsSectionUnavailable
          text="The staff list could not be loaded. Refresh status before changing clinic access."
          title="Staff access is temporarily unavailable"
        />
      );
    }
    return (
      <>
        <SettingsStaff
          access={access}
          clinicSlug={profile.slug}
          doctors={doctors}
          onSaved={onSaved}
          team={team}
        />
        {canManagePermissions && (
          <SettingsPermissions access={access} team={team} />
        )}
      </>
    );
  }
  if (!profile) {
    return (
      <SettingsSectionUnavailable
        title="Business settings unavailable"
        text="Your role does not include this business setting."
      />
    );
  }
  return (
    <SettingsOverview
      clinicRole={clinicRole}
      connection={connection}
      doctors={doctors}
      onNavigate={onNavigate}
      onOpenCatalog={onOpenCatalog}
      profile={profile}
      services={services}
      team={team}
    />
  );
}

async function optionalRequest<T>(
  request: Promise<T>,
  fallback: T,
  label: string,
): Promise<{ failed: boolean; label: string; value: T }> {
  try {
    return { failed: false, label, value: await request };
  } catch (reason: unknown) {
    if (reason instanceof ApiRequestError && reason.status === 401)
      throw reason;
    return { failed: true, label, value: fallback };
  }
}

function SettingsLoading() {
  return (
    <div className="settings-v2-loading" role="status">
      <LoaderCircle aria-hidden="true" className="spin" size={24} />
      <strong>Loading settings…</strong>
      <span>Loading your workspace settings.</span>
    </div>
  );
}

function SettingsError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="settings-v2-load-error" role="alert">
      <CircleAlert aria-hidden="true" size={28} />
      <h2>Settings could not be loaded</h2>
      <p>{message}</p>
      <MaterialButton
        variant="outlined"
        color="secondary"
        className="secondary-button"
        onClick={onRetry}
        type="button"
      >
        Try again
      </MaterialButton>
    </div>
  );
}

function SettingsSectionUnavailable({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  return (
    <div className="settings-v2-load-error" role="status">
      <CircleAlert aria-hidden="true" size={28} />
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
