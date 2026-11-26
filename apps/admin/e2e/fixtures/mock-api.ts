import type { Page, Route } from '@playwright/test';
import type {
  ClinicPermission,
  PlanFeatureKey,
  Doctor,
  Service,
  PlatformPlan,
  ClinicSubscription,
  ConversationDetail,
  ConversationMessage,
} from '@clinic/contracts';

const primaryClinicId = '11111111-1111-4111-8111-111111111111';
const secondaryClinicId = '22222222-2222-4222-8222-222222222222';
const primaryMembershipId = '33333333-3333-4333-8333-333333333333';
const secondaryMembershipId = '44444444-4444-4444-8444-444444444444';
const userId = '55555555-5555-4555-8555-555555555555';
const timeSlotDoctorId = '66666666-6666-4666-8666-666666666666';
const tokenQueueDoctorId = '77777777-7777-4777-8777-777777777777';
const serviceId = '88888888-8888-4888-8888-888888888888';
const patientId = '99999999-9999-4999-8999-999999999999';
const createdPatientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const appointmentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const queueSessionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const queueEntryId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const conversationId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const allFeatures = [
  'appointments',
  'token_queue',
  'patients',
  'whatsapp',
  'staff_management',
  'staff_custom_permissions',
  'doctor_availability',
  'reports',
  'advanced_reports',
  'analytics',
  'reminders',
  'automation',
  'services',
] as const;

const ownerPermissions = [
  'CLINIC_READ',
  'CLINIC_UPDATE',
  'TEAM_MANAGE',
  'STAFF_PERMISSIONS_MANAGE',
  'WHATSAPP_MANAGE',
  'DOCTOR_READ',
  'DOCTOR_WRITE',
  'SERVICE_READ',
  'SERVICE_WRITE',
  'SCHEDULE_READ',
  'SCHEDULE_WRITE',
  'APPOINTMENT_READ',
  'APPOINTMENT_WRITE',
  'TOKEN_QUEUE_READ',
  'TOKEN_QUEUE_WRITE',
  'PATIENT_READ',
  'PATIENT_WRITE',
  'CONVERSATION_READ',
  'CONVERSATION_WRITE',
  'DASHBOARD_READ',
  'AUDIT_READ',
] as const;

export type FixturePersona = 'doctor' | 'owner' | 'platform' | 'receptionist';

export interface DeterministicApiFixture {
  readonly clinicContextRequests: string[];
  readonly mutationRequests: { body: unknown; method: string; path: string }[];
}

interface FixtureOptions {
  permissions?: readonly ClinicPermission[];
  planFeatures?: readonly PlanFeatureKey[];
  appointmentWorkbench?: boolean;
  availabilityEmpty?: boolean;
  bookingConflict?: boolean;
  bookingDelayMs?: number;
  bookingResponseGate?: Promise<void>;
  bookingMode?: 'TIME_SLOT' | 'TOKEN_QUEUE';
  catalogManagement?: boolean;
  failLogin?: boolean;
  persona?: FixturePersona;
  patientDirectory?: boolean;
  platformManagement?: boolean;
  settingsManagement?: boolean;
  inboxManagement?: boolean;
  unclaimedInboxHandoff?: boolean;
  outboundStatus?: ConversationMessage['status'];
}

export async function installDeterministicApi(
  page: Page,
  {
    permissions,
    planFeatures,
    appointmentWorkbench = false,
    availabilityEmpty = false,
    bookingConflict = false,
    bookingDelayMs = 0,
    bookingResponseGate,
    bookingMode,
    catalogManagement = false,
    failLogin = false,
    persona = 'owner',
    patientDirectory = false,
    platformManagement = false,
    settingsManagement = false,
    inboxManagement = false,
    unclaimedInboxHandoff = false,
    outboundStatus = 'FAILED',
  }: FixtureOptions = {},
): Promise<DeterministicApiFixture> {
  let authenticated = false;
  let conversationMode: ConversationDetail['mode'] = 'HUMAN';
  let unclaimedHandoff = unclaimedInboxHandoff;
  let bookedPatient = {
    id: patientId,
    name: 'Asha Mehta',
    whatsappE164: '+919876543210',
  };
  let workbenchRecords = appointmentWorkbench ? workbenchAppointments() : [];
  const managedDoctor = bookingDoctor('TIME_SLOT') as Doctor;
  let managedService = bookingService('TIME_SLOT') as Service;
  const fixture: DeterministicApiFixture = {
    clinicContextRequests: [],
    mutationRequests: [],
  };

  await page.clock.setFixedTime(new Date('2026-09-24T04:30:00.000Z'));

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = request.method();

    if (!['GET', 'HEAD'].includes(method)) {
      fixture.mutationRequests.push({
        body: request.postDataJSON() as unknown,
        method,
        path,
      });
    }

    if (path === '/auth/refresh' && method === 'POST') {
      if (!authenticated) return json(route, 401, { message: 'Signed out' });
      return json(route, 200, authResponse(persona));
    }
    if (path === '/auth/login' && method === 'POST') {
      if (failLogin) {
        return json(route, 401, {
          message: 'The email or password is incorrect.',
        });
      }
      authenticated = true;
      return json(route, 200, authResponse(persona));
    }
    if (path === '/auth/logout' && method === 'POST') {
      authenticated = false;
      return route.fulfill({ status: 204 });
    }
    if (path === '/auth/forgot-password' && method === 'POST') {
      return json(route, 200, {
        message:
          'If that account exists, password reset instructions were sent.',
      });
    }

    if (!authenticated) return json(route, 401, { message: 'Signed out' });

    if (path === '/tenancy/memberships') {
      return json(route, 200, memberships(persona));
    }
    if (path === '/tenancy/context') {
      const clinicId = request.headers()['x-clinic-id'] ?? primaryClinicId;
      fixture.clinicContextRequests.push(clinicId);
      return json(
        route,
        200,
        clinicContext(persona, clinicId, permissions, planFeatures),
      );
    }
    if (path === '/analytics/dashboard') {
      return json(route, 200, dashboard(url.searchParams.get('date')));
    }
    if (path === '/analytics/owner-overview') {
      return json(route, 200, ownerOverview());
    }

    if (settingsManagement) {
      if (path === '/clinics/current' && method === 'GET') {
        return json(route, 200, clinicProfile());
      }
      if (
        path === '/business/current/assistant/recovery-copy' &&
        method === 'GET'
      ) {
        return json(route, 200, {
          configured: true,
          version: 0,
          enabled: false,
          text: null,
          approvedAt: null,
        });
      }
      if (path === '/whatsapp/connection' && method === 'GET') {
        return json(route, 200, whatsappConnection());
      }
      if (path === '/whatsapp/templates/capabilities' && method === 'GET') {
        return json(route, 200, {
          appointmentConfirmationReady: true,
          reminderReady: false,
          staffFollowUpReady: true,
        });
      }
      if (path === '/team' && method === 'GET') {
        return json(route, 200, []);
      }
      if (path === '/doctors' && method === 'GET') {
        return json(route, 200, [bookingDoctor('TIME_SLOT')]);
      }
      if (path === '/services' && method === 'GET') {
        return json(route, 200, [bookingService('TIME_SLOT')]);
      }
    }

    if (
      inboxManagement &&
      method === 'POST' &&
      (path === `/conversations/${conversationId}/handoff` ||
        path === `/conversations/${conversationId}/resume-bot`)
    ) {
      conversationMode = path.endsWith('/handoff') ? 'HUMAN' : 'BOT';
      unclaimedHandoff = false;
      return json(route, 200, {
        id: conversationId,
        clinicId: primaryClinicId,
        mode: conversationMode,
        botState: 'ROOT_MENU',
        status: 'OPEN',
        assignedUserId: null,
        handoffRequestedAt: null,
        takenOverAt: null,
        takenOverByUserId: null,
      });
    }

    if (inboxManagement && method === 'GET') {
      const detail = {
        ...reviewConversation(outboundStatus),
        mode: conversationMode,
        ...(unclaimedHandoff
          ? {
              handoffRequestedAt: '2026-09-24T04:15:00.000Z',
              handoffReason: 'OWNER_REQUESTED',
              handoffDueAt: '2026-09-24T04:25:00.000Z',
              takenOverAt: null,
              takenOverBy: null,
            }
          : {}),
      };
      if (path === '/conversations') {
        return json(
          route,
          200,
          url.searchParams.get('handoffOnly') === 'true' && !unclaimedHandoff
            ? []
            : [detail],
        );
      }
      if (path === '/conversations/assignees')
        return json(route, 200, [{ id: userId, name: 'Reception staff' }]);
      if (path === `/conversations/${conversationId}`)
        return json(route, 200, detail);
      if (path === `/conversations/${conversationId}/messages`)
        return json(route, 200, reviewMessages(outboundStatus));
      if (path === `/conversations/${conversationId}/response-obligations`)
        return json(route, 200, []);
      if (path === `/conversations/${conversationId}/templates`)
        return json(route, 200, []);
    }

    if (platformManagement && persona === 'platform') {
      if (path === '/platform/clinics' && method === 'GET') {
        return json(route, 200, [platformClinic()]);
      }
      if (path === '/platform/plans' && method === 'GET') {
        return json(route, 200, [reviewPlan()]);
      }
      if (path === '/platform/subscriptions' && method === 'GET') {
        return json(route, 200, [reviewSubscription()]);
      }
      if (path === '/platform/payments' && method === 'GET') {
        return json(route, 200, {
          items: [],
          nextCursor: null,
          truncated: false,
        });
      }
      if (
        path ===
          `/platform/clinics/${primaryClinicId}/whatsapp/message-options` ||
        path === `/platform/clinics/${primaryClinicId}/whatsapp/templates`
      ) {
        return json(route, 200, []);
      }
    }

    if (bookingMode !== undefined) {
      const doctorId =
        bookingMode === 'TOKEN_QUEUE' ? tokenQueueDoctorId : timeSlotDoctorId;
      if (path === '/doctors' && method === 'GET') {
        return json(route, 200, [bookingDoctor(bookingMode)]);
      }
      if (path === '/services' && method === 'GET') {
        return json(route, 200, [bookingService(bookingMode)]);
      }
      if (path === '/patients' && method === 'GET') {
        return json(route, 200, [bookingPatient(patientId, 'Asha Mehta')]);
      }
      if (path === '/patients' && method === 'POST') {
        const body = request.postDataJSON() as {
          email?: string;
          name: string;
          whatsappE164: string;
        };
        bookedPatient = {
          id: createdPatientId,
          name: body.name,
          whatsappE164: body.whatsappE164,
        };
        return json(route, 201, {
          ...bookingPatient(createdPatientId, body.name),
          email: body.email ?? null,
          whatsappE164: body.whatsappE164,
        });
      }
      if (path === '/appointments' && method === 'GET') {
        const records = workbenchRecords;
        const requestedStatus = url.searchParams.get('status');
        const requestedSearch = url.searchParams.get('search')?.toLowerCase();
        return json(
          route,
          200,
          records.filter((record) => {
            if (requestedStatus !== null && record.status !== requestedStatus) {
              return false;
            }
            if (
              requestedSearch !== undefined &&
              !record.patient.name.toLowerCase().includes(requestedSearch) &&
              !record.bookingReference.toLowerCase().includes(requestedSearch)
            ) {
              return false;
            }
            return true;
          }),
        );
      }
      if (
        /^\/appointments\/[0-9a-f-]+\/notification$/.test(path) &&
        method === 'GET'
      ) {
        return json(route, 200, null);
      }
      const actionMatch =
        /^\/appointments\/([0-9a-f-]+)\/(confirm|complete|no-show|cancel)$/.exec(
          path,
        );
      if (actionMatch !== null && method === 'POST') {
        const record = workbenchRecords.find(({ id }) => id === actionMatch[1]);
        if (record === undefined) {
          return json(route, 404, { message: 'Appointment not found.' });
        }
        const nextStatus: 'CANCELLED' | 'COMPLETED' | 'CONFIRMED' | 'NO_SHOW' =
          actionMatch[2] === 'confirm'
            ? 'CONFIRMED'
            : actionMatch[2] === 'complete'
              ? 'COMPLETED'
              : actionMatch[2] === 'no-show'
                ? 'NO_SHOW'
                : 'CANCELLED';
        const updated = { ...record, status: nextStatus };
        workbenchRecords = workbenchRecords.map((item) =>
          item.id === updated.id ? updated : item,
        );
        return json(route, 201, updated);
      }
      if (path === '/availability' && method === 'GET') {
        return json(route, 200, {
          date: '2026-09-24',
          doctorId,
          serviceId,
          timezone: 'Asia/Kolkata',
          slots: availabilityEmpty
            ? []
            : [
                {
                  doctorId,
                  doctorName: 'Dr. Mira Shah',
                  durationMinutes: 30,
                  endAt: '2026-09-24T07:00:00.000Z',
                  endLocalTime: '12:30',
                  localDate: '2026-09-24',
                  startAt: '2026-09-24T06:30:00.000Z',
                  startLocalTime: '12:00',
                  timezone: 'Asia/Kolkata',
                },
              ],
        });
      }
      if (path === '/token-queue/availability' && method === 'GET') {
        return json(route, 200, {
          doctorId,
          localDate: '2026-09-24',
          sessions: availabilityEmpty
            ? []
            : [queueSession(doctorId, { available: true })],
        });
      }
      if (
        bookingMode === 'TOKEN_QUEUE' &&
        path === '/token-queue/sessions' &&
        method === 'GET'
      ) {
        return json(route, 200, [
          queueSession(doctorId, { nextTokenNumber: 9 }),
        ]);
      }
      if (
        bookingMode === 'TOKEN_QUEUE' &&
        path === `/token-queue/sessions/${queueSessionId}` &&
        method === 'GET'
      ) {
        const current = {
          appointmentId,
          calledAt: '2026-09-24T06:00:00.000Z',
          completedAt: null,
          id: queueEntryId,
          patient: { name: 'Asha Mehta', whatsappE164: '+919876543210' },
          queueSessionId,
          service: { name: 'General consultation' },
          status: 'CURRENT',
          tokenNumber: 7,
        };
        const waiting = {
          ...current,
          calledAt: null,
          id: 'fafafafa-fafa-4afa-8afa-fafafafafafa',
          patient: {
            name: 'A patient with a deliberately long display name',
            whatsappE164: '+919812345678',
          },
          status: 'WAITING',
          tokenNumber: 8,
        };
        return json(route, 200, {
          current,
          entries: [current, waiting],
          nextWaitingTokenNumber: 8,
          session: queueSession(doctorId, { nextTokenNumber: 9 }),
          waitingCount: 1,
        });
      }
      if (path === '/appointments' && method === 'POST') {
        await bookingResponseGate;
        if (bookingDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, bookingDelayMs));
        }
        if (bookingConflict) {
          return json(route, 409, {
            message:
              'That time was just booked. Choose another available time.',
          });
        }
        return json(route, 201, bookingAppointment(bookingMode, bookedPatient));
      }
      if (path === '/token-queue/bookings' && method === 'POST') {
        await bookingResponseGate;
        if (bookingDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, bookingDelayMs));
        }
        if (bookingConflict) {
          return json(route, 409, {
            message:
              'That queue session is no longer available. Choose another session.',
          });
        }
        return json(route, 201, {
          appointmentId,
          bookingReference: 'CLINIC-Q-0001',
          entry: {
            appointmentId,
            calledAt: null,
            completedAt: null,
            id: queueEntryId,
            queueSessionId,
            status: 'WAITING',
            tokenNumber: 4,
          },
          session: queueSession(doctorId, { nextTokenNumber: 5 }),
        });
      }
      if (path === `/appointments/${appointmentId}` && method === 'GET') {
        return json(route, 200, bookingAppointment(bookingMode, bookedPatient));
      }
    }

    if (patientDirectory) {
      const patient = bookingPatient(patientId, 'Asha Mehta');
      if (path === '/patients' && method === 'GET') {
        const search = url.searchParams.get('search')?.toLowerCase();
        const matches =
          search === undefined ||
          'asha mehta'.includes(search) ||
          '+919876543210'.includes(search);
        return json(route, 200, matches ? [patient] : []);
      }
      if (path === `/patients/${patientId}` && method === 'GET') {
        return json(route, 200, {
          ...patient,
          conversationId,
          doctorsSeen: [{ id: timeSlotDoctorId, name: 'Dr. Mira Shah' }],
          previousAppointments: [],
          servicesUsed: [{ id: serviceId, name: 'General consultation' }],
          upcomingAppointments: [],
        });
      }
    }

    if (catalogManagement) {
      if (path === '/doctor/me' && method === 'GET') {
        return json(route, 200, managedDoctor);
      }
      if (path === '/doctor/me/appointments' && method === 'GET') {
        return json(route, 200, [
          bookingAppointment('TIME_SLOT', {
            id: patientId,
            name: 'Asha Mehta',
            whatsappE164: '+919876543210',
          }),
        ]);
      }
      if (path === '/doctors' && method === 'GET') {
        return json(route, 200, [managedDoctor]);
      }
      if (path === '/services' && method === 'GET') {
        return json(route, 200, [managedService]);
      }
      if (path === '/specializations' && method === 'GET') {
        return json(route, 200, []);
      }
      if (
        path === `/doctors/${managedDoctor.id}/schedule` &&
        method === 'GET'
      ) {
        return json(route, 200, {
          breaks: [],
          clinicOpeningHours: [
            {
              endLocalTime: '17:00',
              id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
              isActive: true,
              startLocalTime: '09:00',
              weekday: 1,
            },
          ],
          doctorId: managedDoctor.id,
          exceptions: [],
          scheduleMode: 'INHERIT_CLINIC',
          timezone: 'Asia/Kolkata',
          weeklySchedules: [],
        });
      }
      if (path === `/services/${managedService.id}` && method === 'PATCH') {
        const body = request.postDataJSON() as Partial<Service>;
        managedService = {
          ...managedService,
          ...body,
          updatedAt: '2026-09-25T05:00:00.000Z',
        };
        return json(route, 200, managedService);
      }
      if (
        path === `/services/${managedService.id}/doctors` &&
        method === 'PUT'
      ) {
        return json(route, 200, managedService);
      }
    }

    if (
      path === '/doctors' ||
      path === '/services' ||
      path === '/patients' ||
      path === '/appointments' ||
      path === '/conversations' ||
      path === '/conversations/assignees' ||
      path === '/platform/clinics' ||
      path === '/platform/plans'
    ) {
      return json(route, 200, []);
    }
    if (path === '/conversations/events') {
      return route.fulfill({
        body: '',
        contentType: 'text/event-stream',
        status: 200,
      });
    }

    return json(route, 404, {
      message: `No deterministic fixture for ${path}`,
    });
  });

  return fixture;
}

function authResponse(persona: FixturePersona): object {
  return {
    accessToken: `synthetic-${persona}-access-token`,
    expiresInSeconds: 900,
    user: {
      id: userId,
      email: persona === 'doctor' ? null : `${persona}@example.test`,
      loginId: persona === 'doctor' ? 'doctor-browser-fixture' : null,
      mustChangePassword: false,
      name: fixtureName(persona),
      platformRole: persona === 'platform' ? 'PLATFORM_OWNER' : null,
    },
  };
}

function memberships(persona: FixturePersona): object[] {
  if (persona === 'platform') return [];
  const role = persona === 'owner' ? 'OWNER' : persona.toUpperCase();
  return [
    membership(
      primaryClinicId,
      primaryMembershipId,
      'Redesign Clinic One',
      role,
    ),
    ...(persona === 'owner'
      ? [
          membership(
            secondaryClinicId,
            secondaryMembershipId,
            'Redesign Clinic Two',
            role,
          ),
        ]
      : []),
  ];
}

function membership(
  clinicId: string,
  membershipId: string,
  name: string,
  role: string,
): object {
  return {
    clinic: {
      currency: 'INR',
      id: clinicId,
      name,
      slug: name.toLowerCase().replaceAll(' ', '-'),
      timezone: 'Asia/Kolkata',
    },
    id: membershipId,
    role,
  };
}

function clinicContext(
  persona: FixturePersona,
  clinicId: string,
  permissions?: readonly ClinicPermission[],
  planFeatures?: readonly PlanFeatureKey[],
): object {
  const doctorPermissions = [
    'APPOINTMENT_READ',
    'PATIENT_READ',
    'SCHEDULE_READ',
    'SCHEDULE_WRITE',
    'TOKEN_QUEUE_READ',
    'TOKEN_QUEUE_WRITE',
  ];
  const receptionistPermissions = [
    'CLINIC_READ',
    'DOCTOR_READ',
    'SERVICE_READ',
    'SCHEDULE_READ',
    'APPOINTMENT_READ',
    'APPOINTMENT_WRITE',
    'TOKEN_QUEUE_READ',
    'TOKEN_QUEUE_WRITE',
    'PATIENT_READ',
    'PATIENT_WRITE',
    'CONVERSATION_READ',
    'CONVERSATION_WRITE',
  ];
  return {
    clinicId,
    currency: 'INR',
    entitlement: {
      doctorLimit: null,
      features: planFeatures ?? [...allFeatures],
      plan: null,
      receptionistLimit: null,
      source: 'LEGACY_FULL_ACCESS',
      subscriptionEndsAt: null,
      subscriptionStartsAt: null,
      subscriptionStatus: null,
    },
    membershipId:
      clinicId === secondaryClinicId
        ? secondaryMembershipId
        : primaryMembershipId,
    permissions:
      permissions ??
      (persona === 'doctor'
        ? doctorPermissions
        : persona === 'receptionist'
          ? receptionistPermissions
          : [...ownerPermissions]),
    role:
      persona === 'owner'
        ? 'OWNER'
        : persona === 'platform'
          ? 'OWNER'
          : persona.toUpperCase(),
    timezone: 'Asia/Kolkata',
  };
}

function dashboard(requestedDate: string | null): object {
  return {
    counts: {
      cancelled: 0,
      completed: 2,
      confirmed: 3,
      noShow: 0,
      pending: 0,
      total: 5,
    },
    date: requestedDate ?? '2026-09-24',
    handoffWaiting: 1,
    messageFailures: [],
    recentConversations: [],
    timezone: 'Asia/Kolkata',
    upcomingAppointments: [],
  };
}

function ownerOverview(): object {
  return {
    counts: {
      activeDoctors: 2,
      activeServices: 3,
      activeStaff: 2,
      readyDoctors: 2,
    },
    messages: { reminderReady: true, staffFollowUpReady: true },
    setup: {
      clinicDetails: true,
      clinicHours: true,
      doctors: true,
      services: true,
      staff: true,
      whatsapp: true,
    },
    whatsapp: {
      approvedTemplateCount: 2,
      configured: true,
      displayPhoneNumber: '+91 90000 00000',
      lastSuccessfulOutboundAt: '2026-09-24T03:30:00.000Z',
      lastWebhookAt: '2026-09-24T03:29:00.000Z',
      ready: true,
      status: 'CONNECTED',
    },
  };
}

function clinicProfile(): object {
  return {
    addressLine1: '18 Wellness Avenue',
    addressLine2: 'Near Central Park',
    city: 'Pune',
    country: 'IN',
    currency: 'INR',
    defaultBookingHorizonDays: 30,
    defaultLeadTimeMinutes: 60,
    email: 'hello@redesign.example.test',
    id: primaryClinicId,
    latitude: null,
    longitude: null,
    name: 'Redesign Clinic One',
    openingHours: [
      {
        endLocalTime: '17:00',
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        isActive: true,
        startLocalTime: '09:00',
        weekday: 1,
      },
    ],
    phone: '+919000000000',
    postalCode: '411001',
    reminder24HourEnabled: true,
    reminder2HourEnabled: false,
    slug: 'redesign-clinic-one',
    state: 'Maharashtra',
    status: 'ACTIVE',
    timezone: 'Asia/Kolkata',
    updatedAt: '2026-09-24T04:00:00.000Z',
  };
}

function whatsappConnection(): object {
  return {
    approvedTemplateCount: 1,
    assetsStatus: 'VALIDATED',
    assetsValidatedAt: '2026-09-24T03:00:00.000Z',
    businessAccountName: 'Redesign Clinic One',
    callbackVerifiedAt: '2026-09-24T03:05:00.000Z',
    configured: true,
    connectionStatus: 'CONNECTED',
    credentialsStatus: 'VALIDATED',
    credentialsValidatedAt: '2026-09-24T03:00:00.000Z',
    disconnectedAt: null,
    displayPhoneNumber: '+91 90000 00000',
    hasRecentWebhook: true,
    hasSuccessfulOutbound: true,
    id: '12121212-1212-4121-8121-121212121212',
    lastErrorAt: null,
    lastErrorCode: null,
    lastSuccessfulOutboundAt: '2026-09-24T03:30:00.000Z',
    lastTemplateSyncAt: '2026-09-24T03:20:00.000Z',
    lastWebhookAt: '2026-09-24T03:29:00.000Z',
    phoneNumberId: 'synthetic-phone-id',
    phoneRegisteredAt: '2026-09-24T03:10:00.000Z',
    phoneRegistrationStatus: 'REGISTERED',
    provider: 'META',
    readinessReasons: [],
    ready: true,
    subscriptionStatus: 'SUBSCRIBED',
    subscriptionUpdatedAt: '2026-09-24T03:15:00.000Z',
    templateCount: 1,
    wabaId: 'synthetic-waba-id',
  };
}

function platformClinic(): object {
  return {
    currency: 'INR',
    id: primaryClinicId,
    invitationLastAttemptAt: '2026-09-24T02:00:00.000Z',
    invitationStatus: 'SENT',
    name: 'North Star Clinic With A Deliberately Long Legal Display Name',
    ownerCount: 1,
    ownerEmail: 'owner@north-star.example.test',
    ownerStatus: 'ACTIVE',
    slug: 'north-star-clinic',
    status: 'ACTIVE',
    timezone: 'Asia/Kolkata',
    whatsappStatus: 'CONNECTED',
  };
}

function reviewMessages(
  outboundStatus: ConversationMessage['status'],
): ConversationMessage[] {
  return [
    {
      id: 'f3333333-3333-4333-8333-333333333333',
      conversationId,
      createdAt: '2026-09-24T04:00:00.000Z',
      direction: 'INBOUND',
      senderType: 'PATIENT',
      messageType: 'TEXT',
      status: 'RECEIVED',
      textBody:
        'Please help me choose an appointment for tomorrow. My reference is ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.',
      structuredPayload: null,
      failureCode: null,
      failureMessage: null,
      providerMessageId: 'synthetic-inbound',
      sentByUser: null,
    },
    {
      id: 'f4444444-4444-4444-8444-444444444444',
      conversationId,
      createdAt: '2026-09-24T04:05:00.000Z',
      direction: 'OUTBOUND',
      senderType: 'USER',
      messageType: 'TEXT',
      status: outboundStatus,
      textBody:
        'We can help you select an available appointment. Which service would you like?',
      structuredPayload: null,
      failureCode: outboundStatus === 'FAILED' ? 'PROVIDER_UNAVAILABLE' : null,
      failureMessage:
        outboundStatus === 'FAILED'
          ? 'The provider could not deliver this message.'
          : null,
      providerMessageId: null,
      sentByUser: { id: userId, name: 'Reception staff' },
    },
  ];
}

function reviewConversation(
  outboundStatus: ConversationMessage['status'],
): ConversationDetail {
  const lastMessage = reviewMessages(outboundStatus)[1];
  if (!lastMessage) throw new Error('Review requires an outbound message');
  return {
    id: conversationId,
    clinicId: primaryClinicId,
    patient: {
      id: patientId,
      name: 'Asha Mehta',
      whatsappE164: '+919876543210',
    },
    assignedUser: { id: userId, name: 'Reception staff' },
    botState: 'ROOT_MENU',
    mode: 'HUMAN',
    status: 'OPEN',
    unreadCount: 0,
    handoffRequestedAt: '2026-09-24T04:00:00.000Z',
    takenOverAt: '2026-09-24T04:01:00.000Z',
    takenOverBy: { id: userId, name: 'Reception staff' },
    lastInboundAt: '2026-09-24T04:00:00.000Z',
    lastOutboundAt: '2026-09-24T04:05:00.000Z',
    lastMessageAt: lastMessage.createdAt,
    lastMessage,
    upcomingAppointment: null,
  };
}

function reviewPlan(): PlatformPlan {
  return {
    id: 'f1111111-1111-4111-8111-111111111111',
    code: 'REVIEW',
    name: 'Clinic operations',
    description: 'Synthetic UI review plan',
    currency: 'INR',
    billingPeriod: 'MONTHLY',
    priceMinor: 49900,
    doctorLimit: 3,
    receptionistLimit: 2,
    features: [...allFeatures],
    isActive: true,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function reviewSubscription(): ClinicSubscription {
  const plan = reviewPlan();
  return {
    id: 'f2222222-2222-4222-8222-222222222222',
    clinic: {
      id: primaryClinicId,
      name: 'North Star Clinic With A Deliberately Long Legal Display Name',
      slug: 'north-star-clinic',
    },
    plan: {
      id: plan.id,
      code: plan.code,
      name: plan.name,
      isActive: plan.isActive,
    },
    agreedPriceMinor: plan.priceMinor,
    currency: plan.currency,
    startsAt: '2026-09-01T00:00:00.000Z',
    endsAt: '2026-10-01T23:59:59.999Z',
    status: 'ACTIVE',
    doctorLimitOverride: null,
    receptionistLimitOverride: null,
    effectiveDoctorLimit: 3,
    effectiveReceptionistLimit: 2,
    activeDoctorCount: 1,
    activeReceptionistCount: 1,
    doctorOverLimit: false,
    receptionistOverLimit: false,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function fixtureName(persona: FixturePersona): string {
  if (persona === 'doctor') return 'Dr. Browser Fixture';
  if (persona === 'platform') return 'Platform Browser Fixture';
  if (persona === 'receptionist') return 'Reception Browser Fixture';
  return 'Owner Browser Fixture';
}

function bookingDoctor(bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE'): object {
  const id =
    bookingMode === 'TOKEN_QUEUE' ? tokenQueueDoctorId : timeSlotDoctorId;
  return {
    bookingHorizonDays: 30,
    bookingMode,
    bookingReady: true,
    consultationFeeMinor: 75000,
    createdAt: '2026-09-01T00:00:00.000Z',
    currency: 'INR',
    defaultSlotDurationMinutes: 30,
    id,
    isActive: true,
    leadTimeMinutes: 0,
    name: 'Dr. Mira Shah',
    scheduleMode: 'INHERIT_CLINIC',
    services: [
      {
        durationOverrideMinutes: null,
        feeOverrideMinor: null,
        id: serviceId,
        name: 'General consultation',
      },
    ],
    setupIssues: [],
    specialization: 'General Medicine',
    specializationCustom: null,
    specializationId: 'general-medicine',
    updatedAt: '2026-09-24T00:00:00.000Z',
    weeklyScheduleCount: 5,
  };
}

function bookingService(bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE'): object {
  const doctor = bookingDoctor(bookingMode) as {
    id: string;
    isActive: boolean;
    name: string;
    specialization: string;
  };
  return {
    bookingReady: true,
    createdAt: '2026-09-01T00:00:00.000Z',
    currency: 'INR',
    description: 'A deterministic browser-test service.',
    doctors: [
      {
        durationOverrideMinutes: null,
        feeOverrideMinor: null,
        id: doctor.id,
        isActive: doctor.isActive,
        name: doctor.name,
        specialization: doctor.specialization,
      },
    ],
    durationMinutes: 30,
    feeMinor: 75000,
    id: serviceId,
    isActive: true,
    name: 'General consultation',
    updatedAt: '2026-09-24T00:00:00.000Z',
  };
}

function bookingPatient(id: string, name: string): object {
  return {
    appointmentCount: 1,
    email: 'asha@example.test',
    firstSeenAt: '2026-09-01T00:00:00.000Z',
    id,
    lastAppointmentAt: '2026-09-10T06:30:00.000Z',
    lastDoctor: { id: timeSlotDoctorId, name: 'Dr. Mira Shah' },
    lastSeenAt: '2026-09-10T06:30:00.000Z',
    name,
    nextAppointmentAt: null,
    status: 'ACTIVE',
    whatsappE164: '+919876543210',
  };
}

function queueSession(
  doctorId: string,
  extra: { available: boolean } | { nextTokenNumber: number },
): object {
  return {
    closedAt: null,
    doctorId,
    endsAt: '2026-09-24T07:30:00.000Z',
    id: queueSessionId,
    localDate: '2026-09-24',
    startsAt: '2026-09-24T05:30:00.000Z',
    status: 'OPEN',
    timezone: 'Asia/Kolkata',
    ...extra,
  };
}

function bookingAppointment(
  bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE',
  patient: { id: string; name: string; whatsappE164: string },
): object {
  const doctorId =
    bookingMode === 'TOKEN_QUEUE' ? tokenQueueDoctorId : timeSlotDoctorId;
  const startsAt =
    bookingMode === 'TOKEN_QUEUE'
      ? '2026-09-24T05:30:00.000Z'
      : '2026-09-24T06:30:00.000Z';
  const endsAt =
    bookingMode === 'TOKEN_QUEUE'
      ? '2026-09-24T07:30:00.000Z'
      : '2026-09-24T07:00:00.000Z';
  return {
    bookingMode,
    bookingReference:
      bookingMode === 'TOKEN_QUEUE' ? 'CLINIC-Q-0001' : 'CLINIC-A-0001',
    cancellationReason: null,
    cancelledAt: null,
    createdAt: '2026-09-24T04:31:00.000Z',
    createdByUserId: userId,
    currency: 'INR',
    doctor: { id: doctorId, name: 'Dr. Mira Shah' },
    endAt: endsAt,
    events: [],
    feeMinor: 75000,
    id: appointmentId,
    patient,
    service: { id: serviceId, name: 'General consultation' },
    source: 'ADMIN',
    startAt: startsAt,
    status: 'CONFIRMED',
    timezone: 'Asia/Kolkata',
    tokenQueue:
      bookingMode === 'TOKEN_QUEUE'
        ? {
            queueSessionId,
            session: {
              endsAt,
              startsAt,
              status: 'OPEN',
              timezone: 'Asia/Kolkata',
            },
            status: 'WAITING',
            tokenNumber: 4,
          }
        : null,
    updatedAt: '2026-09-24T04:31:00.000Z',
  };
}

function workbenchAppointments(): (ReturnType<typeof bookingAppointment> & {
  bookingReference: string;
  id: string;
  patient: { id: string; name: string; whatsappE164: string };
  status: 'HELD' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
})[] {
  const states = [
    ['eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'HELD', 'Hana Rao'],
    ['ffffffff-ffff-4fff-8fff-ffffffffffff', 'CONFIRMED', 'Asha Mehta'],
    ['00000000-0000-4000-8000-000000000001', 'COMPLETED', 'Bina Singh'],
    ['00000000-0000-4000-8000-000000000002', 'CANCELLED', 'Charu Nair'],
    ['00000000-0000-4000-8000-000000000003', 'NO_SHOW', 'Dev Patel'],
  ] as const;
  return states.map(([id, status, name], index) => ({
    ...bookingAppointment('TIME_SLOT', {
      id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`,
      name,
      whatsappE164: `+9198765432${String(index)}`,
    }),
    bookingReference: `CLINIC-${String(index + 1).padStart(4, '0')}`,
    cancellationReason:
      status === 'CANCELLED' ? 'Patient requested cancellation' : null,
    cancelledAt: status === 'CANCELLED' ? '2026-09-24T05:00:00.000Z' : null,
    events: [
      {
        actorType: 'USER',
        actorUserId: userId,
        createdAt: '2026-09-24T04:31:00.000Z',
        eventType: 'APPOINTMENT_CREATED',
        id: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        metadata: {},
      },
    ],
    id,
    patient: {
      id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`,
      name,
      whatsappE164: `+9198765432${String(index)}`,
    },
    status,
  }));
}

async function json(
  route: Route,
  status: number,
  body: unknown,
): Promise<void> {
  await route.fulfill({ json: body, status });
}
