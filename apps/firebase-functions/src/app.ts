import { randomUUID } from 'node:crypto';
import type { FirebaseMetrics } from './observability/metrics.service.js';
import type { FirebaseTemplateCompatibility } from './whatsapp/template-compatibility.service.js';
import { permanentDeletionRouter } from './record-deletion/permanent-deletion.routes.js';
import type { FirebasePermanentDeletion } from './record-deletion/purge-service.js';
import { operationsRouter } from './operations/operations.routes.js';
import { messageRecoveryRouter } from './operations/operations.routes.js';
import { reminderRecoveryRouter } from './operations/operations.routes.js';
import { payloadRetentionRouter } from './operations/operations.routes.js';
import type { FirebasePayloadRetention } from './operations/payload-retention.service.js';
import { recordDeletionRouter } from './record-deletion/record-deletion.routes.js';
import type { FirebaseRecordDeletion } from './record-deletion/record-deletion.service.js';
import type { FirebaseReminderRecovery } from './operations/reminder-recovery.service.js';
import type { FirebaseMessageRecovery } from './operations/message-recovery.service.js';
import type { FirebaseOperationsService } from './operations/operations.service.js';
import { reportsRouter } from './reports/reports.routes.js';
import type { FirebaseReportsService } from './reports/reports.service.js';
import { paymentRouter } from './billing/payment.routes.js';
import type { FirebasePaymentService } from './billing/payment.service.js';
import { analyticsRouter } from './analytics/analytics.routes.js';
import type { FirebaseAnalyticsService } from './analytics/analytics.service.js';
import type { FirebaseInboxService } from './inbox/inbox.service.js';
import type { FirebaseInboxLiveService } from './inbox/inbox-live.service.js';
import { inboxRouter } from './inbox/inbox.routes.js';
import { notificationRouter } from './patient-portal/notification.routes.js';
import type { FirebaseAppointmentNotifications } from './patient-portal/appointment-notifications.service.js';
import {
  portalRouter,
  type PortalRoutes,
} from './patient-portal/portal.routes.js';
import express, { type ErrorRequestHandler } from 'express';
import type { FirebaseAccessService } from './identity/access.service.js';
import { BackendError } from './errors.js';
import { healthResponseSchema } from '@clinic/contracts';
import { changePasswordSchema } from '@clinic/contracts';
import {
  type AuthSessionService,
  REFRESH_COOKIE_NAME,
  type SessionResult,
} from './identity/auth-session.service.js';
import type { AuthRateLimiter } from './identity/auth-rate-limiter.js';
import type { PlatformBootstrapService } from './identity/platform-bootstrap.service.js';
import type { OwnerCredentialsService } from './identity/owner-credentials.service.js';
import type { PlatformClinicsService } from './platform/platform-clinics.service.js';
import { teamRouter } from './team/team.routes.js';
import type { FirebaseTeamService } from './team/team.service.js';
import { clinicSettingsRouter } from './clinic/clinic-settings.routes.js';
import { businessProfileRouter } from './business/business-profile.routes.js';
import { businessInquiryRouter } from './business/business-inquiry.routes.js';
import type { FirebaseBusinessInquiryService } from './business/business-inquiry.service.js';
import type { FirebaseBusinessProfileService } from './business/business-profile.service.js';
import type { FirebaseClinicSettingsService } from './clinic/clinic-settings.service.js';
import { catalogRouter } from './catalog/catalog.routes.js';
import type { FirebaseCatalogService } from './catalog/catalog.service.js';
import { schedulingRouter } from './scheduling/scheduling.routes.js';
import type { FirebaseScheduleService } from './scheduling/schedule.service.js';
import type { FirebaseAvailabilityService } from './scheduling/availability.service.js';
import { patientsRouter } from './patients/patients.routes.js';
import type { FirebasePatientsService } from './patients/patients.service.js';
import { appointmentsRouter } from './appointments/appointments.routes.js';
import type { FirebaseAppointmentsService } from './appointments/appointments.service.js';
import { tokenQueueRouter } from './token-queue/token-queue.routes.js';
import type { FirebaseTokenQueueService } from './token-queue/token-queue.service.js';
import type { FirebaseWhatsAppConnectionService } from './whatsapp/connection.service.js';
import type { FirebaseWhatsAppOperationsService } from './whatsapp/operations.service.js';
import type { FirebaseEmbeddedSignupService } from './whatsapp/signup.service.js';
import { embeddedSignupRouter } from './whatsapp/signup.routes.js';
import { whatsAppConnectionRouter } from './whatsapp/connection.routes.js';
import { whatsAppWebhookRouter } from './whatsapp/webhook.routes.js';
import type { FirebaseWhatsAppWebhookService } from './whatsapp/webhook.service.js';
import type { FirebaseWebhookProcessor } from './whatsapp/webhook-processor.service.js';
import { webhookProcessingRouter } from './whatsapp/webhook-processing.routes.js';
import { conversationControlRouter } from './whatsapp/conversation-control.routes.js';
import { outboundRouter } from './whatsapp/outbound.routes.js';
import { templateRouter } from './whatsapp/template.routes.js';
import { templateSetupRouter } from './whatsapp/template-setup.routes.js';
import type { FirebaseTemplateSetupService } from './whatsapp/template-setup.service.js';
import type { FirebaseTemplateCatalogueService } from './whatsapp/template-catalogue.service.js';
import type { FirebaseOutboundService } from './whatsapp/outbound.service.js';
import type { FirebaseConversationControlService } from './whatsapp/conversation-control.service.js';
import { whatsAppReconciliationRouter } from './whatsapp/reconciliation.routes.js';
import {
  billingRouter,
  type BillingRouteDependencies,
} from './billing/billing.routes.js';
import {
  ownerActivationRequestSchema,
  ownerActivationConfirmSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from '@clinic/contracts';
export interface BackendDependencies {
  metrics?: FirebaseMetrics;
  templateCompatibility?: FirebaseTemplateCompatibility;
  permanentDeletion?: FirebasePermanentDeletion;
  recordDeletion?: FirebaseRecordDeletion;
  payloadRetention?: FirebasePayloadRetention;
  reminderRecovery?: FirebaseReminderRecovery;
  messageRecovery?: FirebaseMessageRecovery;
  operations?: FirebaseOperationsService;
  reports?: FirebaseReportsService;
  payments?: FirebasePaymentService;
  analytics?: FirebaseAnalyticsService;
  inbox?: { service: FirebaseInboxService; live: FirebaseInboxLiveService };
  portal?: PortalRoutes | undefined;
  appointmentNotifications?: FirebaseAppointmentNotifications;
  access: FirebaseAccessService;
  readiness: () => Promise<void>;
  sessions: AuthSessionService;
  rateLimiter: AuthRateLimiter;
  allowedOrigins: readonly string[];
  secureCookies: boolean;
  bootstrap?: PlatformBootstrapService;
  ownerCredentials?: OwnerCredentialsService;
  platformClinics?: PlatformClinicsService;
  team?: FirebaseTeamService;
  clinicSettings?: FirebaseClinicSettingsService;
  businessProfile?: FirebaseBusinessProfileService;
  businessInquiries?: FirebaseBusinessInquiryService;
  catalog?: FirebaseCatalogService;
  patients?: FirebasePatientsService;
  appointments?: FirebaseAppointmentsService;
  tokenQueue?: FirebaseTokenQueueService;
  whatsAppConnection?: FirebaseWhatsAppConnectionService;
  whatsAppOperations?: FirebaseWhatsAppOperationsService;
  whatsAppSignup?: FirebaseEmbeddedSignupService;
  whatsAppWebhooks?: FirebaseWhatsAppWebhookService;
  webhookProcessor?: FirebaseWebhookProcessor;
  conversationControls?: FirebaseConversationControlService;
  outbound?: FirebaseOutboundService;
  templateCatalogue?: FirebaseTemplateCatalogueService;
  templateSetup?: FirebaseTemplateSetupService;
  scheduling?: {
    schedules: FirebaseScheduleService;
    availability: FirebaseAvailabilityService;
  };
  billing?: BillingRouteDependencies;
}

export function createFirebaseApplication(dependencies: BackendDependencies) {
  const app = express();
  app.disable('x-powered-by');
  // Use the direct transport address; client X-Forwarded-For never controls throttling.
  app.set('trust proxy', false);
  if (dependencies.metrics) app.use(dependencies.metrics.middleware);
  app.use((_request, response, next) => {
    response.setHeader('X-Request-Id', randomUUID());
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use((request, response, next) => {
    const origin = request.headers.origin;
    if (origin !== undefined) {
      if (!dependencies.allowedOrigins.includes(origin)) {
        next(
          new BackendError(
            403,
            'FORBIDDEN',
            'The request origin is not allowed.',
          ),
        );
        return;
      }
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.vary('Origin');
      response.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Platform-Bootstrap-Token, X-Clinic-Id, Idempotency-Key, X-Portal-Csrf',
      );
      response.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      );
    }
    if (request.method === 'OPTIONS') {
      response.sendStatus(204);
      return;
    }
    next();
  });
  if (dependencies.whatsAppWebhooks)
    app.use(whatsAppWebhookRouter(dependencies.whatsAppWebhooks));
  app.use(express.json({ limit: '256kb' }));
  if (dependencies.metrics)
    app.get('/metrics', async (request, response) => {
      const metrics = dependencies.metrics;
      if (!metrics) return;
      metrics.authorize(request.headers.authorization);
      const body = await metrics.render();
      response
        .set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
        .send(body);
    });
  if (dependencies.permanentDeletion)
    app.use(
      permanentDeletionRouter(
        dependencies.access,
        dependencies.rateLimiter,
        dependencies.permanentDeletion,
      ),
    );
  if (dependencies.recordDeletion)
    app.use(
      recordDeletionRouter(dependencies.access, dependencies.recordDeletion),
    );
  if (dependencies.payloadRetention)
    app.use(
      payloadRetentionRouter(
        dependencies.access,
        dependencies.payloadRetention,
      ),
    );
  if (dependencies.reminderRecovery)
    app.use(
      reminderRecoveryRouter(
        dependencies.access,
        dependencies.reminderRecovery,
      ),
    );
  if (dependencies.messageRecovery)
    app.use(
      messageRecoveryRouter(dependencies.access, dependencies.messageRecovery),
    );
  if (dependencies.operations)
    app.use(operationsRouter(dependencies.access, dependencies.operations));
  if (dependencies.reports)
    app.use(reportsRouter(dependencies.access, dependencies.reports));
  if (dependencies.payments)
    app.use(paymentRouter(dependencies.access, dependencies.payments));
  if (dependencies.analytics)
    app.use(analyticsRouter(dependencies.access, dependencies.analytics));
  if (dependencies.inbox)
    app.use(
      inboxRouter(
        dependencies.access,
        dependencies.inbox.service,
        dependencies.inbox.live,
        dependencies.rateLimiter,
      ),
    );
  app.use(portalRouter(dependencies.portal, dependencies.rateLimiter));
  if (dependencies.outbound)
    app.use(outboundRouter(dependencies.access, dependencies.outbound));
  if (dependencies.templateCatalogue)
    app.use(
      templateRouter(
        dependencies.access,
        dependencies.templateCatalogue,
        dependencies.templateCompatibility,
      ),
    );
  if (dependencies.templateSetup)
    app.use(
      templateSetupRouter(
        dependencies.access,
        dependencies.templateSetup,
        dependencies.templateCompatibility,
      ),
    );
  if (dependencies.conversationControls)
    app.use(
      conversationControlRouter(
        dependencies.access,
        dependencies.conversationControls,
      ),
    );
  if (dependencies.webhookProcessor)
    app.use(
      webhookProcessingRouter(
        dependencies.access,
        dependencies.webhookProcessor,
      ),
    );
  if (dependencies.whatsAppOperations)
    app.use(
      whatsAppReconciliationRouter(
        dependencies.access,
        dependencies.whatsAppOperations,
      ),
    );
  if (dependencies.whatsAppSignup)
    app.use(
      embeddedSignupRouter(dependencies.access, dependencies.whatsAppSignup),
    );
  if (dependencies.whatsAppConnection)
    app.use(
      whatsAppConnectionRouter(
        dependencies.access,
        dependencies.whatsAppConnection,
        dependencies.whatsAppOperations,
        dependencies.outbound,
      ),
    );
  if (dependencies.tokenQueue)
    app.use(tokenQueueRouter(dependencies.access, dependencies.tokenQueue));
  if (dependencies.appointments)
    app.use(appointmentsRouter(dependencies.access, dependencies.appointments));
  if (dependencies.appointmentNotifications)
    app.use(
      notificationRouter(
        dependencies.access,
        dependencies.appointmentNotifications,
        dependencies.rateLimiter,
      ),
    );
  if (dependencies.patients)
    app.use(patientsRouter(dependencies.access, dependencies.patients));
  if (dependencies.scheduling)
    app.use(
      schedulingRouter(
        dependencies.access,
        dependencies.scheduling.schedules,
        dependencies.scheduling.availability,
      ),
    );
  if (dependencies.catalog)
    app.use(catalogRouter(dependencies.access, dependencies.catalog));
  if (dependencies.clinicSettings)
    app.use(
      clinicSettingsRouter(dependencies.access, dependencies.clinicSettings),
    );
  if (dependencies.businessProfile)
    app.use(
      businessProfileRouter(dependencies.access, dependencies.businessProfile),
    );
  if (dependencies.businessInquiries)
    app.use(
      businessInquiryRouter(
        dependencies.access,
        dependencies.businessInquiries,
      ),
    );
  if (dependencies.team)
    app.use(teamRouter(dependencies.access, dependencies.team));
  if (dependencies.billing) app.use(billingRouter(dependencies.billing));
  const platform = () => {
    if (!dependencies.platformClinics)
      throw new BackendError(
        503,
        'DEPENDENCY_NOT_READY',
        'Clinic administration is not configured.',
      );
    return dependencies.platformClinics;
  };
  app.get('/api/v1/platform/clinics', async (request, response) => {
    const actor = await dependencies.access.authenticate(
      request.headers.authorization,
    );
    response.json(await platform().list(actor));
  });
  app.post('/api/v1/platform/clinics', async (request, response) => {
    const actor = await dependencies.access.authenticate(
      request.headers.authorization,
    );
    response.status(201).json(await platform().provision(actor, request.body));
  });
  app.patch(
    '/api/v1/platform/clinics/:clinicId/status',
    async (request, response) => {
      const actor = await dependencies.access.authenticate(
        request.headers.authorization,
      );
      response.json(
        await platform().updateStatus(
          actor,
          request.params.clinicId,
          request.body,
        ),
      );
    },
  );
  app.post(
    '/api/v1/platform/clinics/:clinicId/owner-invitation/resend',
    async (request, response) => {
      const actor = await dependencies.access.authenticate(
        request.headers.authorization,
      );
      response
        .status(201)
        .json(await platform().resend(actor, request.params.clinicId));
    },
  );
  app.patch(
    '/api/v1/platform/clinics/:clinicId/owner-invitation',
    async (request, response) => {
      const actor = await dependencies.access.authenticate(
        request.headers.authorization,
      );
      response.json(
        await platform().correctEmail(
          actor,
          request.params.clinicId,
          request.body,
        ),
      );
    },
  );
  const credentials = () => {
    if (!dependencies.ownerCredentials)
      throw new BackendError(
        503,
        'MAIL_PROVIDER_NOT_CONFIGURED',
        'Account email is not configured.',
      );
    return dependencies.ownerCredentials;
  };
  app.post('/api/v1/auth/owner/activate/request', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'owner-activation-request',
      request.ip ?? 'unknown',
      3,
    );
    const input = ownerActivationRequestSchema.strict().safeParse(request.body);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    response
      .status(202)
      .json(await credentials().request('activation', input.data.email));
  });
  app.post('/api/v1/auth/owner/activate/confirm', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'owner-activation-confirm',
      request.ip ?? 'unknown',
    );
    const input = ownerActivationConfirmSchema.strict().safeParse(request.body);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    response.json(
      await credentials().confirm(
        'activation',
        input.data.token,
        input.data.password,
      ),
    );
  });
  app.post('/api/v1/auth/forgot-password', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'forgot-password',
      request.ip ?? 'unknown',
      3,
    );
    const input = forgotPasswordSchema.strict().safeParse(request.body);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    response
      .status(202)
      .json(await credentials().request('reset', input.data.email));
  });
  app.post('/api/v1/auth/reset-password', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'reset-password',
      request.ip ?? 'unknown',
    );
    const input = resetPasswordSchema.strict().safeParse(request.body);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    response.json(
      await credentials().confirm(
        'reset',
        input.data.token,
        input.data.password,
      ),
    );
  });
  app.post('/api/v1/platform/bootstrap', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'platform-bootstrap',
      request.ip ?? 'unknown',
      3,
    );
    if (dependencies.bootstrap === undefined)
      throw new BackendError(
        403,
        'PLATFORM_BOOTSTRAP_DENIED',
        'Platform bootstrap is not authorized.',
      );
    response
      .status(201)
      .json(
        await dependencies.bootstrap.bootstrap(
          request.get('x-platform-bootstrap-token'),
          request.body,
        ),
      );
  });
  const cookieOptions = {
    httpOnly: true,
    secure: dependencies.secureCookies,
    sameSite: 'strict' as const,
    path: '/api/v1/auth',
  };
  const cookie = (header: string | undefined) => {
    const values = (header ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.startsWith(`${REFRESH_COOKIE_NAME}=`));
    if (values.length !== 1) return undefined;
    try {
      return decodeURIComponent(
        (values[0] ?? '').slice(REFRESH_COOKIE_NAME.length + 1),
      );
    } catch {
      return undefined;
    }
  };
  const sessionResponse = (
    response: express.Response,
    result: SessionResult,
  ) => {
    response.cookie(REFRESH_COOKIE_NAME, result.refreshToken, {
      ...cookieOptions,
      expires: result.expiresAt,
    });
    response.json(result.public);
  };
  app.post('/api/v1/auth/login', async (request, response) => {
    await dependencies.rateLimiter.consume('login', request.ip ?? 'unknown');
    sessionResponse(response, await dependencies.sessions.login(request.body));
  });
  app.post('/api/v1/auth/refresh', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'refresh',
      request.ip ?? 'unknown',
      30,
    );
    sessionResponse(
      response,
      await dependencies.sessions.refresh(cookie(request.headers.cookie)),
    );
  });
  app.post('/api/v1/auth/logout', async (request, response) => {
    await dependencies.sessions.logout(cookie(request.headers.cookie));
    response.clearCookie(REFRESH_COOKIE_NAME, cookieOptions);
    response.sendStatus(204);
  });
  app.post('/api/v1/auth/change-password', async (request, response) => {
    await dependencies.rateLimiter.consume(
      'change-password',
      request.ip ?? 'unknown',
    );
    const actor = await dependencies.access.authenticate(
      request.headers.authorization,
    );
    const input = changePasswordSchema.strict().safeParse(request.body);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    response.json(
      await dependencies.sessions.changeRequiredPassword(
        actor.uid,
        actor.sessionId,
        input.data.password,
      ),
    );
  });
  const health = () =>
    healthResponseSchema.parse({
      service: 'api',
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  app.get('/health/live', (_request, response) => {
    response.json(health());
  });
  app.get('/health/ready', async (_request, response) => {
    try {
      await dependencies.readiness();
    } catch {
      throw new BackendError(
        503,
        'DEPENDENCY_NOT_READY',
        'A required service dependency is unavailable.',
      );
    }
    response.json(health());
  });
  app.get('/api/v1/auth/me', async (request, response) => {
    const actor = await dependencies.access.authenticate(
      request.headers.authorization,
    );
    if (actor.user.mustChangePassword)
      throw new BackendError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'Change your password before continuing.',
      );
    response.json(actor.user);
  });
  const errors: ErrorRequestHandler = (
    error: unknown,
    _request,
    response,
    _next,
  ) => {
    let knownError = error instanceof BackendError ? error : null;
    if (typeof error === 'object' && error !== null && 'type' in error) {
      if (error.type === 'entity.parse.failed')
        knownError = new BackendError(
          400,
          'INVALID_INPUT',
          'The request body is invalid.',
        );
      if (error.type === 'entity.too.large')
        knownError = new BackendError(
          413,
          'PAYLOAD_TOO_LARGE',
          'The request body is too large.',
        );
    }
    const status = knownError?.status ?? 500;
    response.status(status).json({
      ...knownError?.details,
      statusCode: status,
      code: knownError?.code ?? 'INTERNAL_SERVER_ERROR',
      message: knownError?.message ?? 'The request could not be completed.',
      requestId: response.getHeader('X-Request-Id'),
    });
  };
  app.use(errors);
  return app;
}
