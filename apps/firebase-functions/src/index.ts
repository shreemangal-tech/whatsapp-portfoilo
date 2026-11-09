import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FirebaseInboxService } from './inbox/inbox.service.js';
import { FirebaseAnalyticsService } from './analytics/analytics.service.js';
import { FirebaseInboxLiveService } from './inbox/inbox-live.service.js';
import { getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { firebaseBackendConfig, firebaseMailConfiguration } from './config.js';
import { FirebaseAccessService } from './identity/access.service.js';
import { FirebaseBusinessProfileService } from './business/business-profile.service.js';
import { FirebaseBusinessInquiryService } from './business/business-inquiry.service.js';
import { createFirebaseApplication } from './app.js';
import { AuthSessionService } from './identity/auth-session.service.js';
import { FirebaseAuthTokenProvider } from './identity/auth-token-provider.js';
import { AuthRateLimiter } from './identity/auth-rate-limiter.js';
import { PlatformBootstrapService } from './identity/platform-bootstrap.service.js';
import { SecretBox } from '@clinic/security';
import { OwnerCredentialsService } from './identity/owner-credentials.service.js';
import {
  CredentialMailService,
  ResendCredentialMailProvider,
} from './identity/credential-mail.service.js';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { ClinicOnboardingService } from './platform/clinic-onboarding.service.js';
import { PlatformClinicsService } from './platform/platform-clinics.service.js';
import { FirebaseTenancyService } from './identity/tenancy.service.js';
import { FirebaseEntitlementService } from './billing/entitlement.service.js';
import { FirebasePlanService } from './billing/plan.service.js';
import { FirebaseRecordDeletion } from './record-deletion/record-deletion.service.js';
import { FirebaseMetrics } from './observability/metrics.service.js';
import { FirebaseTemplateCompatibility } from './whatsapp/template-compatibility.service.js';
import { FirebasePermanentDeletion } from './record-deletion/purge-service.js';
import { FirebasePurgeWorker } from './record-deletion/purge-worker.js';
import { FirebaseSubscriptionService } from './billing/subscription.service.js';
import { FirebasePaymentService } from './billing/payment.service.js';
import { FirebaseReportsService } from './reports/reports.service.js';
import { FirebaseOperationsService } from './operations/operations.service.js';
import { FirebaseMessageRecovery } from './operations/message-recovery.service.js';
import { FirebaseReminderRecovery } from './operations/reminder-recovery.service.js';
import {
  FirebasePayloadRetention,
  payloadRetentionDays,
} from './operations/payload-retention.service.js';
import { EntitlementReconciliationService } from './billing/entitlement-reconciliation.service.js';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FirebaseUidIdentityProvider } from './identity/firebase-identity-provider.js';
import { StaffIdentityService } from './identity/staff-identity.service.js';
import { FirebaseTeamService } from './team/team.service.js';
import { FirebaseCatalogService } from './catalog/catalog.service.js';
import { FirebasePatientsService } from './patients/patients.service.js';
import { FirebaseAppointmentsService } from './appointments/appointments.service.js';
import { FirebaseTokenQueueService } from './token-queue/token-queue.service.js';
import { FirebaseWhatsAppConnectionService } from './whatsapp/connection.service.js';
import { firebaseWhatsAppVault } from './whatsapp/credential-vault.js';
import { firebaseWhatsAppProvider } from './whatsapp/provider.js';
import { FirebaseWhatsAppOperationsService } from './whatsapp/operations.service.js';
import { FirebaseEmbeddedSignupService } from './whatsapp/signup.service.js';
import { FirebaseWhatsAppWebhookService } from './whatsapp/webhook.service.js';
import { firebaseWebhookConfig } from './whatsapp/webhook-records.js';
import { FirebaseMessageProjectionService } from './whatsapp/message-projection.service.js';
import { FirebaseWebhookProcessor } from './whatsapp/webhook-processor.service.js';
import { FirebaseConversationControlService } from './whatsapp/conversation-control.service.js';
import { FirebaseOutboundService } from './whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from './whatsapp/outbound-worker.service.js';
import { FirebaseTemplateCatalogueService } from './whatsapp/template-catalogue.service.js';
import { FirebaseTemplateSyncWorker } from './whatsapp/template-sync-worker.service.js';
import { FirebaseTemplateSetupService } from './whatsapp/template-setup.service.js';
import { FirebaseTemplateSetupWorker } from './whatsapp/template-setup-worker.service.js';
import { FirebaseManualTemplateService } from './whatsapp/manual-template.service.js';
import { FirebaseBotReplyService } from './whatsapp/bot-reply.service.js';
import { firebaseWorkflowGrants } from './whatsapp/workflow-config.js';
import { FirebaseWorkflowWorker } from './whatsapp/workflow-worker.service.js';
import { FirebaseReadReceiptWorker } from './whatsapp/read-receipt-worker.service.js';
import { FirebaseWorkflowExecutor } from './whatsapp/workflow-executor.js';
import { FirebasePatientAppointmentPlans } from './appointments/patient-appointment-plans.js';
import { FirebaseBookingWorkflow } from './whatsapp/booking-workflow.js';
import { FirebaseAppointmentWorkflow } from './whatsapp/appointment-workflow.js';
import { FirebaseInformationWorkflow } from './whatsapp/information-workflow.js';
import { FirebaseConversationWorkflow } from './whatsapp/conversation-workflow.js';
import { WorkflowPrompts } from './whatsapp/workflow-prompts.js';
import { FirebaseDeliveryRoutingRecovery } from './whatsapp/delivery-routing-recovery.service.js';
import {
  firebaseEmbeddedSignupConfig,
  signupConfigHash,
} from './whatsapp/signup-records.js';
import { z } from 'zod';
import { FirebasePortalGrantService } from './patient-portal/portal-grants.service.js';
import { FirebasePortalSessionService } from './patient-portal/portal-sessions.service.js';
import { FirebasePortalReadService } from './patient-portal/portal-read.service.js';
import { FirebasePortalSecurityService } from './patient-portal/portal-security.service.js';
import { portalOrigin } from './patient-portal/portal-records.js';
import { firebasePortalVerificationConfig } from './patient-portal/verification-records.js';
import { FirebasePortalVerificationService } from './patient-portal/portal-verification.service.js';
import { FirebaseAppointmentNotifications } from './patient-portal/appointment-notifications.service.js';
import { FirebaseReminderDispatch } from './clinic/reminder-dispatch.service.js';
import { FirebasePortalActionService } from './patient-portal/portal-actions.service.js';
import { FirebaseScheduleService } from './scheduling/schedule.service.js';
import { FirebaseAvailabilityService } from './scheduling/availability.service.js';
import { FirebaseClinicSettingsService } from './clinic/clinic-settings.service.js';
import {
  FirebaseReminderPolicyService,
  ReminderPolicyReconciliationService,
} from './clinic/reminder-policy.service.js';

// Config validation happens before any Firebase connection or credential lookup.
const config = firebaseBackendConfig(process.env);
const mailConfig = firebaseMailConfiguration(process.env, config.mode);
const whatsAppVault = firebaseWhatsAppVault(process.env);
const signupConfig = firebaseEmbeddedSignupConfig(process.env);
const webhookConfig = firebaseWebhookConfig(process.env);
const metaAppId = webhookConfig?.appId ?? signupConfig?.appId ?? null;
const whatsAppProvider = [
  process.env.META_APP_SECRET,
  process.env.WHATSAPP_GRAPH_API_VERSION,
  process.env.WHATSAPP_REQUEST_TIMEOUT_MS,
].some((value) => value !== undefined)
  ? firebaseWhatsAppProvider(config.mode, process.env)
  : null;
const workflowGrants = firebaseWorkflowGrants(
  process.env,
  whatsAppProvider !== null,
);
const firebase =
  getApps().find((app) => app.name === 'clinic-native') ??
  initializeApp({ projectId: config.projectId }, 'clinic-native');
const db = getFirestore(firebase);
const box = mailConfig ? new SecretBox(mailConfig.encryptionKey) : null;
const mail =
  box && mailConfig
    ? new CredentialMailService(
        db,
        box,
        new ResendCredentialMailProvider(
          mailConfig.apiKey,
          mailConfig.from,
          mailConfig.adminUrl,
        ),
      )
    : null;
const access = new FirebaseAccessService(getAuth(firebase), db);
const inbox = new FirebaseInboxService(db, access);
const entitlements = new FirebaseEntitlementService(db);
const reminderPolicyReconciliation = new ReminderPolicyReconciliationService(
  db,
  new FirebaseReminderPolicyService(db, entitlements),
);
const staffIdentities = new StaffIdentityService(
  db,
  new FirebaseUidIdentityProvider(getAuth(firebase)),
);
const reconciliation = new EntitlementReconciliationService(db, entitlements);
const ownerCredentials = new OwnerCredentialsService(db, box);
const onboarding = new ClinicOnboardingService(
  db,
  getAuth(firebase),
  ownerCredentials,
);
const appointments = new FirebaseAppointmentsService(
  db,
  access,
  new FirebaseReminderPolicyService(db, entitlements),
);
const tokenQueue = new FirebaseTokenQueueService(db, access, appointments);
const whatsAppConnection = new FirebaseWhatsAppConnectionService(
  db,
  access,
  whatsAppVault,
  whatsAppProvider,
  undefined,
  metaAppId,
);
const whatsAppOperations = new FirebaseWhatsAppOperationsService(
  db,
  access,
  whatsAppConnection,
  whatsAppVault,
  whatsAppProvider,
  undefined,
  signupConfig ? signupConfigHash(signupConfig) : null,
  undefined,
  metaAppId,
);
const whatsAppSignup = new FirebaseEmbeddedSignupService(
  db,
  access,
  whatsAppConnection,
  whatsAppOperations,
  whatsAppVault,
  whatsAppProvider,
  signupConfig,
);
const whatsAppWebhooks = new FirebaseWhatsAppWebhookService(
  db,
  whatsAppConnection,
  whatsAppVault,
  webhookConfig,
);
const webhookProcessor = new FirebaseWebhookProcessor(
  db,
  access,
  new FirebaseMessageProjectionService(
    db,
    whatsAppConnection,
    entitlements,
    webhookConfig?.appId ?? null,
  ),
);
const deliveryRoutingRecovery = new FirebaseDeliveryRoutingRecovery(db);
const readReceiptWorker = new FirebaseReadReceiptWorker(
  db,
  whatsAppConnection,
  whatsAppProvider,
  metaAppId,
);
const templateCatalogue = new FirebaseTemplateCatalogueService(
  db,
  access,
  whatsAppConnection,
  metaAppId,
  whatsAppProvider !== null,
);
const templateSyncWorker = new FirebaseTemplateSyncWorker(
  templateCatalogue,
  whatsAppProvider,
);
const botReplies = new FirebaseBotReplyService(
  db,
  whatsAppConnection,
  metaAppId,
  whatsAppProvider !== null,
);
let workflowExecutor: FirebaseWorkflowExecutor | null = null;
if (workflowGrants) {
  const plans = new FirebasePatientAppointmentPlans(
    botReplies,
    appointments,
    tokenQueue,
    entitlements,
  );
  const prompts = new WorkflowPrompts(workflowGrants);
  const coordinator = new FirebaseConversationWorkflow(
    new FirebaseBookingWorkflow(
      db,
      access,
      plans,
      entitlements,
      workflowGrants,
    ),
    new FirebaseAppointmentWorkflow(db, access, plans, prompts),
    prompts,
    new FirebaseInformationWorkflow(db, entitlements, prompts),
  );
  workflowExecutor = new FirebaseWorkflowExecutor(db, botReplies, coordinator);
}
const workflowWorker = new FirebaseWorkflowWorker(db, workflowExecutor);
const portalBaseUrl = process.env.FIREBASE_PATIENT_PORTAL_BASE_URL;
if (
  portalBaseUrl &&
  !config.allowedOrigins.includes(portalOrigin(portalBaseUrl, config.mode))
)
  throw new Error('PORTAL_ORIGIN_NOT_ALLOWED');
const portalSessions = portalBaseUrl
  ? new FirebasePortalSessionService(
      new FirebasePortalGrantService(
        db,
        access,
        { baseUrl: portalBaseUrl, mode: config.mode },
        botReplies,
      ),
    )
  : null;
const portalSecurity = portalSessions
  ? new FirebasePortalSecurityService(portalSessions)
  : null;
const portalVerificationConfig = firebasePortalVerificationConfig(process.env);
if (portalVerificationConfig && (!portalSecurity || !whatsAppVault))
  throw new Error('PORTAL_VERIFICATION_CONFIGURATION_INCOMPLETE');
const portalVerification =
  portalVerificationConfig && portalSecurity && whatsAppVault
    ? new FirebasePortalVerificationService(
        portalSecurity,
        templateCatalogue,
        whatsAppVault,
        portalVerificationConfig,
      )
    : undefined;
const appointmentNotifications = new FirebaseAppointmentNotifications(
  db,
  access,
  portalSessions?.grants ?? null,
  templateCatalogue,
  whatsAppVault,
);
const reminderDispatch = new FirebaseReminderDispatch(
  db,
  appointmentNotifications,
);
const outbound = new FirebaseOutboundService(
  db,
  access,
  whatsAppConnection,
  metaAppId,
  whatsAppProvider !== null,
  () => new Date(),
  new FirebaseManualTemplateService(templateCatalogue),
  botReplies,
  portalVerification,
  appointmentNotifications,
);
const outboundWorker = new FirebaseOutboundWorker(outbound, whatsAppProvider);
const templateSetup = new FirebaseTemplateSetupService(templateCatalogue);
const templateSetupWorker = new FirebaseTemplateSetupWorker(
  templateSetup,
  whatsAppProvider,
);
const nativeCatalog = new FirebaseCatalogService(db, access, entitlements);
const nativeTeam = new FirebaseTeamService(
  db,
  access,
  entitlements,
  staffIdentities,
);
const platformPlans = new FirebasePlanService(db, access);
const recordPurge = new FirebasePurgeWorker(db);
const application = createFirebaseApplication({
  templateCompatibility: new FirebaseTemplateCompatibility(
    templateCatalogue,
    templateSetup,
    templateSyncWorker,
    templateSetupWorker,
  ),
  metrics: new FirebaseMetrics(
    db,
    process.env.METRICS_BEARER_TOKEN,
    config.mode === 'emulator',
  ),
  permanentDeletion: new FirebasePermanentDeletion(db, access, recordPurge),
  recordDeletion: new FirebaseRecordDeletion(
    db,
    access,
    nativeCatalog,
    nativeTeam,
    platformPlans,
  ),
  analytics: new FirebaseAnalyticsService(db, access, templateCatalogue),
  appointmentNotifications,
  portal: portalSessions
    ? {
        read: new FirebasePortalReadService(
          portalSessions,
          portalVerification !== undefined,
          portalVerification !== undefined,
        ),
        security:
          portalSecurity ?? new FirebasePortalSecurityService(portalSessions),
        verification: portalVerification,
        cancellation: portalVerification
          ? new FirebasePortalActionService(portalVerification, appointments)
          : undefined,
        rescheduling: portalVerification
          ? new FirebasePortalActionService(
              portalVerification,
              appointments,
              'RESCHEDULE',
              tokenQueue,
            )
          : undefined,
      }
    : undefined,
  templateSetup,
  templateCatalogue,
  outbound,
  conversationControls: new FirebaseConversationControlService(db, access),
  inbox: { service: inbox, live: new FirebaseInboxLiveService(inbox) },
  webhookProcessor,
  whatsAppWebhooks,
  whatsAppSignup,
  whatsAppConnection,
  whatsAppOperations,
  tokenQueue,
  appointments,
  patients: new FirebasePatientsService(db, access),
  scheduling: {
    schedules: new FirebaseScheduleService(db, access),
    availability: new FirebaseAvailabilityService(db, access),
  },
  catalog: nativeCatalog,
  clinicSettings: new FirebaseClinicSettingsService(db, access),
  businessProfile: new FirebaseBusinessProfileService(db, access),
  businessInquiries: new FirebaseBusinessInquiryService(db, access, inbox),
  team: nativeTeam,
  billing: {
    access,
    tenancy: new FirebaseTenancyService(db, access, entitlements),
    plans: platformPlans,
    subscriptions: new FirebaseSubscriptionService(db, access),
  },
  payments: new FirebasePaymentService(db, access),
  reports: new FirebaseReportsService(db, access, entitlements),
  operations: new FirebaseOperationsService(db, access, webhookProcessor),
  messageRecovery: new FirebaseMessageRecovery(outbound),
  reminderRecovery: new FirebaseReminderRecovery(
    new FirebaseMessageRecovery(outbound),
  ),
  payloadRetention: new FirebasePayloadRetention(
    db,
    access,
    payloadRetentionDays(process.env.RAW_PROVIDER_PAYLOAD_RETENTION_DAYS),
  ),
  platformClinics: new PlatformClinicsService(db, access, onboarding),
  ownerCredentials,
  access,
  bootstrap: new PlatformBootstrapService(
    db,
    getAuth(firebase),
    process.env.FIREBASE_PLATFORM_BOOTSTRAP_TOKEN,
  ),
  sessions: new AuthSessionService(
    db,
    new FirebaseAuthTokenProvider(
      getAuth(firebase),
      config.webApiKey,
      process.env.FIREBASE_AUTH_EMULATOR_HOST,
    ),
  ),
  rateLimiter: new AuthRateLimiter(db),
  allowedOrigins: config.allowedOrigins,
  secureCookies: config.mode !== 'emulator',
  readiness: async () => {
    await db.doc('_health/readiness').get();
  },
});
export const api = onRequest(
  {
    region: config.region,
    minInstances: 0,
    maxInstances: 10,
    concurrency: 20,
    timeoutSeconds: 120,
    memory: '512MiB',
  },
  application,
);
export const recordPurgeCreated = onDocumentCreated(
  {
    region: config.region,
    document: 'recordPurgeJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    await recordPurge.run(event.params.id);
  },
);
export const recordPurgeRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await recordPurge.drain();
  },
);
export const credentialMailCreated = onDocumentCreated(
  {
    region: config.region,
    document: 'credentialMail/{digest}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    await mail?.deliver(event.params.digest);
  },
);
export const credentialMailRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await mail?.drain();
  },
);
export const clinicOnboardingCreated = onDocumentCreated(
  {
    region: config.region,
    document: 'clinicOnboarding/{clinicId}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (mail !== null) await onboarding.run(event.params.clinicId);
  },
);
export const clinicOnboardingRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    if (mail !== null) await onboarding.drain();
  },
);
export const entitlementChanged = onDocumentWritten(
  {
    region: config.region,
    document: 'entitlementReconciliations/{clinicId}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.status === 'PENDING')
      await reconciliation.run(event.params.clinicId);
  },
);
export const entitlementRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await reconciliation.drain();
  },
);
export const staffIdentityChanged = onDocumentWritten(
  {
    region: config.region,
    document: 'staffIdentityJobs/{uid}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.status === 'PENDING')
      await staffIdentities.run(event.params.uid);
  },
);
export const staffIdentityRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await staffIdentities.drain();
  },
);

export const reminderPolicyChanged = onDocumentWritten(
  {
    region: config.region,
    document: 'reminderPolicyJobs/{clinicId}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.status === 'PENDING')
      await reminderPolicyReconciliation.run(event.params.clinicId);
  },
);
export const reminderPolicyRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await reminderPolicyReconciliation.drain();
  },
);
export const whatsAppOperationCreated = onDocumentCreated(
  {
    region: config.region,
    document: 'whatsappOperations/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    await whatsAppOperations.run(event.params.id);
  },
);
export const whatsAppOperationRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await whatsAppOperations.drain();
  },
);
export const whatsAppSignupChanged = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappSignupSessions/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.workPending === true)
      await whatsAppSignup.run(event.params.id);
  },
);
export const whatsAppSignupOperationSettled = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappOperations/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data(),
      before = event.data?.before.data();
    const id = z.uuid().safeParse(after?.signupId);
    if (
      id.success &&
      ['SUCCEEDED', 'FAILED'].includes(String(after?.status)) &&
      before?.status !== after?.status
    )
      await whatsAppSignup.run(id.data);
  },
);
export const whatsAppSignupRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await whatsAppSignup.drain();
  },
);
export const whatsAppCallbackChanged = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappCallbackJobs/META',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.workPending === true)
      await whatsAppWebhooks.projectCallback();
  },
);
export const whatsAppCallbackRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 120,
    maxInstances: 1,
  },
  async () => {
    await whatsAppWebhooks.projectCallback();
  },
);
export const whatsAppWebhookReceived = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappWebhookEvents/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data();
    if (after?.workPending === true && after.processingStatus === 'RECEIVED')
      await webhookProcessor.run(event.params.id);
  },
);
export const whatsAppWebhookRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await webhookProcessor.drain();
  },
);
export const whatsAppProcessingLaneReleased = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappProcessingLanes/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.ownerEventId === null)
      await webhookProcessor.drainLane(event.params.id);
  },
);

export const whatsAppReadReceiptReady = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappReadReceiptJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.workPending === true)
      await readReceiptWorker.run(event.params.id);
  },
);
export const whatsAppReadReceiptRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await readReceiptWorker.drain();
  },
);

export const whatsAppAutomationReady = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappAutomationJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.workPending === true)
      await workflowWorker.run(event.params.id);
  },
);
export const whatsAppAutomationRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await workflowWorker.drain();
  },
);

export const whatsAppOutboundReady = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappOutboundJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data();
    if (
      after?.workPending === true &&
      (after.status === 'PENDING' || after.status === 'CONFIRMED')
    )
      await outboundWorker.run(event.params.id);
  },
);
export const whatsAppOutboundRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await outboundWorker.drain();
  },
);

export const whatsAppDeliveryOwnershipReady = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappDeliveryRoutes/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const before = event.data?.before.data(),
      after = event.data?.after.data();
    if (
      after?.recoveryPending === true &&
      after.recoveryRevision !== before?.recoveryRevision
    )
      await deliveryRoutingRecovery.run(event.params.id);
  },
);
export const whatsAppDeliveryOwnershipRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await deliveryRoutingRecovery.drain();
  },
);

export const whatsAppTemplateSyncReady = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappTemplateSyncJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data();
    if (after?.workPending === true && after.status === 'PENDING')
      await templateSyncWorker.run(event.params.id);
  },
);
export const whatsAppTemplateSyncRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await templateSyncWorker.drain();
  },
);

export const whatsAppTemplateSetupReady = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappTemplateSetupJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data();
    if (
      after?.workPending === true &&
      ['CHECKING', 'CONFIRMED'].includes(String(after.status))
    )
      await templateSetupWorker.run(event.params.id);
  },
);
export const whatsAppTemplateSetupCatalogueSettled = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappTemplateSyncJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data(),
      before = event.data?.before.data();
    if (
      after?.status !== before?.status &&
      ['SUCCEEDED', 'FAILED', 'SUPERSEDED'].includes(String(after?.status))
    )
      await templateSetupWorker.wakeSync(event.params.id);
  },
);
export const whatsAppTemplateSetupRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await templateSetupWorker.drain();
  },
);

export const appointmentNotificationReady = onDocumentWritten(
  {
    region: config.region,
    document: 'appointmentNotificationJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    if (event.data?.after.data()?.workPending === true)
      await appointmentNotifications.run(event.params.id);
  },
);
export const appointmentNotificationRecovery = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await appointmentNotifications.drain();
  },
);

export const appointmentReminderDispatch = onSchedule(
  {
    region: config.region,
    schedule: 'every 1 minutes',
    timeoutSeconds: 540,
    maxInstances: 1,
  },
  async () => {
    await reminderDispatch.drain();
  },
);

export const appointmentNotificationDeliverySettled = onDocumentWritten(
  {
    region: config.region,
    document: 'whatsappOutboundJobs/{id}',
    retry: true,
    timeoutSeconds: 120,
  },
  async (event) => {
    const after = event.data?.after.data();
    if (
      ['SUCCEEDED', 'FAILED', 'UNCERTAIN'].includes(String(after?.status)) &&
      z
        .object({ type: z.literal('APPOINTMENT_NOTIFICATION') })
        .safeParse(after?.origin).success
    )
      await appointmentNotifications.settle(event.params.id);
  },
);
