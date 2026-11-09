import { writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { z } from 'zod';
import {
  operationalFailureQuerySchema,
  operationalFailuresSchema,
  operationalReplayResultSchema,
  payloadRetentionResultSchema,
  deletionResourceSchema,
  deletionRecordSchema,
  deletionPreviewSchema,
  deletionResultSchema,
  permanentDeletionSchema,
  deletionJobProgressSchema,
  auditLogQuerySchema,
  auditLogListSchema,
  auditLogExportSchema,
  offlinePaymentSchema,
  offlinePaymentListSchema,
  createOfflinePaymentSchema,
  listOfflinePaymentsQuerySchema,
  dashboardAnalyticsSchema,
  appointmentAnalyticsSchema,
  ownerDashboardOverviewSchema,
  dashboardAnalyticsQuerySchema,
  appointmentAnalyticsQuerySchema,
  patientPortalAppointmentSchema,
  portalVerificationChallengeSchema,
  portalVerifyCodeSchema,
  portalStepUpSchema,
  portalActionIntentSchema,
  portalCommitSchema,
  portalMutationResultSchema,
  appointmentNotificationStatusSchema,
  appointmentNotificationDispatchSchema,
  portalReschedulePrepareSchema,
  portalRescheduleOptionsSchema,
  portalExchangeSchema,
  portalCsrfSchema,
  whatsappTemplateSyncSchema,
  whatsappTemplateSetupSchema,
  whatsappTemplateSetupReviewSchema,
  reconcileTemplateSetupSchema,
  providerTemplateEvidenceSchema,
  providerMessageOptionSchema,
  providerMessageRefreshSchema,
  clinicMessageCapabilitiesSchema,
  conversationActionResultSchema,
  conversationListQuerySchema,
  conversationSummarySchema,
  conversationDetailSchema,
  conversationMessageSchema,
  conversationAssigneeSchema,
  assignConversationSchema,
  manualConversationMessageSchema,
  queuedManualMessageSchema,
  outboundMessageStatusSchema,
  conversationTemplateOptionSchema,
  sendConversationTemplateSchema,
  webhookProcessingStatusSchema,
  reconcileWhatsappOperationSchema,
  whatsappOperationReviewSchema,
  embeddedSignupSessionSchema,
  completeEmbeddedSignupSchema,
  whatsappSignupStatusSchema,
  saveWhatsappConnectionSchema,
  updateWhatsappAccessTokenSchema,
  whatsappConnectionSchema,
  testWhatsappConnectionSchema,
  whatsappConnectionTestResultSchema,
  whatsappOperationSchema,
  tokenQueueSessionListQuerySchema,
  doctorQueueListQuerySchema,
  tokenQueueAvailabilityQuerySchema,
  tokenQueueAvailabilitySchema,
  tokenQueueSessionSchema,
  tokenQueueEntrySchema,
  tokenQueueBookingResultSchema,
  createTokenQueueBookingSchema,
  tokenQueueSnapshotSchema,
  advanceTokenQueueSchema,
  tokenQueueActionResultSchema,
  appointmentSchema,
  appointmentListQuerySchema,
  doctorAppointmentListQuerySchema,
  doctorAppointmentTransitionSchema,
  createAppointmentSchema,
  rescheduleAppointmentSchema,
  cancelAppointmentSchema,
  createPatientSchema,
  patientSummarySchema,
  patientDetailSchema,
  patientListQuerySchema,
  doctorScheduleSchema,
  scheduleExceptionSchema,
  createScheduleExceptionSchema,
  replaceDoctorScheduleRequestSchema,
  replaceDoctorOwnScheduleSchema,
  availabilityQuerySchema,
  availabilityResponseSchema,
  earliestAvailabilityQuerySchema,
  earliestAvailabilityResponseSchema,
  doctorSchema,
  createDoctorSchema,
  updateDoctorSchema,
  updateDoctorBookingModeSchema,
  replaceDoctorServicesSchema,
  serviceSchema,
  createServiceSchema,
  updateServiceSchema,
  replaceServiceDoctorsSchema,
  specializationsSchema,
  clinicProfileSchema,
  updateClinicProfileSchema,
  updateClinicOpeningHoursSchema,
  authResponseSchema,
  authenticatedUserSchema,
  loginInputSchema,
  changePasswordSchema,
  changePasswordResponseSchema,
  healthResponseSchema,
  bootstrapPlatformOwnerSchema,
  ownerActivationRequestSchema,
  ownerActivationRequestResponseSchema,
  ownerActivationConfirmSchema,
  ownerActivationConfirmResponseSchema,
  forgotPasswordSchema,
  forgotPasswordResponseSchema,
  resetPasswordSchema,
  resetPasswordResponseSchema,
  provisionClinicSchema,
  provisionedClinicSchema,
  platformClinicSchema,
  ownerInvitationSchema,
  updateOwnerInvitationEmailSchema,
  updatePlatformClinicStatusSchema,
  clinicMembershipSchema,
  clinicContextSchema,
  platformPlanSchema,
  createPlanSchema,
  updatePlanSchema,
  clinicSubscriptionSchema,
  createClinicSubscriptionSchema,
  updateClinicSubscriptionSchema,
  createTeamMemberSchema,
  teamMemberSchema,
  updateTeamMemberSchema,
  replaceStaffPermissionsSchema,
  staffPermissionSetSchema,
  resetStaffPasswordSchema,
  resetStaffPasswordResponseSchema,
} from '@clinic/contracts';

const schemas = Object.fromEntries(
  Object.entries({
    OperationalFailures: operationalFailuresSchema,
    OperationalReplayResult: operationalReplayResultSchema,
    PayloadRetentionResult: payloadRetentionResultSchema,
    DeletionRecords: z.array(deletionRecordSchema),
    DeletionPreview: deletionPreviewSchema,
    DeletionResult: deletionResultSchema,
    PermanentDeletion: permanentDeletionSchema.strict(),
    DeletionJobProgress: deletionJobProgressSchema,
    EmptyOperationalAction: z.strictObject({}),
    AuditLogList: auditLogListSchema,
    AuditLogExport: auditLogExportSchema,
    OfflinePayment: offlinePaymentSchema,
    OfflinePaymentList: offlinePaymentListSchema,
    CreateOfflinePayment: createOfflinePaymentSchema,
    DashboardAnalytics: dashboardAnalyticsSchema,
    AppointmentAnalytics: appointmentAnalyticsSchema,
    OwnerDashboardOverview: ownerDashboardOverviewSchema,
    PortalAppointment: patientPortalAppointmentSchema,
    PortalVerificationChallenge: portalVerificationChallengeSchema,
    PortalVerifyCode: portalVerifyCodeSchema,
    PortalStepUp: portalStepUpSchema,
    PortalActionIntent: portalActionIntentSchema,
    PortalCommit: portalCommitSchema,
    PortalMutationResult: portalMutationResultSchema,
    AppointmentNotificationStatus:
      appointmentNotificationStatusSchema.nullable(),
    AppointmentNotificationDispatch: appointmentNotificationDispatchSchema,
    PortalReschedulePrepare: portalReschedulePrepareSchema,
    PortalRescheduleOptions: portalRescheduleOptionsSchema,
    PortalExchange: portalExchangeSchema,
    PortalCsrf: portalCsrfSchema,
    PortalEmpty: z.strictObject({}),
    ConversationActionResult: conversationActionResultSchema,
    ManualConversationMessage: manualConversationMessageSchema,
    QueuedManualMessage: queuedManualMessageSchema,
    OutboundMessageStatus: outboundMessageStatusSchema,
    ConversationTemplateOptions: z.array(conversationTemplateOptionSchema),
    ConversationSummaries: z.array(conversationSummarySchema),
    ConversationDetail: conversationDetailSchema,
    ConversationMessages: z.array(conversationMessageSchema),
    ConversationAssignees: z.array(conversationAssigneeSchema),
    AssignConversation: assignConversationSchema,
    SendConversationTemplate: sendConversationTemplateSchema.strict(),
    WebhookProcessingStatus: webhookProcessingStatusSchema,
    ReconcileWhatsappOperation: reconcileWhatsappOperationSchema,
    WhatsappOperationReview: whatsappOperationReviewSchema,
    EmbeddedSignupSession: embeddedSignupSessionSchema,
    CompleteEmbeddedSignup: completeEmbeddedSignupSchema.strict(),
    WhatsappSignupStatus: whatsappSignupStatusSchema,
    WhatsappConnection: whatsappConnectionSchema,
    TestWhatsappConnection: testWhatsappConnectionSchema.strict(),
    WhatsappConnectionTestResult: whatsappConnectionTestResultSchema,
    WhatsappOperation: whatsappOperationSchema,
    WhatsappTemplateSync: whatsappTemplateSyncSchema,
    WhatsappTemplateSetup: whatsappTemplateSetupSchema,
    WhatsappTemplateSetupReview: whatsappTemplateSetupReviewSchema,
    ReconcileTemplateSetup: reconcileTemplateSetupSchema,
    ProviderTemplateEvidence: z.array(providerTemplateEvidenceSchema),
    ProviderMessageOptions: z.array(providerMessageOptionSchema),
    ProviderMessageOption: providerMessageOptionSchema,
    ProviderMessageRefresh: providerMessageRefreshSchema,
    ClinicMessageCapabilities: clinicMessageCapabilitiesSchema,
    SaveWhatsappConnection: saveWhatsappConnectionSchema.strict(),
    UpdateWhatsappAccessToken: updateWhatsappAccessTokenSchema.strict(),
    EmptyWhatsappConnectionAction: z.strictObject({}),
    TokenQueueSessions: z.array(tokenQueueSessionSchema),
    TokenQueueSession: tokenQueueSessionSchema,
    TokenQueueEntry: tokenQueueEntrySchema.nullable(),
    TokenQueueAvailability: tokenQueueAvailabilitySchema,
    TokenQueueBooking: tokenQueueBookingResultSchema,
    CreateTokenQueueBooking: createTokenQueueBookingSchema,
    TokenQueueSnapshot: tokenQueueSnapshotSchema,
    AdvanceTokenQueue: advanceTokenQueueSchema,
    TokenQueueAction: tokenQueueActionResultSchema,
    Appointment: appointmentSchema,
    DoctorAppointmentTransition: doctorAppointmentTransitionSchema,
    Appointments: z.array(appointmentSchema),
    CreateAppointment: createAppointmentSchema.strict(),
    RescheduleAppointment: rescheduleAppointmentSchema.strict(),
    CancelAppointment: cancelAppointmentSchema.strict(),
    CreatePatient: createPatientSchema.strict(),
    Patient: patientSummarySchema,
    Patients: z.array(patientSummarySchema),
    PatientDetail: patientDetailSchema,
    DoctorSchedule: doctorScheduleSchema,
    ScheduleException: scheduleExceptionSchema,
    CreateScheduleException: createScheduleExceptionSchema.strict(),
    ReplaceDoctorSchedule: replaceDoctorScheduleRequestSchema,
    ReplaceDoctorOwnSchedule: replaceDoctorOwnScheduleSchema,
    Availability: availabilityResponseSchema,
    EarliestAvailability: earliestAvailabilityResponseSchema,
    Doctor: doctorSchema,
    Doctors: z.array(doctorSchema),
    CreateDoctor: createDoctorSchema.strict(),
    UpdateDoctor: updateDoctorSchema.strict(),
    UpdateDoctorBookingMode: updateDoctorBookingModeSchema,
    ReplaceDoctorServices: replaceDoctorServicesSchema.strict(),
    Service: serviceSchema,
    Services: z.array(serviceSchema),
    CreateService: createServiceSchema.strict(),
    UpdateService: updateServiceSchema.strict(),
    ReplaceServiceDoctors: replaceServiceDoctorsSchema.strict(),
    Specializations: specializationsSchema,
    ClinicProfile: clinicProfileSchema,
    UpdateClinicProfile: updateClinicProfileSchema.strict(),
    UpdateClinicOpeningHours: updateClinicOpeningHoursSchema.strict(),
    AuthResponse: authResponseSchema,
    AuthenticatedUser: authenticatedUserSchema,
    LoginInput: loginInputSchema.strict(),
    ChangePasswordInput: changePasswordSchema.strict(),
    ChangePasswordResponse: changePasswordResponseSchema,
    HealthResponse: healthResponseSchema,
    BootstrapInput: bootstrapPlatformOwnerSchema.strict(),
    BootstrapResponse: z.object({ userId: z.uuid() }),
    ActivationRequest: ownerActivationRequestSchema.strict(),
    ActivationRequestResponse: ownerActivationRequestResponseSchema,
    ActivationConfirm: ownerActivationConfirmSchema.strict(),
    ActivationConfirmResponse: ownerActivationConfirmResponseSchema,
    ForgotPassword: forgotPasswordSchema.strict(),
    ForgotPasswordResponse: forgotPasswordResponseSchema,
    ResetPassword: resetPasswordSchema.strict(),
    ResetPasswordResponse: resetPasswordResponseSchema,
    ProvisionClinic: provisionClinicSchema
      .extend({
        clinic: provisionClinicSchema.shape.clinic.strict(),
        owner: provisionClinicSchema.shape.owner.strict(),
      })
      .strict(),
    ProvisionedClinic: provisionedClinicSchema,
    PlatformClinic: platformClinicSchema,
    PlatformClinics: z.array(platformClinicSchema),
    OwnerInvitation: ownerInvitationSchema,
    UpdateInvitationEmail: updateOwnerInvitationEmailSchema,
    UpdateClinicStatus: updatePlatformClinicStatusSchema,
    Memberships: z.array(clinicMembershipSchema),
    ClinicContext: clinicContextSchema,
    Plan: platformPlanSchema,
    Plans: z.array(platformPlanSchema),
    CreatePlan: createPlanSchema.strict(),
    UpdatePlan: updatePlanSchema.strict(),
    Subscription: clinicSubscriptionSchema,
    Subscriptions: z.array(clinicSubscriptionSchema),
    CreateSubscription: createClinicSubscriptionSchema.strict(),
    UpdateSubscription: updateClinicSubscriptionSchema.strict(),
    CreateTeamMember: z.discriminatedUnion('role', [
      createTeamMemberSchema.options[0].strict(),
      createTeamMemberSchema.options[1].strict(),
      createTeamMemberSchema.options[2].strict(),
    ]),
    TeamMember: teamMemberSchema,
    TeamMembers: z.array(teamMemberSchema),
    UpdateTeamMember: updateTeamMemberSchema.strict(),
    ReplaceStaffPermissions: replaceStaffPermissionsSchema.strict(),
    StaffPermissions: staffPermissionSetSchema,
    ResetStaffPassword: resetStaffPasswordSchema.strict(),
    ResetStaffPasswordResponse: resetStaffPasswordResponseSchema,
  }).map(([name, schema]) => [name, z.toJSONSchema(schema)]),
);
const json = (name) => ({
  'application/json': { schema: { $ref: `#/components/schemas/${name}` } },
});
const operation = (
  operationId,
  response,
  input,
  authenticated = false,
  status = '200',
) => ({
  operationId,
  security: authenticated ? [{ bearer: [] }] : [],
  ...(input ? { requestBody: { required: true, content: json(input) } } : {}),
  responses: {
    [response === null ? '204' : status]: {
      description: 'Success',
      ...(response ? { content: json(response) } : {}),
    },
    default: {
      description:
        'Stable domain error response; statusCode, code, message and requestId.',
    },
  },
});
const clinicParameters = [
  {
    name: 'X-Clinic-Id',
    in: 'header',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  },
];
const clinicResourceParameters = [
  ...clinicParameters,
  {
    name: 'id',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  },
];
const doctorScheduleParameters = [
  ...clinicParameters,
  {
    name: 'doctorId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  },
];
const exceptionIdParameter = {
  name: 'exceptionId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const queryParameters = (schema) => {
  const definition = z.toJSONSchema(schema, { io: 'input' });
  return Object.entries(definition.properties).map(([name, value]) => ({
    name,
    in: 'query',
    required: definition.required?.includes(name) ?? false,
    schema: value,
  }));
};
const document = {
  openapi: '3.1.0',
  info: {
    title: 'Clinic Firebase backend — implemented routes only',
    version: '0.1.0',
  },
  paths: {
    '/api/v1/doctor/me/appointments': {
      parameters: clinicParameters,
      get: {
        ...operation(
          'doctorOwnAppointmentList',
          'Appointments',
          undefined,
          true,
        ),
        parameters: queryParameters(doctorAppointmentListQuerySchema),
      },
    },
    '/api/v1/doctor/me/appointments/{id}/transition': {
      parameters: clinicResourceParameters,
      post: operation(
        'doctorOwnAppointmentTransition',
        'Appointment',
        'DoctorAppointmentTransition',
        true,
        '201',
      ),
    },
    '/api/v1/appointments': {
      parameters: clinicParameters,
      get: {
        ...operation('appointmentList', 'Appointments', undefined, true),
        parameters: queryParameters(appointmentListQuerySchema),
      },
      post: operation(
        'appointmentCreate',
        'Appointment',
        'CreateAppointment',
        true,
        '201',
      ),
    },
    '/api/v1/appointments/{id}': {
      parameters: clinicResourceParameters,
      get: operation('appointmentGet', 'Appointment', undefined, true),
    },
    '/api/v1/appointments/{id}/reschedule': {
      parameters: clinicResourceParameters,
      post: operation(
        'appointmentReschedule',
        'Appointment',
        'RescheduleAppointment',
        true,
        '201',
      ),
    },
    '/api/v1/appointments/{id}/cancel': {
      parameters: clinicResourceParameters,
      post: operation(
        'appointmentCancel',
        'Appointment',
        'CancelAppointment',
        true,
        '201',
      ),
    },
    '/api/v1/appointments/{id}/confirm': {
      parameters: clinicResourceParameters,
      post: operation(
        'appointmentConfirm',
        'Appointment',
        undefined,
        true,
        '201',
      ),
    },
    '/api/v1/appointments/{id}/complete': {
      parameters: clinicResourceParameters,
      post: operation(
        'appointmentComplete',
        'Appointment',
        undefined,
        true,
        '201',
      ),
    },
    '/api/v1/appointments/{id}/no-show': {
      parameters: clinicResourceParameters,
      post: operation(
        'appointmentNoShow',
        'Appointment',
        undefined,
        true,
        '201',
      ),
    },
    '/api/v1/patients': {
      parameters: clinicParameters,
      get: {
        ...operation('patientList', 'Patients', undefined, true),
        parameters: queryParameters(patientListQuerySchema),
      },
      post: operation('patientCreate', 'Patient', 'CreatePatient', true, '201'),
    },
    '/api/v1/patients/{id}': {
      parameters: clinicResourceParameters,
      get: operation('patientGet', 'PatientDetail', undefined, true),
    },
    '/api/v1/doctors/{doctorId}/schedule': {
      parameters: doctorScheduleParameters,
      get: operation('doctorScheduleGet', 'DoctorSchedule', undefined, true),
      put: operation(
        'doctorScheduleReplace',
        'DoctorSchedule',
        'ReplaceDoctorSchedule',
        true,
      ),
    },
    '/api/v1/doctors/{doctorId}/exceptions': {
      parameters: doctorScheduleParameters,
      post: operation(
        'scheduleExceptionCreate',
        'ScheduleException',
        'CreateScheduleException',
        true,
        '201',
      ),
    },
    '/api/v1/doctors/{doctorId}/exceptions/{exceptionId}': {
      parameters: [...doctorScheduleParameters, exceptionIdParameter],
      delete: operation('scheduleExceptionDelete', null, undefined, true),
    },
    '/api/v1/doctor/me': {
      parameters: clinicParameters,
      get: operation('doctorOwnProfile', 'Doctor', undefined, true),
    },
    '/api/v1/doctor/me/schedule': {
      parameters: clinicParameters,
      get: operation('doctorOwnScheduleGet', 'DoctorSchedule', undefined, true),
      put: operation(
        'doctorOwnScheduleReplace',
        'DoctorSchedule',
        'ReplaceDoctorOwnSchedule',
        true,
      ),
    },
    '/api/v1/doctor/me/exceptions': {
      parameters: clinicParameters,
      post: operation(
        'doctorOwnExceptionCreate',
        'ScheduleException',
        'CreateScheduleException',
        true,
        '201',
      ),
    },
    '/api/v1/doctor/me/exceptions/{exceptionId}': {
      parameters: [...clinicParameters, exceptionIdParameter],
      delete: operation('doctorOwnExceptionDelete', null, undefined, true),
    },
    '/api/v1/availability': {
      parameters: [
        ...clinicParameters,
        ...queryParameters(availabilityQuerySchema),
      ],
      get: operation('availabilityGet', 'Availability', undefined, true),
    },
    '/api/v1/availability/earliest': {
      parameters: [
        ...clinicParameters,
        ...queryParameters(earliestAvailabilityQuerySchema),
      ],
      get: operation(
        'availabilityEarliest',
        'EarliestAvailability',
        undefined,
        true,
      ),
    },
    '/api/v1/specializations': {
      parameters: clinicParameters,
      get: operation('specializationList', 'Specializations', undefined, true),
    },
    '/api/v1/doctors': {
      parameters: clinicParameters,
      get: operation('doctorList', 'Doctors', undefined, true),
      post: operation('doctorCreate', 'Doctor', 'CreateDoctor', true, '201'),
    },
    '/api/v1/doctors/{id}': {
      parameters: clinicResourceParameters,
      get: operation('doctorGet', 'Doctor', undefined, true),
      patch: operation('doctorUpdate', 'Doctor', 'UpdateDoctor', true),
      delete: operation('doctorDeactivate', 'Doctor', undefined, true),
    },
    '/api/v1/doctors/{id}/services': {
      parameters: clinicResourceParameters,
      put: operation(
        'doctorServicesReplace',
        'Doctor',
        'ReplaceDoctorServices',
        true,
      ),
    },
    '/api/v1/doctors/{id}/booking-mode': {
      parameters: clinicResourceParameters,
      patch: operation(
        'doctorBookingModeUpdate',
        'Doctor',
        'UpdateDoctorBookingMode',
        true,
      ),
    },
    '/api/v1/services': {
      parameters: clinicParameters,
      get: operation('serviceList', 'Services', undefined, true),
      post: operation('serviceCreate', 'Service', 'CreateService', true, '201'),
    },
    '/api/v1/services/{id}': {
      parameters: clinicResourceParameters,
      patch: operation('serviceUpdate', 'Service', 'UpdateService', true),
      delete: operation('serviceDeactivate', 'Service', undefined, true),
    },
    '/api/v1/services/{id}/doctors': {
      parameters: clinicResourceParameters,
      put: operation(
        'serviceDoctorsReplace',
        'Service',
        'ReplaceServiceDoctors',
        true,
      ),
    },
    '/api/v1/clinics/current': {
      parameters: [
        {
          name: 'X-Clinic-Id',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      get: operation('clinicProfile', 'ClinicProfile', undefined, true),
      patch: operation(
        'clinicSettingsUpdate',
        'ClinicProfile',
        'UpdateClinicProfile',
        true,
      ),
    },
    '/api/v1/clinics/current/opening-hours': {
      parameters: [
        {
          name: 'X-Clinic-Id',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      put: operation(
        'clinicOpeningHoursReplace',
        'ClinicProfile',
        'UpdateClinicOpeningHours',
        true,
      ),
    },
    '/api/v1/team': {
      parameters: [
        {
          name: 'X-Clinic-Id',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      get: operation('teamList', 'TeamMembers', undefined, true),
      post: operation(
        'teamCreate',
        'TeamMember',
        'CreateTeamMember',
        true,
        '201',
      ),
    },
    '/api/v1/team/{id}': {
      parameters: [
        {
          name: 'X-Clinic-Id',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
        {
          name: 'id',
          in: 'path',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      patch: operation('teamUpdate', 'TeamMember', 'UpdateTeamMember', true),
      delete: operation('teamDeactivate', 'TeamMember', undefined, true),
    },
    '/api/v1/team/{id}/permissions': {
      parameters: [
        {
          name: 'X-Clinic-Id',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
        {
          name: 'id',
          in: 'path',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      get: operation('teamPermissions', 'StaffPermissions', undefined, true),
      put: operation(
        'teamReplacePermissions',
        'StaffPermissions',
        'ReplaceStaffPermissions',
        true,
      ),
    },
    '/api/v1/team/{id}/reset-password': {
      parameters: [
        {
          name: 'X-Clinic-Id',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
        {
          name: 'id',
          in: 'path',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      post: operation(
        'teamResetPassword',
        'ResetStaffPasswordResponse',
        'ResetStaffPassword',
        true,
        '201',
      ),
    },
    '/api/v1/tenancy/memberships': {
      get: operation('tenancyMemberships', 'Memberships', undefined, true),
    },
    '/api/v1/tenancy/context': {
      get: {
        ...operation('tenancyContext', 'ClinicContext', undefined, true),
        parameters: [
          {
            name: 'X-Clinic-Id',
            in: 'header',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
      },
    },
    '/api/v1/platform/plans': {
      get: operation('planList', 'Plans', undefined, true),
      post: operation('planCreate', 'Plan', 'CreatePlan', true, '201'),
    },
    '/api/v1/platform/plans/{planId}': {
      patch: {
        ...operation('planUpdate', 'Plan', 'UpdatePlan', true),
        parameters: [
          {
            name: 'planId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
      },
    },
    '/api/v1/platform/plans/{planId}/archive': {
      post: {
        ...operation('planArchive', 'Plan', undefined, true, '201'),
        parameters: [
          {
            name: 'planId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
      },
    },
    '/api/v1/platform/subscriptions': {
      get: operation('subscriptionList', 'Subscriptions', undefined, true),
    },
    '/api/v1/platform/clinics/{clinicId}/subscription': {
      parameters: [
        {
          name: 'clinicId',
          in: 'path',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      get: operation('subscriptionGet', 'Subscription', undefined, true),
      post: operation(
        'subscriptionCreate',
        'Subscription',
        'CreateSubscription',
        true,
        '201',
      ),
      patch: operation(
        'subscriptionUpdate',
        'Subscription',
        'UpdateSubscription',
        true,
      ),
    },
    '/api/v1/platform/clinics': {
      get: operation('platformListClinics', 'PlatformClinics', undefined, true),
      post: operation(
        'platformProvisionClinic',
        'ProvisionedClinic',
        'ProvisionClinic',
        true,
        '201',
      ),
    },
    '/api/v1/platform/clinics/{clinicId}/status': {
      patch: {
        ...operation(
          'platformUpdateClinicStatus',
          'PlatformClinic',
          'UpdateClinicStatus',
          true,
        ),
        parameters: [
          {
            name: 'clinicId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
      },
    },
    '/api/v1/platform/clinics/{clinicId}/owner-invitation': {
      patch: {
        ...operation(
          'platformUpdateOwnerEmail',
          'OwnerInvitation',
          'UpdateInvitationEmail',
          true,
        ),
        parameters: [
          {
            name: 'clinicId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
      },
    },
    '/api/v1/platform/clinics/{clinicId}/owner-invitation/resend': {
      post: {
        ...operation(
          'platformResendOwnerInvitation',
          'OwnerInvitation',
          undefined,
          true,
          '201',
        ),
        parameters: [
          {
            name: 'clinicId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
      },
    },
    '/api/v1/auth/owner/activate/request': {
      post: operation(
        'ownerActivationRequest',
        'ActivationRequestResponse',
        'ActivationRequest',
        false,
        '202',
      ),
    },
    '/api/v1/auth/owner/activate/confirm': {
      post: operation(
        'ownerActivationConfirm',
        'ActivationConfirmResponse',
        'ActivationConfirm',
      ),
    },
    '/api/v1/auth/forgot-password': {
      post: operation(
        'forgotPassword',
        'ForgotPasswordResponse',
        'ForgotPassword',
        false,
        '202',
      ),
    },
    '/api/v1/auth/reset-password': {
      post: operation(
        'resetPassword',
        'ResetPasswordResponse',
        'ResetPassword',
      ),
    },
    '/api/v1/platform/bootstrap': {
      post: {
        ...operation(
          'platformBootstrap',
          'BootstrapResponse',
          'BootstrapInput',
          false,
          '201',
        ),
        security: [{ bootstrapSecret: [] }],
      },
    },
    '/health/live': { get: operation('healthLive', 'HealthResponse') },
    '/health/ready': { get: operation('healthReady', 'HealthResponse') },
    '/api/v1/auth/me': {
      get: operation('authMe', 'AuthenticatedUser', undefined, true),
    },
    '/api/v1/auth/login': {
      post: operation('authLogin', 'AuthResponse', 'LoginInput'),
    },
    '/api/v1/auth/refresh': {
      post: {
        ...operation('authRefresh', 'AuthResponse'),
        security: [{ refreshCookie: [] }],
      },
    },
    '/api/v1/auth/logout': { post: operation('authLogout', null) },
    '/api/v1/auth/change-password': {
      post: operation(
        'authChangePassword',
        'ChangePasswordResponse',
        'ChangePasswordInput',
        true,
      ),
    },
  },
  components: {
    schemas,
    securitySchemes: {
      bootstrapSecret: {
        type: 'apiKey',
        in: 'header',
        name: 'x-platform-bootstrap-token',
      },
      bearer: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'Firebase ID token with application session',
      },
      refreshCookie: { type: 'apiKey', in: 'cookie', name: 'clinic_refresh' },
      portalCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: '__Host-clinic_portal_session',
      },
    },
  },
};
document.paths['/api/v1/token-queue/availability'] = {
  parameters: clinicParameters,
  get: {
    ...operation(
      'tokenQueueAvailability',
      'TokenQueueAvailability',
      undefined,
      true,
    ),
    parameters: queryParameters(tokenQueueAvailabilityQuerySchema),
  },
};
document.paths['/api/v1/token-queue/bookings'] = {
  parameters: clinicParameters,
  post: operation(
    'tokenQueueBook',
    'TokenQueueBooking',
    'CreateTokenQueueBooking',
    true,
    '201',
  ),
};
for (const [base, prefix, query] of [
  [
    '/api/v1/token-queue/sessions',
    'staffQueue',
    tokenQueueSessionListQuerySchema,
  ],
  ['/api/v1/doctor/me/queue', 'doctorOwnQueue', doctorQueueListQuerySchema],
]) {
  document.paths[base] = {
    parameters: clinicParameters,
    get: {
      ...operation(prefix + 'List', 'TokenQueueSessions', undefined, true),
      parameters: queryParameters(query),
    },
  };
  document.paths[base + '/{id}'] = {
    parameters: clinicResourceParameters,
    get: operation(prefix + 'Snapshot', 'TokenQueueSnapshot', undefined, true),
  };
  for (const [path, suffix, response, input] of [
    ['call-first', 'CallFirst', 'TokenQueueEntry'],
    ['close', 'Close', 'TokenQueueSession'],
    ['complete-next', 'CompleteNext', 'TokenQueueAction', 'AdvanceTokenQueue'],
    ['no-show-next', 'NoShowNext', 'TokenQueueAction', 'AdvanceTokenQueue'],
  ])
    document.paths[base + '/{id}/' + path] = {
      parameters: clinicResourceParameters,
      post: operation(prefix + suffix, response, input, true, '201'),
    };
}
for (const [path, response] of [
  ['audit', 'AuditLogList'],
  ['audit/export', 'AuditLogExport'],
])
  document.paths['/api/v1/reports/' + path] = {
    parameters: [...clinicParameters, ...queryParameters(auditLogQuerySchema)],
    get: operation(
      path === 'audit' ? 'reportsAuditList' : 'reportsAuditExport',
      response,
      undefined,
      true,
    ),
  };
document.paths['/api/v1/operations/failures'] = {
  parameters: [
    ...clinicParameters,
    ...queryParameters(operationalFailureQuerySchema),
  ],
  get: operation('operationsFailures', 'OperationalFailures', undefined, true),
};
const removalResourceParameter = {
  in: 'path',
  name: 'resource',
  required: true,
  schema: z.toJSONSchema(deletionResourceSchema),
};
const removalIdParameter = {
  in: 'path',
  name: 'id',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
for (const platform of [false, true]) {
  const base = platform
    ? '/api/v1/platform/record-deletion'
    : '/api/v1/record-deletion';
  const scopeParameters = platform
    ? [
        {
          in: 'query',
          name: 'clinicId',
          required: false,
          schema: { type: 'string', format: 'uuid' },
        },
      ]
    : clinicParameters;
  const prefix = platform ? 'platformRemoval' : 'clinicRemoval';
  document.paths[base + '/{resource}'] = {
    parameters: [
      ...scopeParameters,
      removalResourceParameter,
      {
        in: 'query',
        name: 'archived',
        required: false,
        schema: { type: 'string', enum: ['true', 'false'] },
      },
      {
        in: 'query',
        name: 'after',
        required: false,
        schema: { type: 'string', format: 'uuid' },
      },
    ],
    get: operation(prefix + 'List', 'DeletionRecords', undefined, true),
  };
  document.paths[base + '/{resource}/{id}/preview'] = {
    parameters: [
      ...scopeParameters,
      removalResourceParameter,
      removalIdParameter,
    ],
    get: operation(prefix + 'Preview', 'DeletionPreview', undefined, true),
  };
  for (const action of ['archive', 'restore'])
    document.paths[base + '/{resource}/{id}/' + action] = {
      parameters: [
        ...scopeParameters,
        removalResourceParameter,
        removalIdParameter,
      ],
      post: operation(
        prefix + action,
        'DeletionResult',
        'EmptyOperationalAction',
        true,
        '201',
      ),
    };
}
document.paths['/api/v1/platform/record-deletion/{resource}/{id}/permanent'] = {
  parameters: [
    removalResourceParameter,
    removalIdParameter,
    {
      in: 'query',
      name: 'clinicId',
      required: false,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  post: {
    ...operation(
      'platformPermanentRemoval',
      'DeletionResult',
      'PermanentDeletion',
      true,
      '201',
    ),
    description:
      'Requires current Platform Owner and password confirmation. Returns 201 only when durable cleanup is complete. A 503 DELETION_IN_PROGRESS or DELETION_CLEANUP_FAILED response includes jobId and progressUrl; cleanup resumes through the private worker or a password-confirmed retry.',
  },
};
document.paths['/api/v1/platform/record-deletion-jobs/{id}'] = {
  parameters: [removalIdParameter],
  get: operation('platformRemovalJob', 'DeletionJobProgress', undefined, true),
};
document.paths['/metrics'] = {
  get: {
    operationId: 'operationalMetrics',
    summary: 'Private Prometheus metrics',
    description:
      'Requires METRICS_BEARER_TOKEN in cloud; emulator-only anonymous scraping is allowed when no token is configured. Contains aggregate gauges and per-instance counters without patient or tenant labels.',
    security: [{ metricsBearer: [] }],
    responses: {
      200: {
        description: 'Current aggregate metrics',
        content: {
          'text/plain; version=0.0.4; charset=utf-8': {
            schema: { type: 'string' },
          },
        },
      },
      401: { description: 'Metrics authentication required' },
      503: { description: 'Metrics dependency unavailable' },
    },
  },
};
document.components.securitySchemes.metricsBearer = {
  type: 'http',
  scheme: 'bearer',
  description:
    'Dedicated infrastructure metrics token; not a user access token.',
};
document.paths['/api/v1/operations/retention/run'] = {
  parameters: clinicParameters,
  post: operation(
    'operationsPayloadRetention',
    'PayloadRetentionResult',
    'EmptyOperationalAction',
    true,
    '201',
  ),
};
document.paths['/api/v1/operations/reminders/{id}/replay'] = {
  parameters: clinicResourceParameters,
  post: operation(
    'operationsReminderReplay',
    'OperationalReplayResult',
    'EmptyOperationalAction',
    true,
    '201',
  ),
};
document.paths['/api/v1/operations/messages/{id}/replay'] = {
  parameters: clinicResourceParameters,
  post: operation(
    'operationsMessageReplay',
    'OperationalReplayResult',
    'EmptyOperationalAction',
    true,
    '201',
  ),
};
document.paths['/api/v1/operations/webhooks/{id}/replay'] = {
  parameters: clinicResourceParameters,
  post: operation(
    'operationsWebhookReplay',
    'OperationalReplayResult',
    'EmptyOperationalAction',
    true,
    '201',
  ),
};
document.paths['/api/v1/platform/payments'] = {
  parameters: queryParameters(listOfflinePaymentsQuerySchema),
  get: operation('platformPaymentsList', 'OfflinePaymentList', undefined, true),
};
document.paths['/api/v1/platform/payments/{paymentId}'] = {
  parameters: [
    {
      name: 'paymentId',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  get: operation('platformPaymentGet', 'OfflinePayment', undefined, true),
};
document.paths['/api/v1/platform/clinics/{clinicId}/payments'] = {
  parameters: [
    {
      name: 'clinicId',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  post: operation(
    'platformPaymentCreate',
    'OfflinePayment',
    'CreateOfflinePayment',
    true,
    '201',
  ),
};
document.paths['/api/v1/analytics/dashboard'] = {
  parameters: [
    ...clinicParameters,
    ...queryParameters(dashboardAnalyticsQuerySchema),
  ],
  get: operation('analyticsDashboard', 'DashboardAnalytics', undefined, true),
};
document.paths['/api/v1/analytics/appointments'] = {
  parameters: [
    ...clinicParameters,
    ...queryParameters(appointmentAnalyticsQuerySchema),
  ],
  get: operation(
    'analyticsAppointments',
    'AppointmentAnalytics',
    undefined,
    true,
  ),
};
document.paths['/api/v1/analytics/owner-overview'] = {
  parameters: clinicParameters,
  get: operation(
    'analyticsOwnerOverview',
    'OwnerDashboardOverview',
    undefined,
    true,
  ),
};
document.paths['/api/v1/whatsapp/connection'] = {
  parameters: clinicParameters,
  get: operation(
    'whatsappConnectionGet',
    'WhatsappConnection',
    undefined,
    true,
  ),
  post: operation(
    'whatsappConnectionSave',
    'WhatsappConnection',
    'SaveWhatsappConnection',
    true,
    '201',
  ),
  delete: operation(
    'whatsappConnectionDisconnect',
    'WhatsappConnection',
    'EmptyWhatsappConnectionAction',
    true,
  ),
};
for (const [path, suffix, input] of [
  ['validate', 'Validate', 'EmptyWhatsappConnectionAction'],
  ['access-token', 'UpdateAccessToken', 'UpdateWhatsappAccessToken'],
  ['rotate-credentials', 'Rotate', 'EmptyWhatsappConnectionAction'],
  ['subscribe', 'Subscribe', 'EmptyWhatsappConnectionAction'],
])
  document.paths['/api/v1/whatsapp/connection/' + path] = {
    parameters: clinicParameters,
    post: operation(
      'whatsappConnection' + suffix,
      'WhatsappConnection',
      input,
      true,
      '201',
    ),
  };
document.paths['/api/v1/whatsapp/connection/operations/{id}'] = {
  parameters: clinicResourceParameters,
  get: operation(
    'whatsappConnectionOperation',
    'WhatsappOperation',
    undefined,
    true,
  ),
};
document.paths['/api/v1/whatsapp/connection/test'] = {
  parameters: [
    ...clinicParameters,
    {
      name: 'Idempotency-Key',
      in: 'header',
      required: false,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  post: operation(
    'whatsappConnectionTest',
    'WhatsappConnectionTestResult',
    'TestWhatsappConnection',
    true,
    '201',
  ),
};
const signupClinicParameter = {
  name: 'clinicId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
document.paths['/api/v1/platform/clinics/{clinicId}/whatsapp/signup-session'] =
  {
    parameters: [signupClinicParameter],
    post: operation(
      'whatsappSignupSession',
      'EmbeddedSignupSession',
      'EmptyWhatsappConnectionAction',
      true,
      '201',
    ),
  };
document.paths['/api/v1/platform/clinics/{clinicId}/whatsapp/complete-signup'] =
  {
    parameters: [signupClinicParameter],
    post: operation(
      'whatsappCompleteSignup',
      'WhatsappConnection',
      'CompleteEmbeddedSignup',
      true,
      '201',
    ),
  };
document.paths['/api/v1/platform/clinics/{clinicId}/whatsapp/signup/{id}'] = {
  parameters: [
    signupClinicParameter,
    {
      name: 'id',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  get: operation(
    'whatsappSignupStatus',
    'WhatsappSignupStatus',
    undefined,
    true,
  ),
};
for (const [suffix, method, operationId, input] of [
  ['', 'get', 'whatsappOperationReview', undefined],
  [
    '/reconcile',
    'post',
    'whatsappOperationReconcile',
    'ReconcileWhatsappOperation',
  ],
]) {
  document.paths[
    '/api/v1/platform/clinics/{clinicId}/whatsapp/operations/{id}' + suffix
  ] = {
    parameters: [
      signupClinicParameter,
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
      },
    ],
    [method]: operation(operationId, 'WhatsappOperationReview', input, true),
  };
}
for (const [suffix, name] of [
  ['handoff', 'conversationHandoff'],
  ['resume-bot', 'conversationResumeBot'],
])
  document.paths['/api/v1/conversations/{id}/' + suffix] = {
    parameters: clinicResourceParameters,
    post: operation(
      name,
      'ConversationActionResult',
      'EmptyWhatsappConnectionAction',
      true,
      '201',
    ),
  };
document.paths['/api/v1/conversations/{id}/messages'] = {
  parameters: [
    ...clinicResourceParameters,
    {
      name: 'Idempotency-Key',
      in: 'header',
      required: false,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  post: operation(
    'conversationQueueManualMessage',
    'QueuedManualMessage',
    'ManualConversationMessage',
    true,
    '201',
  ),
};
document.paths['/api/v1/conversations'] = {
  get: {
    ...operation('conversationList', 'ConversationSummaries', undefined, true),
    parameters: [
      ...clinicParameters,
      ...Object.entries(
        z.toJSONSchema(conversationListQuerySchema).properties,
      ).map(([name, schema]) => ({
        name,
        in: 'query',
        required: false,
        schema,
      })),
    ],
  },
};
document.paths['/api/v1/conversations/assignees'] = {
  parameters: clinicParameters,
  get: operation(
    'conversationAssignees',
    'ConversationAssignees',
    undefined,
    true,
  ),
};
document.paths['/api/v1/conversations/{id}'] = {
  parameters: clinicResourceParameters,
  get: operation('conversationDetail', 'ConversationDetail', undefined, true),
};
document.paths['/api/v1/conversations/{id}/messages'].get = {
  ...operation('conversationMessages', 'ConversationMessages', undefined, true),
  parameters: [
    {
      name: 'before',
      in: 'query',
      required: false,
      schema: { type: 'string', format: 'date-time' },
      description:
        'Use together with beforeId; returns older messages in chronological order.',
    },
    {
      name: 'beforeId',
      in: 'query',
      required: false,
      schema: { type: 'string', format: 'uuid' },
    },
    {
      name: 'limit',
      in: 'query',
      required: false,
      schema: { type: 'integer', minimum: 1, maximum: 200, default: 100 },
    },
  ],
};
for (const action of ['assign', 'read'])
  document.paths[`/api/v1/conversations/{id}/${action}`] = {
    parameters: clinicResourceParameters,
    post: operation(
      action === 'assign' ? 'conversationAssign' : 'conversationRead',
      'ConversationActionResult',
      action === 'assign'
        ? 'AssignConversation'
        : 'EmptyWhatsappConnectionAction',
      true,
      '201',
    ),
  };
document.paths['/api/v1/conversations/events'] = {
  parameters: clinicParameters,
  get: {
    ...operation('conversationEvents', null, undefined, true),
    description:
      'SSE connected, conversation and heartbeat frames. Coalesced clinic-wide invalidation; refetch current Inbox/message APIs on connect and conversation frames. Access is checked during streaming. Reconnect after bounded 100-second lifetime or error; no historical event replay. Private message content is never streamed.',
    responses: {
      200: {
        description: 'Tenant-scoped server-sent event stream.',
        content: { 'text/event-stream': { schema: { type: 'string' } } },
      },
      default: {
        description:
          'Stable domain error before streaming; an error event then close if access is revoked after headers.',
      },
    },
  },
};
document.paths['/api/v1/whatsapp/outbound-messages/{id}'] = {
  parameters: clinicResourceParameters,
  get: operation(
    'whatsappOutboundMessageStatus',
    'OutboundMessageStatus',
    undefined,
    true,
  ),
};
document.paths['/api/v1/conversations/{id}/templates'] = {
  parameters: clinicResourceParameters,
  get: operation(
    'conversationManualTemplates',
    'ConversationTemplateOptions',
    undefined,
    true,
  ),
};
document.paths['/api/v1/conversations/{id}/template-messages'] = {
  parameters: [
    ...clinicResourceParameters,
    {
      name: 'Idempotency-Key',
      in: 'header',
      required: false,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  post: operation(
    'conversationQueueTemplateMessage',
    'QueuedManualMessage',
    'SendConversationTemplate',
    true,
    '201',
  ),
};
for (const [suffix, method, name, input] of [
  ['', 'get', 'whatsappWebhookProcessingStatus', undefined],
  [
    '/retry',
    'post',
    'whatsappWebhookProcessingRetry',
    'EmptyWhatsappConnectionAction',
  ],
])
  document.paths['/api/v1/whatsapp/webhook-events/{id}' + suffix] = {
    parameters: [
      ...clinicParameters,
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      },
    ],
    [method]: operation(name, 'WebhookProcessingStatus', input, true),
  };
document.paths['/api/v1/whatsapp/templates/capabilities'] = {
  parameters: clinicParameters,
  get: operation(
    'whatsappMessageCapabilities',
    'ClinicMessageCapabilities',
    undefined,
    true,
  ),
};
for (const [suffix, name, response] of [
  ['/templates', 'whatsappTemplateEvidence', 'ProviderTemplateEvidence'],
  ['/message-options', 'whatsappMessageOptions', 'ProviderMessageOptions'],
  [
    '/template-operations/{id}',
    'whatsappTemplateSyncStatus',
    'WhatsappTemplateSync',
  ],
])
  document.paths['/api/v1/platform/clinics/{clinicId}/whatsapp' + suffix] = {
    parameters: [
      signupClinicParameter,
      ...(suffix.includes('{id}')
        ? [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ]
        : []),
    ],
    get: operation(name, response, undefined, true),
  };
document.paths[
  '/api/v1/platform/clinics/{clinicId}/whatsapp/message-options/refresh'
] = {
  parameters: [signupClinicParameter],
  post: {
    ...operation(
      'whatsappTemplateRefresh',
      'ProviderMessageRefresh',
      'EmptyWhatsappConnectionAction',
      true,
      '201',
    ),
    description:
      'Returns the retained completed provider refresh body after every page is published. Unfinished work returns 503 with operationId/progressUrl; background processing respects leases and retry times.',
  },
};
document.paths[
  '/api/v1/platform/clinics/{clinicId}/whatsapp/message-options/{optionId}/setup'
] = {
  parameters: [
    signupClinicParameter,
    {
      name: 'optionId',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    },
  ],
  post: {
    ...operation(
      'whatsappTemplateSetup',
      'ProviderMessageOption',
      'EmptyWhatsappConnectionAction',
      true,
      '201',
    ),
    description:
      'Returns the retained configured option after durable setup and complete provider refresh. A PENDING provider template remains WAITING_FOR_META. Unfinished/uncertain work returns 503 with operationId/progressUrl; a timeout is never blindly resubmitted.',
  },
};
for (const [path, name, response] of [
  [
    '/api/v1/platform/clinics/{clinicId}/whatsapp/message-options/refresh',
    'whatsappTemplateRefreshAsync',
    'WhatsappTemplateSync',
  ],
  [
    '/api/v1/platform/clinics/{clinicId}/whatsapp/message-options/{optionId}/setup',
    'whatsappTemplateSetupAsync',
    'WhatsappTemplateSetup',
  ],
])
  document.paths[path + '/async'] = {
    parameters: document.paths[path].parameters,
    post: {
      ...operation(
        name,
        response,
        'EmptyWhatsappConnectionAction',
        true,
        '202',
      ),
      description:
        'Explicit native background operation acknowledgement. Poll the returned operation ID through the existing progress API; an acknowledgement does not establish provider approval or completed setup.',
    },
  };
for (const [suffix, method, name, input] of [
  ['', 'get', 'whatsappTemplateSetupReview', undefined],
  [
    '/reconcile',
    'post',
    'whatsappTemplateSetupReconcile',
    'ReconcileTemplateSetup',
  ],
])
  document.paths[
    '/api/v1/platform/clinics/{clinicId}/whatsapp/template-setups/{id}' + suffix
  ] = {
    parameters: [
      signupClinicParameter,
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
      },
    ],
    [method]: operation(name, 'WhatsappTemplateSetupReview', input, true),
  };
document.paths['/webhooks/whatsapp'] = {
  get: {
    operationId: 'whatsappWebhookVerify',
    security: [],
    parameters: ['hub.mode', 'hub.verify_token', 'hub.challenge'].map(
      (name) => ({
        name,
        in: 'query',
        required: true,
        schema: { type: 'string' },
      }),
    ),
    responses: {
      200: {
        description:
          'Unchanged subscription challenge after durable callback verification.',
        content: { 'text/plain': { schema: { type: 'string' } } },
      },
      default: {
        description:
          'Invalid subscription or unavailable receive configuration.',
      },
    },
  },
  post: {
    operationId: 'whatsappWebhookIngest',
    security: [],
    parameters: [
      {
        name: 'X-Hub-Signature-256',
        in: 'header',
        required: true,
        schema: { type: 'string', pattern: '^sha256=[a-fA-F0-9]{64}$' },
      },
    ],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { type: 'object', additionalProperties: true },
          description:
            'Exact uncompressed bytes are authenticated before parsing; maximum 256 KiB, 100 unique events and 25 phone destinations.',
        },
      },
    },
    responses: {
      200: {
        description:
          'Normalized receipts and pending work are durably committed; no business processing is performed inline.',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['accepted', 'duplicateCount', 'enqueuedCount'],
              properties: {
                accepted: { const: true },
                duplicateCount: { type: 'integer', minimum: 0 },
                enqueuedCount: { type: 'integer', minimum: 0 },
              },
            },
          },
        },
      },
      default: {
        description:
          'Signature, payload, destination, size, encoding or persistence failure; nothing is acknowledged as durable on error.',
      },
    },
  },
};
document.paths['/api/v1/appointments/{id}/notification'] = {
  parameters: clinicResourceParameters,
  get: operation(
    'appointmentNotificationStatus',
    'AppointmentNotificationStatus',
    undefined,
    true,
  ),
};
document.paths['/api/v1/appointments/{id}/send-new-link'] = {
  parameters: clinicResourceParameters,
  post: operation(
    'appointmentSendNewLink',
    'AppointmentNotificationDispatch',
    'PortalEmpty',
    true,
    '201',
  ),
};
for (const [path, method, id, response, input] of [
  ['exchange', 'post', 'portalExchange', 'PortalAppointment', 'PortalExchange'],
  ['appointment', 'get', 'portalAppointment', 'PortalAppointment', null],
  ['csrf', 'get', 'portalCsrf', 'PortalCsrf', null],
  ['logout', 'post', 'portalLogout', null, 'PortalEmpty'],
  [
    'reschedule-options',
    'get',
    'portalRescheduleOptions',
    'PortalRescheduleOptions',
    null,
  ],
  [
    'actions/reschedule/prepare',
    'post',
    'portalReschedulePrepare',
    'PortalActionIntent',
    'PortalReschedulePrepare',
  ],
  [
    'actions/reschedule/commit',
    'post',
    'portalRescheduleCommit',
    'PortalMutationResult',
    'PortalCommit',
  ],
  [
    'actions/cancel/prepare',
    'post',
    'portalCancelPrepare',
    'PortalActionIntent',
    'PortalEmpty',
  ],
  [
    'actions/cancel/commit',
    'post',
    'portalCancelCommit',
    'PortalMutationResult',
    'PortalCommit',
  ],
  [
    'verification/request',
    'post',
    'portalVerificationRequest',
    'PortalVerificationChallenge',
    'PortalEmpty',
  ],
  [
    'verification/verify',
    'post',
    'portalVerificationVerify',
    'PortalStepUp',
    'PortalVerifyCode',
  ],
]) {
  const op = operation(id, response, input);
  if (path === 'verification/request' || path.endsWith('/prepare')) {
    op.responses['201'] = op.responses['200'];
    delete op.responses['200'];
  }
  op.security = path === 'exchange' ? [] : [{ portalCookie: [] }];
  op.description =
    'Requires explicit portal origin configuration. Verification requires OTP pepper/template/language and current approved AUTHENTICATION template/provider readiness. Cancellation/rescheduling require session-bound CSRF and current verified step-up; prepare captures source/target state for five minutes; commit requires a UUID Idempotency-Key and revalidates capacity atomically. Options are advisory and derive scope from the current appointment. Responses are no-store. Exchange sets a Secure HttpOnly SameSite=Strict host-only cookie; logout clears it. Codes are never returned in JSON.';
  op.parameters = [
    ...(path === 'exchange' ||
    path === 'csrf' ||
    path === 'logout' ||
    path.startsWith('verification/') ||
    path.startsWith('actions/')
      ? [
          {
            name: 'Origin',
            in: 'header',
            required: true,
            schema: { type: 'string', format: 'uri' },
          },
        ]
      : []),
    ...(path === 'logout' ||
    path.startsWith('verification/') ||
    path.startsWith('actions/')
      ? [
          {
            name: 'X-Portal-Csrf',
            in: 'header',
            required: true,
            schema: { type: 'string' },
          },
        ]
      : []),
  ];
  if (path === 'reschedule-options')
    op.parameters.push({
      name: 'localDate',
      in: 'query',
      required: true,
      schema: { type: 'string', format: 'date' },
    });
  if (path.endsWith('/commit'))
    op.parameters.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  if (path === 'exchange' || path === 'logout')
    op.responses[path === 'exchange' ? '200' : '204'].headers = {
      'Set-Cookie': {
        description:
          'Secure host-only portal session cookie; cleared on logout.',
        schema: { type: 'string' },
      },
    };
  document.paths['/api/v1/patient-portal/' + path] = { [method]: op };
}
document.paths['/api/v1/patient-portal/reschedule/options'] = {
  get: {
    ...document.paths['/api/v1/patient-portal/reschedule-options'].get,
    operationId: 'portalRescheduleOptionsRetained',
  },
};
await writeFile(
  new URL('../../../docs/firebase/NATIVE_OPENAPI.json', import.meta.url),
  `${JSON.stringify(document, null, 2)}\n`,
);
