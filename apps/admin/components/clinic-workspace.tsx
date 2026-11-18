'use client';

import { MaterialPanel } from './ui/material-controls';
import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
} from './ui/material-controls';
import { clinicAccess } from '../lib/clinic-access';
import type { PortfolioSetupTarget } from '../lib/portfolio-readiness';

import type { SyntheticEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  BadgeDollarSign,
  Building2,
  CalendarDays,
  Check,
  Eye,
  EyeOff,
  Inbox,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  MessageSquareText,
  ReceiptText,
  Settings,
  Stethoscope,
  UsersRound,
  ContactRound,
} from 'lucide-react';

import {
  authResponseSchema,
  changePasswordResponseSchema,
  clinicContextSchema,
  clinicMembershipSchema,
  forgotPasswordResponseSchema,
  ownerActivationConfirmResponseSchema,
  ownerActivationRequestResponseSchema,
  resetPasswordResponseSchema,
  type AuthResponse,
  type ClinicContextResponse,
  type ClinicMembership,
  type ClinicPermission,
  type ClinicRole,
  type PlanEntitlement,
  type PlatformClinic,
} from '@clinic/contracts';

import dynamic from 'next/dynamic';

import {
  apiBase,
  ApiRequestError,
  apiRequest,
  errorMessage,
  setApiAccessToken,
} from '../lib/api-client';
import { clinicRoleLabel } from '../lib/clinic-role';
import { CreateBusinessWorkspace } from './portfolio/create-business-workspace';
import { PortfolioCalendar } from './portfolio/portfolio-owner-workspace';
import {
  PortfolioDashboard,
  PortfolioHandoffAlert,
  PortfolioInquiryAlert,
} from './portfolio/portfolio-dashboard';
import { AppVersion } from './app-version';
import { SettingsConfirmDialog } from './settings/settings-ui';

const AppointmentsPage = dynamic(
  () => import('./appointments-page').then((mod) => mod.AppointmentsPage),
  { loading: () => <WorkspaceSectionLoading /> },
);
const CatalogWorkspace = dynamic(
  () => import('./catalog-workspace').then((mod) => mod.CatalogWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const DashboardWorkspace = dynamic(
  () => import('./dashboard-workspace').then((mod) => mod.DashboardWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const DoctorsWorkspace = dynamic(
  () => import('./doctors-workspace').then((mod) => mod.DoctorsWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const DoctorSelfWorkspace = dynamic(
  () =>
    import('./doctor-self-workspace').then((mod) => mod.DoctorSelfWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const PortfolioLeadsWorkspace = dynamic(
  () =>
    import('./portfolio/portfolio-leads-workspace').then(
      (mod) => mod.PortfolioLeadsWorkspace,
    ),
  { loading: () => <WorkspaceSectionLoading /> },
);
const InboxWorkspace = dynamic(
  () => import('./inbox-workspace').then((mod) => mod.InboxWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const PatientsWorkspace = dynamic(
  () => import('./patients-workspace').then((mod) => mod.PatientsWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const PlatformBillingWorkspace = dynamic(
  () =>
    import('./platform-billing-workspace').then(
      (mod) => mod.PlatformBillingWorkspace,
    ),
  { loading: () => <WorkspaceSectionLoading /> },
);
const PlatformPlansWorkspace = dynamic(
  () =>
    import('./platform-plans-workspace').then(
      (mod) => mod.PlatformPlansWorkspace,
    ),
  { loading: () => <WorkspaceSectionLoading /> },
);
const BusinessPlansWorkspace = dynamic(
  () =>
    import('./business-commerce-workspace').then(
      (mod) => mod.BusinessPlansWorkspace,
    ),
  { loading: () => <WorkspaceSectionLoading /> },
);
const BusinessBillingWorkspace = dynamic(
  () =>
    import('./business-commerce-workspace').then(
      (mod) => mod.BusinessBillingWorkspace,
    ),
  { loading: () => <WorkspaceSectionLoading /> },
);
const PlatformWorkspace = dynamic(
  () => import('./platform-workspace').then((mod) => mod.PlatformWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);
const SettingsWorkspace = dynamic(
  () => import('./settings-workspace').then((mod) => mod.SettingsWorkspace),
  { loading: () => <WorkspaceSectionLoading /> },
);

type MainView =
  | 'Today'
  | 'Calendar'
  | 'Dashboard'
  | 'Appointments'
  | 'Inbox'
  | 'Leads'
  | 'Patients'
  | 'Doctors'
  | 'Services'
  | 'Settings'
  | 'My work'
  | 'Billing'
  | 'Plans'
  | 'Clinics';

type SessionState =
  | { status: 'checking' }
  | { status: 'signed-out'; message?: string }
  | { status: 'ready'; session: AuthResponse };

type ClinicContextState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { message: string; status: 'error' }
  | { context: ClinicContextResponse; status: 'ready' };

interface NavItem {
  icon: LucideIcon;
  label: MainView;
}
type PendingWorkspaceChange =
  | { kind: 'view'; view: MainView; inboxNeedsReply: boolean }
  | { kind: 'history'; view: MainView }
  | { clinicId: string; kind: 'clinic' }
  | { kind: 'logout' };

interface NavigationGroupDefinition {
  items: readonly NavItem[];
  label: string;
}

const dashboardItem: NavItem = {
  icon: LayoutDashboard,
  label: 'Dashboard',
};
const calendarItem: NavItem = { icon: CalendarDays, label: 'Calendar' };
const appointmentsItem: NavItem = {
  icon: CalendarDays,
  label: 'Appointments',
};
const inboxItem: NavItem = { icon: Inbox, label: 'Inbox' };
const leadsItem: NavItem = { icon: ContactRound, label: 'Leads' };
const patientsItem: NavItem = { icon: UsersRound, label: 'Patients' };
const doctorSelfItem: NavItem = { icon: Stethoscope, label: 'My work' };
const doctorsItem: NavItem = { icon: Stethoscope, label: 'Doctors' };
const servicesItem: NavItem = { icon: MessageSquareText, label: 'Services' };
const settingsItem: NavItem = { icon: Settings, label: 'Settings' };

const platformNavigation: readonly NavItem[] = [
  { icon: Building2, label: 'Clinics' },
  { icon: BadgeDollarSign, label: 'Plans' },
  { icon: ReceiptText, label: 'Billing' },
];

const ALL_VIEWS: readonly MainView[] = [
  'Today',
  'Calendar',
  'Dashboard',
  'Appointments',
  'Inbox',
  'Leads',
  'Patients',
  'Doctors',
  'Services',
  'Settings',
  'My work',
  'Billing',
  'Plans',
  'Clinics',
];

function isMainView(value: string | null): value is MainView {
  return (
    typeof value === 'string' &&
    (value === 'Businesses' || (ALL_VIEWS as readonly string[]).includes(value))
  );
}

function resolveView(value: string | null): MainView | null {
  if (value === 'Businesses') return 'Clinics';
  if (isMainView(value)) return value;
  return null;
}

function syncUrlView(
  view: MainView,
  mode: 'push' | 'replace' = 'push',
  portfolio = false,
): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const targetParam = portfolio && view === 'Clinics' ? 'Businesses' : view;
  if (
    url.searchParams.get('view') !== targetParam &&
    (view !== 'Clinics' || url.searchParams.get('view') !== 'Clinics')
  ) {
    url.searchParams.set('view', targetParam);
    if (mode === 'replace') {
      window.history.replaceState({ view }, '', url.toString());
    } else {
      window.history.pushState({ view }, '', url.toString());
    }
  }
}

export function ClinicWorkspace({
  portfolio = false,
}: {
  portfolio?: boolean;
}) {
  const [navigationCollapsed, setNavigationCollapsed] = useState(false);
  const [activeView, setActiveView] = useState<MainView>(() => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      const requested = url.searchParams.get('view');
      const resolved = resolveView(requested);
      if (resolved) return resolved;
    }
    return portfolio ? 'Clinics' : 'Appointments';
  });
  const [settingsSectionTarget, setSettingsSectionTarget] = useState<
    PortfolioSetupTarget | undefined
  >();
  const activeViewRef = useRef(activeView);
  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);
  const [session, setSession] = useState<SessionState>({ status: 'checking' });
  const [memberships, setMemberships] = useState<ClinicMembership[]>([]);
  const [membershipStatus, setMembershipStatus] = useState<
    'error' | 'loading' | 'ready'
  >('loading');
  const [membershipError, setMembershipError] = useState('');
  const [clinicId, setClinicId] = useState('');
  const [clinicContextState, setClinicContextState] =
    useState<ClinicContextState>({ status: 'idle' });
  const [clinicContextVersion, setClinicContextVersion] = useState(0);
  const [platformClinic, setPlatformClinic] = useState<PlatformClinic | null>(
    null,
  );
  const [inboxConversationId, setInboxConversationId] = useState('');
  const [inboxNeedsReply, setInboxNeedsReply] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [servicesDirty, setServicesDirty] = useState(false);
  const [doctorsDirty, setDoctorsDirty] = useState(false);
  const [doctorSelfDirty, setDoctorSelfDirty] = useState(false);
  const [plansDirty, setPlansDirty] = useState(false);
  const [billingDirty, setBillingDirty] = useState(false);
  const [selectedBillingBusinessId, setSelectedBillingBusinessId] =
    useState('');
  const [startPlanCreation, setStartPlanCreation] = useState(false);
  const [pendingWorkspaceChange, setPendingWorkspaceChange] =
    useState<PendingWorkspaceChange | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreButtonRef = useRef<HTMLButtonElement | null>(null);
  const mobileMorePanelRef = useRef<HTMLDivElement | null>(null);
  const mobileMoreFirstItemRef = useRef<HTMLButtonElement | null>(null);
  const allowNextHistoryNavigationRef = useRef(false);

  const handleUnauthorized = useCallback(() => {
    setApiAccessToken(undefined);
    setSession({
      message: 'Your session expired. Sign in again to continue.',
      status: 'signed-out',
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest('/auth/refresh', authResponseSchema, {
      method: 'POST',
      signal: controller.signal,
    })
      .then((value) => {
        setSession({ session: value, status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setSession({
          ...(reason instanceof ApiRequestError && reason.status !== 401
            ? { message: reason.message }
            : {}),
          status: 'signed-out',
        });
      });
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (session.status !== 'ready' || session.session.user.mustChangePassword)
      return;
    const controller = new AbortController();
    setMembershipStatus('loading');
    setMembershipError('');
    void apiRequest('/tenancy/memberships', clinicMembershipSchema.array(), {
      signal: controller.signal,
      token: session.session.accessToken,
    })
      .then((value) => {
        setMemberships(value);
        setMembershipStatus('ready');
        const params =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search)
            : null;
        const rawRequestedView = params?.get('view') ?? null;
        const requestedView = resolveView(rawRequestedView);
        const isPlatform =
          session.session.user.platformRole === 'PLATFORM_OWNER';

        if (isPlatform) {
          setPlatformClinic(null);
          setClinicId('');
          setClinicContextState({ status: 'idle' });
          if (
            requestedView &&
            (requestedView === 'Clinics' ||
              requestedView === 'Plans' ||
              requestedView === 'Billing')
          ) {
            setActiveView(requestedView);
          } else {
            setActiveView('Clinics');
            syncUrlView('Clinics', 'replace', portfolio);
          }
          return;
        }
        const first = value.at(0);
        if (first !== undefined) {
          setClinicId((current) => current || first.clinic.id);
          if (
            requestedView &&
            requestedView !== 'Clinics' &&
            requestedView !== 'Plans' &&
            requestedView !== 'Billing'
          ) {
            setActiveView(requestedView);
          } else {
            const defView = defaultViewBeforeContext(first.role, portfolio);
            setActiveView(defView);
            syncUrlView(defView, 'replace', portfolio);
          }
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          handleUnauthorized();
          return;
        }
        setMembershipError(errorMessage(reason));
        setMembershipStatus('error');
      });
    return () => {
      controller.abort();
    };
  }, [handleUnauthorized, portfolio, session]);

  useEffect(() => {
    if (
      session.status !== 'ready' ||
      session.session.user.mustChangePassword ||
      clinicId === ''
    ) {
      return;
    }
    const controller = new AbortController();
    setClinicContextState((current) =>
      current.status === 'ready' && current.context.clinicId === clinicId
        ? current
        : { status: 'loading' },
    );
    void apiRequest('/tenancy/context', clinicContextSchema, {
      clinicId,
      signal: controller.signal,
      token: session.session.accessToken,
    })
      .then((context) => {
        if (controller.signal.aborted) return;
        setClinicContextState({ context, status: 'ready' });
        const isPlatform =
          session.session.user.platformRole === 'PLATFORM_OWNER';
        const role = isPlatform
          ? 'OWNER'
          : memberships.find((item) => item.clinic.id === clinicId)?.role;
        if (role !== undefined) {
          const current = activeViewRef.current;
          if (
            viewAllowedForAccess(
              current,
              role,
              context.permissions,
              context.entitlement,
              isPlatform,
              portfolio && (!isPlatform || context.readOnlySupport === true),
            )
          ) {
            return;
          }
          const fallback = defaultViewForAccess(
            role,
            context.permissions,
            context.entitlement,
            portfolio && (!isPlatform || context.readOnlySupport === true),
          );
          syncUrlView(fallback, 'replace');
          setActiveView(fallback);
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          handleUnauthorized();
          return;
        }
        setClinicContextState({
          message: errorMessage(reason),
          status: 'error',
        });
      });
    return () => {
      controller.abort();
    };
  }, [
    clinicContextVersion,
    clinicId,
    handleUnauthorized,
    memberships,
    portfolio,
    session,
  ]);

  useEffect(() => {
    if (clinicId === '') return;
    const refreshContext = (): void => {
      setClinicContextVersion((current) => current + 1);
    };
    window.addEventListener('focus', refreshContext);
    window.addEventListener('online', refreshContext);
    return () => {
      window.removeEventListener('focus', refreshContext);
      window.removeEventListener('online', refreshContext);
    };
  }, [clinicId]);

  const hasUnsavedWorkspaceChanges =
    (activeView === 'Settings' && settingsDirty) ||
    (activeView === 'Services' && servicesDirty) ||
    (activeView === 'Doctors' && doctorsDirty) ||
    (activeView === 'My work' && doctorSelfDirty) ||
    (activeView === 'Plans' && plansDirty) ||
    (activeView === 'Billing' && billingDirty);

  useEffect(() => {
    if (!hasUnsavedWorkspaceChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedWorkspaceChanges]);

  async function logout(): Promise<void> {
    try {
      await fetch(`${apiBase}/auth/logout`, {
        credentials: 'include',
        method: 'POST',
      });
    } finally {
      setApiAccessToken(undefined);
      setMemberships([]);
      setMembershipStatus('loading');
      setClinicId('');
      setClinicContextState({ status: 'idle' });
      setPlatformClinic(null);
      setInboxConversationId('');
      setInboxNeedsReply(false);
      setSettingsDirty(false);
      setServicesDirty(false);
      setDoctorsDirty(false);
      setPlansDirty(false);
      setBillingDirty(false);
      setPendingWorkspaceChange(null);
      setSession({ status: 'signed-out' });
    }
  }

  const authenticatedSession =
    session.status === 'ready' ? session.session : null;
  const platformOwner =
    authenticatedSession?.user.platformRole === 'PLATFORM_OWNER';
  const platformClinicMembership: ClinicMembership | undefined =
    authenticatedSession !== null && platformOwner && platformClinic !== null
      ? {
          clinic: {
            currency: platformClinic.currency,
            id: platformClinic.id,
            name: platformClinic.name,
            slug: platformClinic.slug,
            timezone: platformClinic.timezone,
          },
          id: authenticatedSession.user.id,
          role: 'OWNER',
        }
      : undefined;
  const clinic =
    platformClinicMembership ??
    memberships.find((item) => item.clinic.id === clinicId);
  // Every business member stays in the business shell; inherited clinic views
  // must never leak through a URL, role, plan change or navigation fallback.
  const portfolioSupport =
    portfolio &&
    platformOwner &&
    (platformClinic?.portfolioWorkspace === true ||
      (clinicContextState.status === 'ready' &&
        clinicContextState.context.readOnlySupport === true));
  const portfolioOwner = portfolio && (!platformOwner || portfolioSupport);
  const permissions =
    clinicContextState.status === 'ready'
      ? clinicContextState.context.permissions
      : [];
  const entitlement =
    clinicContextState.status === 'ready'
      ? clinicContextState.context.entitlement
      : null;
  const effectivePlanFeatures = useMemo(
    () => effectiveFeatures(entitlement),
    [entitlement],
  );
  const operationItems =
    clinic === undefined
      ? []
      : operationItemsForAccess(
          clinic.role,
          permissions,
          entitlement,
          portfolioOwner,
          portfolioSupport,
        );
  const clinicSetupItems = portfolioOwner
    ? []
    : clinicSetupItemsForAccess(permissions, entitlement);
  const administrationItems = settingsAvailable(permissions, entitlement)
    ? [settingsItem]
    : [];
  const platformClinicOpen = platformOwner && platformClinic !== null;
  // The same navigation is backed by separate business/legacy commerce screens.
  const providerNavigation = platformNavigation;
  const navigationGroups: NavigationGroupDefinition[] = portfolioOwner
    ? [
        {
          items: [...operationItems, ...administrationItems],
          label: 'Workspace',
        },
        ...(platformOwner
          ? [{ items: providerNavigation, label: 'Platform' }]
          : []),
      ]
    : platformOwner && !platformClinicOpen
      ? [{ items: providerNavigation, label: 'Platform' }]
      : [
          ...(platformOwner
            ? [{ items: providerNavigation, label: 'Platform' }]
            : []),
          ...(operationItems.length > 0
            ? [{ items: operationItems, label: 'Operations' }]
            : []),
          ...(clinicSetupItems.length > 0
            ? [{ items: clinicSetupItems, label: 'Clinic setup' }]
            : []),
          ...(administrationItems.length > 0
            ? [{ items: administrationItems, label: 'Administration' }]
            : []),
        ];
  const navigationItems = navigationGroups.flatMap(({ items }) => items);
  // A platform owner supporting a business needs its customer actions on mobile,
  // not the platform administration links that lead the desktop sidebar.
  const mobileNavigationItems = portfolioOwner
    ? [
        ...operationItems,
        ...administrationItems,
        ...(platformOwner ? providerNavigation : []),
      ]
    : navigationItems;
  const mobilePrimaryItems = mobileNavigationItems.slice(0, 4);
  const mobileOverflowItems = mobileNavigationItems.slice(4);

  useEffect(() => {
    if (portfolio) window.scrollTo(0, 0);
  }, [activeView, clinicId, portfolio]);

  useEffect(() => {
    function handlePopState(event: PopStateEvent) {
      const stateView = (event.state as { view?: string } | null)?.view;
      const params = new URLSearchParams(window.location.search);
      const urlView = params.get('view');
      const targetView = stateView ?? urlView;
      if (!isMainView(targetView)) {
        syncUrlView(activeView, 'replace');
        return;
      }
      const platformTarget =
        (targetView === 'Clinics' ||
          targetView === 'Plans' ||
          targetView === 'Billing') &&
        platformOwner;
      const clinicTarget =
        clinic !== undefined &&
        viewAllowedForAccess(
          targetView,
          clinic.role,
          permissions,
          entitlement,
          platformOwner,
          portfolioOwner,
        );
      if (!platformTarget && !clinicTarget) {
        syncUrlView(activeView, 'replace');
        return;
      }
      if (targetView === activeView) return;
      if (allowNextHistoryNavigationRef.current) {
        allowNextHistoryNavigationRef.current = false;
        applyViewChange(targetView, 'none');
        return;
      }
      if (hasUnsavedWorkspaceChanges) {
        syncUrlView(activeView, 'push');
        setPendingWorkspaceChange({ kind: 'history', view: targetView });
        return;
      }
      applyViewChange(targetView, 'none');
    }
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [
    activeView,
    clinic,
    entitlement,
    hasUnsavedWorkspaceChanges,
    permissions,
    platformOwner,
    portfolioOwner,
    portfolio,
  ]);

  useEffect(() => {
    setMobileMoreOpen(false);
  }, [activeView, clinicId]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    (mobileMoreFirstItemRef.current ?? mobileMorePanelRef.current)?.focus();

    const dismissOutsideMenu = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (
        mobileMoreButtonRef.current?.contains(target) ||
        mobileMorePanelRef.current?.contains(target)
      ) {
        return;
      }
      setMobileMoreOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutsideMenu);
    return () => {
      document.removeEventListener('pointerdown', dismissOutsideMenu);
    };
  }, [mobileMoreOpen]);

  if (session.status === 'checking') return <WorkspaceLoading />;
  if (session.status === 'signed-out') {
    return (
      <LoginPanel
        portfolio={portfolio}
        {...(session.message === undefined
          ? {}
          : { initialMessage: session.message })}
        onAuthenticated={(value) => {
          setSession({ session: value, status: 'ready' });
        }}
      />
    );
  }

  if (session.session.user.mustChangePassword) {
    return (
      <RequiredPasswordChangePanel
        portfolio={portfolio}
        session={session.session}
        onChanged={() => {
          setSession({
            session: {
              ...session.session,
              user: {
                ...session.session.user,
                mustChangePassword: false,
              },
            },
            status: 'ready',
          });
        }}
        onLogout={() => void logout()}
      />
    );
  }

  function applyViewChange(
    nextView: MainView,
    historyMode: 'none' | 'push' | 'replace' = 'push',
    inboxNeedsReply = false,
  ): void {
    if (
      (nextView === 'Clinics' ||
        nextView === 'Plans' ||
        nextView === 'Billing') &&
      platformOwner
    ) {
      setPlatformClinic(null);
      setClinicId('');
      setClinicContextState({ status: 'idle' });
      setInboxConversationId('');
      setInboxNeedsReply(false);
      setSettingsDirty(false);
      setServicesDirty(false);
      setDoctorsDirty(false);
      setPlansDirty(false);
      setBillingDirty(false);
      setActiveView(nextView);
      if (historyMode !== 'none') syncUrlView(nextView, historyMode);
      return;
    }
    if (
      clinic !== undefined &&
      clinicContextState.status === 'ready' &&
      !viewAllowedForAccess(
        nextView,
        clinic.role,
        permissions,
        entitlement,
        platformOwner,
        portfolioOwner,
      )
    ) {
      return;
    }
    setInboxNeedsReply(nextView === 'Inbox' && inboxNeedsReply);
    if (nextView === 'Inbox') setInboxConversationId('');
    setActiveView(nextView);
    if (historyMode !== 'none') syncUrlView(nextView, historyMode);
  }

  function requestViewChange(
    nextView: MainView,
    inboxNeedsReply = false,
  ): void {
    if (nextView !== 'Settings') setSettingsSectionTarget(undefined);
    if (nextView === activeView && nextView !== 'Clinics') return;
    if (hasUnsavedWorkspaceChanges) {
      setPendingWorkspaceChange({
        kind: 'view',
        view: nextView,
        inboxNeedsReply,
      });
      return;
    }
    applyViewChange(nextView, 'push', inboxNeedsReply);
  }

  function openPortfolioSettings(section?: PortfolioSetupTarget): void {
    setSettingsSectionTarget(section);
    requestViewChange('Settings');
  }

  function openInboxConversation(conversationId?: string): void {
    if (
      clinic === undefined ||
      !viewAllowedForAccess(
        'Inbox',
        clinic.role,
        permissions,
        entitlement,
        platformOwner,
        portfolioOwner,
      )
    )
      return;
    setInboxConversationId(conversationId ?? '');
    setInboxNeedsReply(false);
    setActiveView('Inbox');
    syncUrlView('Inbox', 'push');
  }

  function applyClinicChange(nextClinicId: string): void {
    const nextMembership = memberships.find(
      ({ clinic: membershipClinic }) => membershipClinic.id === nextClinicId,
    );
    if (nextMembership === undefined) return;
    setClinicId(nextClinicId);
    setClinicContextState({ status: 'loading' });
    setInboxConversationId('');
    setInboxNeedsReply(false);
    setSettingsDirty(false);
    setServicesDirty(false);
    setDoctorsDirty(false);
    setPlansDirty(false);
    setBillingDirty(false);
    const defView = defaultViewBeforeContext(nextMembership.role, portfolio);
    setActiveView(defView);
    syncUrlView(defView);
  }

  function requestClinicChange(nextClinicId: string): void {
    if (nextClinicId === clinicId) return;
    if (hasUnsavedWorkspaceChanges) {
      setPendingWorkspaceChange({ clinicId: nextClinicId, kind: 'clinic' });
      return;
    }
    applyClinicChange(nextClinicId);
  }

  function requestLogout(): void {
    if (hasUnsavedWorkspaceChanges) {
      setPendingWorkspaceChange({ kind: 'logout' });
      return;
    }
    void logout();
  }

  function openPlatformClinic(selectedClinic: PlatformClinic): void {
    if (selectedClinic.status !== 'ACTIVE') return;
    setPlatformClinic(selectedClinic);
    setClinicId(selectedClinic.id);
    setClinicContextState({ status: 'loading' });
    setInboxConversationId('');
    setInboxNeedsReply(false);
    setSettingsDirty(false);
    setServicesDirty(false);
    setDoctorsDirty(false);
    setPlansDirty(false);
    setBillingDirty(false);
    setActiveView('Dashboard');
    syncUrlView('Dashboard');
  }

  const isPlatformView =
    activeView === 'Clinics' ||
    activeView === 'Plans' ||
    activeView === 'Billing';

  const workspaceBrand = portfolio ? 'WhatsApp Portfolio' : 'Clinic Reception';

  return (
    <div
      className={`workspace-shell desktop-workspace-shell${portfolio ? ' portfolio-shell' : ''}${navigationCollapsed ? ' navigation-collapsed' : ''}`}
    >
      <aside className="sidebar desktop-sidebar">
        <div className="sidebar-brand-header">
          <div className="brand-mark" aria-label={workspaceBrand}>
            <span>
              {portfolio ? (
                <MessageSquareText aria-hidden="true" size={22} />
              ) : (
                'CR'
              )}
            </span>
            <div>
              <strong>{workspaceBrand}</strong>
              {!portfolio && <small>Operations workspace</small>}
            </div>
          </div>
          <MaterialButton
            aria-label={
              navigationCollapsed ? 'Expand navigation' : 'Collapse navigation'
            }
            aria-expanded={!navigationCollapsed}
            aria-controls="workspace-navigation"
            className="navigation-size-toggle"
            title={
              navigationCollapsed ? 'Expand navigation' : 'Collapse navigation'
            }
            type="button"
            onClick={() => {
              setNavigationCollapsed((collapsed) => !collapsed);
            }}
          >
            {navigationCollapsed ? (
              <PanelLeftOpen aria-hidden="true" size={20} />
            ) : (
              <PanelLeftClose aria-hidden="true" size={20} />
            )}
          </MaterialButton>
        </div>
        <nav
          id="workspace-navigation"
          aria-label="Main navigation"
          className="main-nav grouped-main-nav"
        >
          {navigationGroups.map((group) => (
            <NavigationGroup
              activeView={activeView}
              items={group.items}
              key={group.label}
              label={group.label}
              onNavigate={requestViewChange}
              portfolio={portfolio}
            />
          ))}
        </nav>
        {!portfolio && (
          <div className="privacy-note">
            <span className="privacy-dot" />
            Appointment operations only
            <small>No clinical records stored</small>
          </div>
        )}
        {(!portfolio || platformOwner) && (
          <AppVersion className="sidebar-version" />
        )}
      </aside>

      <main
        id="main-content"
        tabIndex={-1}
        className={
          activeView === 'Inbox'
            ? 'workspace-main workspace-main-inbox'
            : 'workspace-main'
        }
      >
        <header className="topbar desktop-topbar">
          <div className="topbar-context">
            <div className="shell-page-context">
              <small>
                {platformOwner && isPlatformView
                  ? 'Platform workspace'
                  : portfolioOwner || portfolio
                    ? 'Business workspace'
                    : 'Clinic workspace'}
              </small>
              <span className="shell-current-view">
                {portfolio && activeView === 'Clinics'
                  ? 'Businesses'
                  : activeView}
              </span>
            </div>
            {platformOwner ? (
              platformClinic === null || isPlatformView || portfolioSupport ? (
                portfolio ? null : (
                  <span className="muted-copy">Platform administration</span>
                )
              ) : (
                <div className="platform-clinic-context">
                  <span>
                    <small>
                      {portfolio ? 'Managing business' : 'Managing clinic'}
                    </small>
                    <strong>{platformClinic.name}</strong>
                  </span>
                  <MaterialButton
                    className="platform-all-clinics"
                    variant="outlined"
                    type="button"
                    onClick={() => {
                      requestViewChange('Clinics');
                    }}
                  >
                    <Building2 aria-hidden="true" size={16} />{' '}
                    {portfolio ? 'All businesses' : 'All clinics'}
                  </MaterialButton>
                </div>
              )
            ) : portfolioOwner && clinic && memberships.length === 1 ? (
              <strong className="portfolio-business-name">
                {clinic.clinic.name}
              </strong>
            ) : memberships.length > 0 ? (
              <label className="clinic-picker desktop-clinic-picker clinic-field-frame">
                <span>{portfolioOwner ? 'Business' : 'Clinic'}</span>
                <MaterialSelect
                  value={clinicId}
                  onChange={(event) => {
                    requestClinicChange(event.target.value);
                  }}
                >
                  {memberships.map((membership) => (
                    <option
                      key={membership.clinic.id}
                      value={membership.clinic.id}
                    >
                      {membership.clinic.name}
                    </option>
                  ))}
                </MaterialSelect>
              </label>
            ) : (
              <span className="muted-copy">Loading workspace access…</span>
            )}
          </div>
          <div className="user-menu desktop-user-menu">
            <div
              className="user-avatar"
              aria-hidden="true"
              title={session.session.user.name}
            >
              {session.session.user.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="user-copy">
              <strong>{session.session.user.name}</strong>
              <small>
                {platformOwner
                  ? platformClinic === null || isPlatformView
                    ? 'Platform Owner'
                    : `Platform Owner · ${platformClinic.name}`
                  : clinic === undefined
                    ? session.session.user.email
                    : portfolioOwner
                      ? `${clinic.role === 'OWNER' ? 'Business owner' : 'Business team'} · ${clinic.clinic.name}`
                      : `${roleLabel(clinic.role)} · ${clinic.clinic.name}`}
              </small>
            </div>
            <MaterialButton
              aria-label="Sign out"
              className="quiet-button"
              type="button"
              onClick={requestLogout}
            >
              <LogOut aria-hidden="true" size={18} />
            </MaterialButton>
          </div>
        </header>

        {portfolioSupport && platformClinic && !isPlatformView && (
          <section
            className="portfolio-support-banner"
            aria-label="Business support"
          >
            <div role="status">
              <strong>
                {platformClinic.name} · Read-only platform support
              </strong>
              <p>
                You are signed in as the platform administrator. To reply to
                customers or manage bookings, sign in with this business owner’s
                account.
              </p>
            </div>
            <MaterialButton
              type="button"
              variant="outlined"
              onClick={requestLogout}
            >
              Sign in as business owner
            </MaterialButton>
            <MaterialButton
              type="button"
              variant="outlined"
              onClick={() => {
                requestViewChange('Clinics');
              }}
            >
              All businesses
            </MaterialButton>
          </section>
        )}

        {portfolioOwner &&
          !portfolioSupport &&
          clinic?.role === 'OWNER' &&
          activeView !== 'Inbox' &&
          operationItems.includes(inboxItem) && (
            <PortfolioHandoffAlert
              key={`handoff-alert-${clinicId}`}
              clinicId={clinicId}
              token={session.session.accessToken}
              onReview={() => {
                requestViewChange('Inbox', true);
              }}
              onUnauthorized={handleUnauthorized}
            />
          )}
        {portfolioOwner &&
          activeView !== 'Leads' &&
          operationItems.includes(leadsItem) && (
            <PortfolioInquiryAlert
              key={`inquiry-alert-${clinicId}`}
              clinicId={clinicId}
              readOnly={portfolioSupport}
              token={session.session.accessToken}
              onReview={() => {
                requestViewChange('Leads');
              }}
              onUnauthorized={handleUnauthorized}
            />
          )}
        {platformOwner && (isPlatformView || platformClinic === null) ? (
          activeView === 'Billing' ? (
            portfolio ? (
              <BusinessBillingWorkspace
                token={session.session.accessToken}
                onDirtyChange={setBillingDirty}
                onOpenPlans={() => {
                  setStartPlanCreation(true);
                  requestViewChange('Plans');
                }}
                selectedBusinessId={selectedBillingBusinessId}
                onSelectedBusinessChange={setSelectedBillingBusinessId}
              />
            ) : (
              <PlatformBillingWorkspace
                token={session.session.accessToken}
                onDirtyChange={setBillingDirty}
              />
            )
          ) : activeView === 'Plans' ? (
            portfolio ? (
              <BusinessPlansWorkspace
                token={session.session.accessToken}
                onDirtyChange={setPlansDirty}
                onOpenBilling={() => {
                  requestViewChange('Billing');
                }}
                startNewPlan={startPlanCreation}
                onStartConsumed={() => {
                  setStartPlanCreation(false);
                }}
              />
            ) : (
              <PlatformPlansWorkspace
                token={session.session.accessToken}
                onDirtyChange={setPlansDirty}
              />
            )
          ) : (
            <PlatformWorkspace
              portfolio={portfolio}
              onOpenClinic={openPlatformClinic}
              onOpenBilling={(businessId) => {
                setSelectedBillingBusinessId(businessId);
                requestViewChange('Billing');
              }}
              token={session.session.accessToken}
            />
          )
        ) : !platformOwner && membershipStatus === 'error' ? (
          <div className="workspace-content">
            <section className="collection-state error-collection">
              <h2>Workspace access could not be loaded</h2>
              <p>{membershipError}</p>
            </section>
          </div>
        ) : !platformOwner && membershipStatus === 'loading' ? (
          <WorkspaceSectionLoading />
        ) : clinic === undefined && portfolio && !platformOwner ? (
          <div className="workspace-content">
            <CreateBusinessWorkspace
              token={session.session.accessToken}
              onCreated={(membership) => {
                setMemberships([membership]);
                setClinicId(membership.clinic.id);
                setActiveView('Dashboard');
                syncUrlView('Dashboard', 'replace');
              }}
            />
          </div>
        ) : clinic === undefined ? (
          <div className="workspace-content">
            <section className="collection-state">
              <h2>No workspace access</h2>
              <p>Ask your workspace owner to add your account.</p>
            </section>
          </div>
        ) : clinicContextState.status === 'loading' ||
          clinicContextState.status === 'idle' ? (
          <WorkspaceSectionLoading />
        ) : clinicContextState.status === 'error' ? (
          <div className="workspace-content">
            <section className="collection-state error-collection">
              <h2>Workspace permissions could not be loaded</h2>
              <p>{clinicContextState.message}</p>
            </section>
          </div>
        ) : !viewAllowedForAccess(
            activeView,
            clinic.role,
            permissions,
            entitlement,
            platformOwner,
            portfolioOwner,
          ) ? (
          <div className="workspace-content">
            <section className="collection-state">
              <h2>No plan modules available</h2>
              <p>{unavailableAccessMessage(entitlement, portfolioOwner)}</p>
            </section>
          </div>
        ) : activeView === 'My work' && clinic.role === 'DOCTOR' ? (
          <DoctorSelfWorkspace
            clinicId={clinicId}
            clinicTimezone={clinic.clinic.timezone}
            key={`${clinicId}-doctor-self`}
            onDirtyChange={setDoctorSelfDirty}
            onUnauthorized={handleUnauthorized}
            planFeatures={effectivePlanFeatures}
            token={session.session.accessToken}
          />
        ) : activeView === 'Dashboard' && portfolioOwner ? (
          <PortfolioDashboard
            key={clinicId}
            clinicId={clinicId}
            businessName={clinic.clinic.name}
            timezone={clinic.clinic.timezone}
            token={session.session.accessToken}
            onUnauthorized={handleUnauthorized}
            readOnly={portfolioSupport}
            canManageDay={
              clinic.role === 'OWNER' && permissions.includes('CLINIC_UPDATE')
            }
            canManageWhatsApp={
              permissions.includes('WHATSAPP_MANAGE') &&
              (portfolioSupport || hasFeature(entitlement, 'whatsapp'))
            }
            onOpenCalendar={
              operationItems.includes(calendarItem)
                ? () => {
                    requestViewChange('Calendar');
                  }
                : undefined
            }
            onOpenInbox={
              operationItems.includes(inboxItem)
                ? openInboxConversation
                : undefined
            }
            onOpenLeads={
              operationItems.includes(leadsItem)
                ? () => {
                    requestViewChange('Leads');
                  }
                : undefined
            }
            onOpenSettings={
              administrationItems.includes(settingsItem)
                ? openPortfolioSettings
                : undefined
            }
          />
        ) : activeView === 'Calendar' ? (
          <PortfolioCalendar
            key={clinicId}
            clinicId={clinicId}
            token={session.session.accessToken}
            timezone={clinic.clinic.timezone}
            {...(administrationItems.includes(settingsItem)
              ? { onOpenSettings: openPortfolioSettings }
              : {})}
            canDecide={
              !portfolioSupport &&
              clinic.role === 'OWNER' &&
              permissions.includes('CLINIC_UPDATE')
            }
          />
        ) : activeView === 'Dashboard' ? (
          <DashboardWorkspace
            clinicId={clinicId}
            clinicRole={clinic.role}
            clinicTimezone={clinic.clinic.timezone}
            token={session.session.accessToken}
            onUnauthorized={handleUnauthorized}
            onOpenAppointments={() => {
              requestViewChange('Appointments');
            }}
            onOpenDoctors={() => {
              requestViewChange('Doctors');
            }}
            onOpenInbox={(conversationId) => {
              openInboxConversation(conversationId);
            }}
            onOpenServices={() => {
              requestViewChange('Services');
            }}
            onOpenSettings={() => {
              requestViewChange('Settings');
            }}
            ownerOverviewAvailable={
              permissions.includes('TEAM_MANAGE') &&
              permissions.includes('WHATSAPP_MANAGE') &&
              hasFeature(entitlement, 'staff_management') &&
              hasFeature(entitlement, 'whatsapp')
            }
          />
        ) : activeView === 'Appointments' ? (
          <AppointmentsPage
            permissions={permissions}
            planFeatures={effectivePlanFeatures}
            clinicId={clinicId}
            clinicTimezone={clinic.clinic.timezone}
            token={session.session.accessToken}
            onUnauthorized={handleUnauthorized}
            tokenQueueEnabled={
              clinicAccess(permissions, effectivePlanFeatures).queueRead
            }
          />
        ) : activeView === 'Leads' && portfolioOwner ? (
          <PortfolioLeadsWorkspace
            key={clinicId}
            clinicId={clinicId}
            timezone={clinic.clinic.timezone}
            token={session.session.accessToken}
            readOnly={
              portfolioSupport ||
              clinic.role !== 'OWNER' ||
              !permissions.includes('CLINIC_UPDATE')
            }
            onUnauthorized={handleUnauthorized}
            onOpenInbox={
              operationItems.includes(inboxItem)
                ? openInboxConversation
                : undefined
            }
          />
        ) : activeView === 'Inbox' ? (
          <InboxWorkspace
            portfolio={portfolioOwner}
            {...(portfolioOwner && administrationItems.includes(settingsItem)
              ? {
                  onOpenSettings: () => {
                    openPortfolioSettings('whatsapp');
                  },
                }
              : {})}
            canWrite={
              !portfolioSupport &&
              clinicAccess(permissions, effectivePlanFeatures).conversationWrite
            }
            clinicId={clinicId}
            clinicTimezone={clinic.clinic.timezone}
            initialConversationId={inboxConversationId}
            initialNeedsReply={inboxNeedsReply}
            token={session.session.accessToken}
            onUnauthorized={handleUnauthorized}
          />
        ) : activeView === 'Patients' ? (
          <PatientsWorkspace
            canWrite={
              clinicAccess(permissions, effectivePlanFeatures).patientWrite
            }
            canOpenConversation={
              clinicAccess(permissions, effectivePlanFeatures).conversationRead
            }
            clinicId={clinicId}
            clinicTimezone={clinic.clinic.timezone}
            key={clinicId}
            token={session.session.accessToken}
            onUnauthorized={handleUnauthorized}
            onOpenConversation={(conversationId) => {
              openInboxConversation(conversationId);
            }}
          />
        ) : activeView === 'Doctors' ? (
          <DoctorsWorkspace
            canReadServices={
              clinicAccess(permissions, effectivePlanFeatures).services
            }
            canReadSchedule={
              clinicAccess(permissions, effectivePlanFeatures).schedule
            }
            canManageSchedule={
              clinicAccess(permissions, effectivePlanFeatures).scheduleWrite
            }
            canManageServices={
              clinicAccess(permissions, effectivePlanFeatures).servicesWrite
            }
            access={{ clinicId, token: session.session.accessToken }}
            canManage={permissions.includes('DOCTOR_WRITE')}
            clinicTimezone={clinic.clinic.timezone}
            key={`${clinicId}-Doctors`}
            onDirtyChange={setDoctorsDirty}
            onOpenClinicHours={() => {
              requestViewChange('Settings');
            }}
            onOpenServices={() => {
              requestViewChange('Services');
            }}
            onUnauthorized={handleUnauthorized}
          />
        ) : activeView === 'Services' ? (
          <CatalogWorkspace
            canReadDoctors={
              clinicAccess(permissions, effectivePlanFeatures).doctors
            }
            access={{ clinicId, token: session.session.accessToken }}
            canManage={
              permissions.includes('SERVICE_WRITE') &&
              permissions.includes('DOCTOR_WRITE')
            }
            clinicCurrency={clinic.clinic.currency}
            clinicTimezone={clinic.clinic.timezone}
            key={`${clinicId}-Services`}
            onDirtyChange={setServicesDirty}
            onUnauthorized={handleUnauthorized}
            view="Services"
          />
        ) : activeView === 'Settings' &&
          settingsAvailable(permissions, entitlement) ? (
          <SettingsWorkspace
            portfolio={portfolioOwner}
            {...(portfolioOwner && settingsSectionTarget
              ? { initialSection: settingsSectionTarget }
              : {})}
            readOnly={portfolioSupport}
            clinicId={clinicId}
            clinicRole={clinic.role}
            key={clinicId}
            permissions={permissions}
            planFeatures={
              portfolioSupport ? ['whatsapp'] : effectivePlanFeatures
            }
            token={session.session.accessToken}
            onDirtyChange={setSettingsDirty}
            onUnauthorized={handleUnauthorized}
            onOpenCatalog={(view) => {
              requestViewChange(view);
            }}
          />
        ) : (
          <div className="workspace-content">
            <section className="collection-state error-collection">
              <h2>Access not available</h2>
              <p>Your current permissions do not allow this workspace.</p>
            </section>
          </div>
        )}
      </main>

      <nav aria-label="Mobile navigation" className="mobile-navigation">
        <div className="mobile-navigation-primary">
          {mobilePrimaryItems.map(({ icon: Icon, label }) => {
            const active = label === activeView;
            const displayLabel =
              portfolio && label === 'Clinics' ? 'Businesses' : label;
            return (
              <MaterialButton
                aria-label={displayLabel}
                aria-current={active ? 'page' : undefined}
                className={
                  active ? 'mobile-nav-item active' : 'mobile-nav-item'
                }
                key={label}
                type="button"
                onClick={() => {
                  requestViewChange(label);
                }}
              >
                <Icon aria-hidden="true" size={20} />
                <span aria-hidden="true">
                  {label === 'Appointments' ? 'Appts' : displayLabel}
                </span>
              </MaterialButton>
            );
          })}
          {(!portfolio || mobileOverflowItems.length > 0) && (
            <MaterialButton
              ref={mobileMoreButtonRef}
              aria-controls={
                mobileMoreOpen ? 'mobile-more-navigation' : undefined
              }
              aria-label={
                mobileOverflowItems.length > 0
                  ? 'More navigation destinations'
                  : 'App information'
              }
              aria-current={
                mobileOverflowItems.some(({ label }) => label === activeView)
                  ? 'page'
                  : undefined
              }
              aria-expanded={mobileMoreOpen}
              className={
                mobileOverflowItems.some(({ label }) => label === activeView)
                  ? 'mobile-nav-item active'
                  : 'mobile-nav-item'
              }
              type="button"
              onClick={() => {
                setMobileMoreOpen((current) => !current);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && mobileMoreOpen) {
                  event.preventDefault();
                  setMobileMoreOpen(false);
                }
              }}
            >
              <Menu aria-hidden="true" size={20} />
              <span>More</span>
            </MaterialButton>
          )}
        </div>

        {mobileMoreOpen && (
          <div
            className="mobile-more-panel"
            id="mobile-more-navigation"
            ref={mobileMorePanelRef}
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              setMobileMoreOpen(false);
              mobileMoreButtonRef.current?.focus();
            }}
          >
            <div className="mobile-more-heading">
              <strong>
                {mobileOverflowItems.length > 0
                  ? 'More destinations'
                  : 'App information'}
              </strong>
              <span>{clinic?.clinic.name ?? 'Platform administration'}</span>
            </div>
            <div className="mobile-more-items">
              {mobileOverflowItems.map(({ icon: Icon, label }, index) => {
                const active = label === activeView;
                const displayLabel =
                  portfolio && label === 'Clinics' ? 'Businesses' : label;
                return (
                  <MaterialButton
                    ref={index === 0 ? mobileMoreFirstItemRef : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={
                      active ? 'mobile-more-item active' : 'mobile-more-item'
                    }
                    key={label}
                    type="button"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      requestViewChange(label);
                    }}
                  >
                    <Icon aria-hidden="true" size={19} />
                    <span>{displayLabel}</span>
                  </MaterialButton>
                );
              })}
            </div>
            {!portfolio && <AppVersion className="mobile-app-version" />}
          </div>
        )}
      </nav>

      {pendingWorkspaceChange !== null && (
        <SettingsConfirmDialog
          confirmLabel="Discard changes"
          description={
            pendingWorkspaceChange.kind === 'clinic'
              ? 'You have changes that have not been saved. Discard them and switch workspaces?'
              : pendingWorkspaceChange.kind === 'logout'
                ? 'You have changes that have not been saved. Discard them and sign out?'
                : 'You have changes that have not been saved. Discard them and leave this page?'
          }
          onCancel={() => {
            setPendingWorkspaceChange(null);
          }}
          onConfirm={() => {
            const pending = pendingWorkspaceChange;
            setPendingWorkspaceChange(null);
            setSettingsDirty(false);
            setServicesDirty(false);
            setDoctorsDirty(false);
            setPlansDirty(false);
            setBillingDirty(false);
            if (pending.kind === 'clinic') {
              applyClinicChange(pending.clinicId);
            } else if (pending.kind === 'logout') {
              void logout();
            } else if (pending.kind === 'history') {
              allowNextHistoryNavigationRef.current = true;
              window.history.back();
            } else {
              applyViewChange(pending.view, 'push', pending.inboxNeedsReply);
            }
          }}
          pending={false}
          title="Leave without saving?"
        />
      )}
    </div>
  );
}

function NavigationGroup({
  activeView,
  items,
  label,
  onNavigate,
  portfolio,
}: {
  activeView: MainView;
  items: readonly NavItem[];
  label: string;
  onNavigate: (view: MainView) => void;
  portfolio: boolean;
}) {
  return (
    <div className="nav-group">
      <span className="nav-group-label">{label}</span>
      {items.map(({ icon: Icon, label: itemLabel }) => {
        const active = itemLabel === activeView;
        return (
          <MaterialButton
            aria-current={active ? 'page' : undefined}
            className={active ? 'nav-item active' : 'nav-item'}
            key={itemLabel}
            title={
              portfolio && itemLabel === 'Clinics' ? 'Businesses' : itemLabel
            }
            type="button"
            onClick={() => {
              onNavigate(itemLabel);
            }}
          >
            <Icon aria-hidden="true" size={19} />
            <span>
              {portfolio && itemLabel === 'Clinics' ? 'Businesses' : itemLabel}
            </span>
          </MaterialButton>
        );
      })}
    </div>
  );
}

export function LoginPanel({
  initialMessage,
  onAuthenticated,
  portfolio = false,
}: {
  initialMessage?: string;
  portfolio?: boolean;
  onAuthenticated: (session: AuthResponse) => void;
}) {
  const [identifier, setIdentifier] = useState('');
  const [signupName, setSignupName] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [activationToken, setActivationToken] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [mode, setMode] = useState<
    'activate' | 'forgot' | 'register' | 'resend' | 'reset' | 'sign-in'
  >('sign-in');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialMessage ?? '');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const activationPrefix = '#owner-activate=';
    const resetPrefix = '#reset-password=';
    if (window.location.hash.startsWith(activationPrefix)) {
      setActivationToken(
        decodeURIComponent(window.location.hash.slice(activationPrefix.length)),
      );
      setMode('activate');
    } else if (window.location.hash.startsWith(resetPrefix)) {
      setResetToken(
        decodeURIComponent(window.location.hash.slice(resetPrefix.length)),
      );
      setMode('reset');
    }
  }, []);

  async function submit(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const result = await apiRequest('/auth/login', authResponseSchema, {
        body: { identifier, password },
        method: 'POST',
      });
      onAuthenticated(result);
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function activate(
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (password !== passwordConfirmation) {
      setError('Passwords do not match.');
      return;
    }
    if (activationToken === null) return;
    setPending(true);
    setError('');
    try {
      const result = await apiRequest(
        '/auth/owner/activate/confirm',
        ownerActivationConfirmResponseSchema,
        { body: { password, token: activationToken }, method: 'POST' },
      );
      window.history.replaceState(null, '', window.location.pathname);
      setActivationToken(null);
      setMode('sign-in');
      setPassword('');
      setPasswordConfirmation('');
      setNotice(result.message);
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function register(
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const result = await apiRequest(
        '/auth/business/register',
        ownerActivationRequestResponseSchema,
        {
          method: 'POST',
          body: { name: signupName, email: identifier },
        },
      );
      setNotice(result.message);
      // Stay on the recovery path so a delivery failure never traps the owner.
      setMode('resend');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function resend(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const result = await apiRequest(
        '/auth/owner/activate/request',
        ownerActivationRequestResponseSchema,
        { body: { email: identifier }, method: 'POST' },
      );
      setNotice(result.message);
      setMode('sign-in');
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function forgot(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const result = await apiRequest(
        '/auth/forgot-password',
        forgotPasswordResponseSchema,
        { body: { email: identifier }, method: 'POST' },
      );
      setNotice(result.message);
      setMode('sign-in');
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function reset(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (password !== passwordConfirmation) {
      setError('Passwords do not match.');
      return;
    }
    if (resetToken === null) return;
    setPending(true);
    setError('');
    try {
      const result = await apiRequest(
        '/auth/reset-password',
        resetPasswordResponseSchema,
        { body: { password, token: resetToken }, method: 'POST' },
      );
      window.history.replaceState(null, '', window.location.pathname);
      setResetToken(null);
      setMode('sign-in');
      setPassword('');
      setPasswordConfirmation('');
      setNotice(result.message);
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  function openLoginMode(nextMode: 'register' | 'forgot' | 'resend') {
    setError('');
    setNotice('');
    setMode(nextMode);
  }

  return (
    <main
      className={
        portfolio
          ? 'login-shell portfolio-login portfolio-sign-in'
          : 'login-shell'
      }
      id="main-content"
      tabIndex={-1}
    >
      <section className="login-story" aria-labelledby="login-title">
        <div className="login-brand">
          {portfolio ? (
            <MessageSquareText aria-hidden="true" size={26} />
          ) : (
            'CR'
          )}
        </div>
        <p className="section-kicker">
          {portfolio ? 'WhatsApp Portfolio' : 'Clinic Reception'}
        </p>
        <h1 id="login-title">
          {portfolio
            ? 'Manage WhatsApp messages and bookings'
            : 'A calmer front desk starts here.'}
        </h1>
        <p>
          {portfolio
            ? 'Answer customer questions, follow up on inquiries, and manage your calendar in one workspace.'
            : "One dependable workspace for appointments and patient conversations, designed around your clinic's real schedule."}
        </p>
        {!portfolio && (
          <>
            <div className="login-assurance">
              <Check aria-hidden="true" size={18} /> Secure appointment and
              patient communication
            </div>
            <AppVersion className="login-version" />
          </>
        )}
      </section>
      <MaterialPanel className="login-card" aria-labelledby="sign-in-title">
        {!portfolio && (
          <p className="section-kicker">
            {mode === 'activate'
              ? 'Owner activation'
              : mode === 'forgot' || mode === 'reset'
                ? 'Password recovery'
                : 'Welcome back'}
          </p>
        )}
        <h2 id="sign-in-title">
          {mode === 'register'
            ? 'Create your owner account'
            : mode === 'activate'
              ? 'Create your owner password'
              : mode === 'resend'
                ? portfolio
                  ? 'Resend verification email'
                  : 'Resend owner activation'
                : mode === 'forgot'
                  ? 'Reset your password'
                  : mode === 'reset'
                    ? 'Create a new password'
                    : portfolio
                      ? 'Sign in to your workspace'
                      : 'Sign in to your clinic'}
        </h2>
        {(!portfolio || mode !== 'sign-in') && (
          <p>
            {mode === 'activate'
              ? 'Choose a secure password to verify and activate your account.'
              : mode === 'forgot'
                ? 'Enter your verified owner email to receive a secure reset link.'
                : mode === 'reset'
                  ? 'Choose a secure new password. All existing sessions will be signed out.'
                  : portfolio
                    ? mode === 'register'
                      ? 'Use your business email to get a verification link.'
                      : 'Enter the email address you were invited with.'
                    : 'Use your email or clinic login ID to continue.'}
          </p>
        )}
        <form
          onSubmit={(event) =>
            void (mode === 'activate'
              ? activate(event)
              : mode === 'resend'
                ? resend(event)
                : mode === 'forgot'
                  ? forgot(event)
                  : mode === 'reset'
                    ? reset(event)
                    : mode === 'register'
                      ? register(event)
                      : submit(event))
          }
        >
          {mode === 'register' && (
            <label>
              <span>Your name</span>
              <MaterialInput
                required
                maxLength={120}
                autoComplete="name"
                value={signupName}
                onChange={(event) => {
                  setSignupName(event.target.value);
                }}
              />
            </label>
          )}
          {mode !== 'activate' && mode !== 'reset' && (
            <label>
              <span>
                {mode === 'resend' || mode === 'forgot' || mode === 'register'
                  ? 'Owner email address'
                  : portfolio
                    ? 'Email address'
                    : 'Email or login ID'}
              </span>
              <MaterialInput
                autoComplete={
                  mode === 'resend' || mode === 'forgot' || mode === 'register'
                    ? 'email'
                    : 'username'
                }
                required
                type={
                  mode === 'resend' || mode === 'forgot' || mode === 'register'
                    ? 'email'
                    : 'text'
                }
                value={identifier}
                onChange={(event) => {
                  setIdentifier(event.target.value);
                }}
              />
            </label>
          )}
          {mode !== 'resend' && mode !== 'forgot' && mode !== 'register' && (
            <div className="login-password-group">
              <label>
                <span>
                  {mode === 'activate' || mode === 'reset'
                    ? 'New password'
                    : 'Password'}
                </span>
                <div className="password-field-shell">
                  <MaterialInput
                    autoComplete={
                      mode === 'activate' || mode === 'reset'
                        ? 'new-password'
                        : 'current-password'
                    }
                    minLength={mode === 'activate' || mode === 'reset' ? 12 : 8}
                    required
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                  />
                  <MaterialButton
                    aria-label={
                      showPassword ? 'Hide password' : 'Show password'
                    }
                    type="button"
                    onClick={() => {
                      setShowPassword((value) => !value);
                    }}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </MaterialButton>
                </div>
              </label>
              {portfolio && mode === 'sign-in' && (
                <MaterialButton
                  className="login-text-action"
                  variant="text"
                  type="button"
                  onClick={() => {
                    openLoginMode('forgot');
                  }}
                >
                  Forgot password?
                </MaterialButton>
              )}
            </div>
          )}
          {(mode === 'activate' || mode === 'reset') && (
            <label>
              <span>Confirm new password</span>
              <MaterialInput
                autoComplete="new-password"
                minLength={12}
                required
                type="password"
                value={passwordConfirmation}
                onChange={(event) => {
                  setPasswordConfirmation(event.target.value);
                }}
              />
            </label>
          )}
          {notice !== '' && <div className="success-banner">{notice}</div>}
          {error !== '' && (
            <div className="inline-error" role="alert">
              {error}
            </div>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="login-button"
            disabled={pending}
            type="submit"
          >
            {pending && (
              <LoaderCircle className="spin" aria-hidden="true" size={18} />
            )}
            {pending
              ? 'Please wait…'
              : mode === 'activate'
                ? 'Activate account'
                : mode === 'resend'
                  ? portfolio
                    ? 'Send verification email'
                    : 'Send activation email'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : mode === 'reset'
                      ? 'Reset password'
                      : mode === 'register'
                        ? 'Send verification link'
                        : 'Sign in securely'}
          </MaterialButton>
          {mode === 'sign-in' &&
            (portfolio ? (
              <div className="login-secondary-actions">
                <MaterialButton
                  variant="outlined"
                  type="button"
                  onClick={() => {
                    openLoginMode('register');
                  }}
                >
                  Register a new business
                </MaterialButton>
                <div className="login-invitation-help">
                  <span>Already invited?</span>
                  <MaterialButton
                    className="login-text-action"
                    variant="text"
                    type="button"
                    onClick={() => {
                      openLoginMode('resend');
                    }}
                  >
                    Resend verification email
                  </MaterialButton>
                </div>
              </div>
            ) : (
              <div className="login-secondary-actions">
                <div className="login-account-links">
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-action-button"
                    type="button"
                    onClick={() => {
                      openLoginMode('forgot');
                    }}
                  >
                    Forgot password?
                  </MaterialButton>
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-action-button"
                    type="button"
                    onClick={() => {
                      openLoginMode('resend');
                    }}
                  >
                    Resend owner activation
                  </MaterialButton>
                </div>
              </div>
            ))}
          {(mode === 'resend' ||
            mode === 'forgot' ||
            mode === 'reset' ||
            mode === 'register') && (
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-action-button"
              type="button"
              onClick={() => {
                if (mode === 'reset') {
                  window.history.replaceState(
                    null,
                    '',
                    window.location.pathname,
                  );
                  setResetToken(null);
                }
                setError('');
                setMode('sign-in');
              }}
            >
              Back to sign in
            </MaterialButton>
          )}
        </form>
      </MaterialPanel>
    </main>
  );
}

export function RequiredPasswordChangePanel({
  onChanged,
  onLogout,
  portfolio = false,
  session,
}: {
  portfolio?: boolean;
  onChanged: () => void;
  onLogout: () => void;
  session: AuthResponse;
}) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }
    setPending(true);
    setError('');
    try {
      await apiRequest('/auth/change-password', changePasswordResponseSchema, {
        body: { password },
        method: 'POST',
        token: session.accessToken,
      });
      onChanged();
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <main
      className={portfolio ? 'login-shell portfolio-login' : 'login-shell'}
      id="main-content"
      tabIndex={-1}
    >
      <section className="login-story" aria-labelledby="password-change-title">
        <div className="login-brand">{portfolio ? 'WP' : 'CR'}</div>
        <p className="section-kicker">
          {portfolio ? 'WhatsApp Portfolio' : 'Clinic Reception'}
        </p>
        <h1 id="password-change-title">
          {portfolio
            ? 'Protect your business account.'
            : 'Protect your staff account.'}
        </h1>
        <p>
          Replace your temporary password to continue. Your new password is
          private.
        </p>
        <div className="login-assurance">
          <Check aria-hidden="true" size={18} />{' '}
          {portfolio
            ? 'Required once after account creation or password reset'
            : 'Required once after account creation or an Owner reset'}
        </div>
        {!portfolio && <AppVersion className="login-version" />}
      </section>
      <MaterialPanel
        className="login-card"
        aria-labelledby="new-password-title"
      >
        <p className="section-kicker">First sign-in</p>
        <h2 id="new-password-title">Create your own password</h2>
        <p>
          Signed in as {session.user.loginId ?? session.user.email}. Choose at
          least 12 characters to continue.
        </p>
        <form onSubmit={(event) => void submit(event)}>
          <label>
            <span>New password</span>
            <div className="password-field-shell">
              <MaterialInput
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
              <MaterialButton
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                type="button"
                onClick={() => {
                  setShowPassword((value) => !value);
                }}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </MaterialButton>
            </div>
          </label>
          <label>
            <span>Confirm new password</span>
            <MaterialInput
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              type="password"
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value);
              }}
            />
          </label>
          {error !== '' && (
            <div className="inline-error" role="alert">
              {error}
            </div>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="login-button"
            disabled={pending}
            type="submit"
          >
            {pending && (
              <LoaderCircle className="spin" aria-hidden="true" size={18} />
            )}
            {pending ? 'Saving…' : 'Save password and continue'}
          </MaterialButton>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-action-button"
            disabled={pending}
            type="button"
            onClick={onLogout}
          >
            Sign out
          </MaterialButton>
        </form>
      </MaterialPanel>
    </main>
  );
}

function WorkspaceLoading() {
  return (
    <main
      className="session-loading"
      id="main-content"
      aria-live="polite"
      tabIndex={-1}
    >
      <div className="login-brand">CR</div>
      <LoaderCircle className="spin" aria-hidden="true" size={25} />
      <span>Opening your workspace…</span>
    </main>
  );
}

function WorkspaceSectionLoading() {
  return (
    <div className="workspace-content">
      <div className="collection-state" aria-live="polite">
        <LoaderCircle className="spin" size={24} />
        <p>Loading workspace access…</p>
      </div>
    </div>
  );
}

function operationItemsForAccess(
  role: ClinicRole,
  permissions: readonly ClinicPermission[],
  entitlement: PlanEntitlement | null,
  portfolio = false,
  support = false,
): NavItem[] {
  const items: NavItem[] = [];
  if (portfolio) {
    if (role === 'OWNER' && permissions.includes('CLINIC_READ'))
      items.push(dashboardItem);
    if (
      permissions.includes('CONVERSATION_READ') &&
      (support || hasFeature(entitlement, 'whatsapp'))
    )
      items.push(inboxItem);
    if (permissions.includes('CLINIC_READ'))
      items.push(leadsItem, calendarItem);
    return items;
  }
  if (
    role === 'DOCTOR' &&
    hasAnyFeature(entitlement, [
      'appointments',
      'doctor_availability',
      'token_queue',
    ])
  )
    items.push(doctorSelfItem);
  if (
    permissions.includes('DASHBOARD_READ') &&
    hasFeature(entitlement, 'analytics')
  )
    items.push(dashboardItem);
  if (
    permissions.includes('APPOINTMENT_READ') &&
    hasFeature(entitlement, 'appointments')
  )
    items.push(appointmentsItem);
  if (
    permissions.includes('CONVERSATION_READ') &&
    hasFeature(entitlement, 'whatsapp')
  )
    items.push(inboxItem);
  if (
    permissions.includes('PATIENT_READ') &&
    hasFeature(entitlement, 'patients')
  )
    items.push(patientsItem);
  return items;
}

function clinicSetupItemsForAccess(
  permissions: readonly ClinicPermission[],
  entitlement: PlanEntitlement | null,
): NavItem[] {
  const items: NavItem[] = [];
  if (
    permissions.includes('DOCTOR_READ') &&
    hasFeature(entitlement, 'doctor_availability')
  )
    items.push(doctorsItem);
  if (
    permissions.includes('SERVICE_READ') &&
    hasFeature(entitlement, 'services')
  )
    items.push(servicesItem);
  return items;
}

function settingsAvailable(
  permissions: readonly ClinicPermission[],
  entitlement: PlanEntitlement | null,
): boolean {
  return (
    permissions.includes('CLINIC_UPDATE') ||
    (permissions.includes('TEAM_MANAGE') &&
      hasFeature(entitlement, 'staff_management')) ||
    (permissions.includes('STAFF_PERMISSIONS_MANAGE') &&
      hasFeature(entitlement, 'staff_custom_permissions')) ||
    (permissions.includes('WHATSAPP_MANAGE') &&
      hasFeature(entitlement, 'whatsapp'))
  );
}

function defaultViewBeforeContext(
  role: ClinicRole,
  portfolio = false,
): MainView {
  if (portfolio) return role === 'OWNER' ? 'Dashboard' : 'Inbox';
  if (role === 'DOCTOR') return 'My work';
  return role === 'RECEPTIONIST' ? 'Appointments' : 'Dashboard';
}

function defaultViewForAccess(
  role: ClinicRole,
  permissions: readonly ClinicPermission[],
  entitlement: PlanEntitlement | null,
  portfolio = false,
): MainView {
  const available = [
    ...operationItemsForAccess(role, permissions, entitlement, portfolio),
    ...(portfolio ? [] : clinicSetupItemsForAccess(permissions, entitlement)),
  ];
  if (settingsAvailable(permissions, entitlement)) available.push(settingsItem);
  const first = available.at(0);
  if (first !== undefined) return first.label;
  return portfolio ? 'Dashboard' : 'Appointments';
}

function viewAllowedForAccess(
  view: MainView,
  role: ClinicRole,
  permissions: readonly ClinicPermission[],
  entitlement: PlanEntitlement | null,
  isPlatformOwner = false,
  portfolio = false,
): boolean {
  if (view === 'Clinics' || view === 'Plans' || view === 'Billing')
    return isPlatformOwner;
  const portfolioMember = portfolio;
  const allowedItems = [
    ...operationItemsForAccess(
      role,
      permissions,
      entitlement,
      portfolioMember,
      isPlatformOwner && portfolioMember,
    ),
    ...(portfolioMember
      ? []
      : clinicSetupItemsForAccess(permissions, entitlement)),
  ];
  if (allowedItems.some((item) => item.label === view)) return true;
  return view === 'Settings' && settingsAvailable(permissions, entitlement);
}

function hasFeature(
  entitlement: PlanEntitlement | null,
  feature: PlanEntitlement['features'][number],
): boolean {
  if (entitlement === null) return false;
  if (entitlement.source === 'UNASSIGNED') return false;
  if (
    entitlement.subscriptionStatus === 'SUSPENDED' ||
    entitlement.subscriptionStatus === 'CANCELLED'
  )
    return false;
  const now = Date.now();
  if (
    entitlement.subscriptionStartsAt !== null &&
    now < Date.parse(entitlement.subscriptionStartsAt)
  )
    return false;
  if (
    entitlement.subscriptionEndsAt !== null &&
    now >= Date.parse(entitlement.subscriptionEndsAt)
  )
    return false;
  return entitlement.features.includes(feature);
}

function hasAnyFeature(
  entitlement: PlanEntitlement | null,
  features: readonly PlanEntitlement['features'][number][],
): boolean {
  return features.some((feature) => hasFeature(entitlement, feature));
}

function effectiveFeatures(
  entitlement: PlanEntitlement | null,
): PlanEntitlement['features'] {
  return (
    entitlement?.features.filter((feature) =>
      hasFeature(entitlement, feature),
    ) ?? []
  );
}

function unavailableAccessMessage(
  entitlement: PlanEntitlement | null,
  portfolio = false,
): string {
  if (entitlement?.source === 'UNASSIGNED') {
    return portfolio
      ? 'A workspace administrator must activate the business subscription before paid features can be used.'
      : 'A Platform Owner must assign this clinic a subscription before paid modules can be used.';
  }
  if (entitlement?.subscriptionStatus === 'SUSPENDED') {
    return portfolio
      ? 'This business subscription is suspended. Contact your administrator to restore access.'
      : 'This clinic subscription is suspended. Contact the Platform Owner to restore access.';
  }
  if (entitlement?.subscriptionStatus === 'CANCELLED') {
    return portfolio
      ? 'This business subscription is cancelled. Contact your administrator to restore access.'
      : 'This clinic subscription is cancelled. Contact the Platform Owner to restore access.';
  }
  return portfolio
    ? 'Your business role and current plan do not include an available workspace.'
    : 'Your clinic role and current plan do not include an available workspace.';
}

function roleLabel(role: ClinicMembership['role']): string {
  return clinicRoleLabel(role);
}
