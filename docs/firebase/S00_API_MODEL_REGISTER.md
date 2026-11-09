# Generated API route and model register

Source: eb4f04d9d062515a1e49e9c8c34a3bbfd1d72389. Run `node infra/firebase/audit-inventory.mjs` on the migration branch.

Global prefix is /api; URI versioning supplies /v1. Method status uses Nest defaults unless HttpCode overrides. Streaming, cookie and response-handler exceptions must be reviewed with the retained method bodies in S00_SOURCE_INVENTORY.json. Return types marked inferred require service serializer + shared Zod snapshot; Swagger alone does not express every response. No Firebase API has replaced these contracts.

## Routes (153)

| Method    | Path                                                                          | Status | Response type                                            | Source                                                                |
| --------- | ----------------------------------------------------------------------------- | ------ | -------------------------------------------------------- | --------------------------------------------------------------------- |
| GET       | `/api/v1/analytics/dashboard`                                                 | 200    | Promise<DashboardAnalytics>                              | apps/api/src/analytics/analytics.controller.ts:25                     |
| GET       | `/api/v1/analytics/owner-overview`                                            | 200    | Promise<OwnerDashboardOverview>                          | apps/api/src/analytics/analytics.controller.ts:34                     |
| GET       | `/api/v1/analytics/appointments`                                              | 200    | Promise<AppointmentAnalytics>                            | apps/api/src/analytics/analytics.controller.ts:42                     |
| GET       | `/api/v1/appointments`                                                        | 200    | Promise<Appointment[]>                                   | apps/api/src/appointments/appointments.controller.ts:32               |
| POST      | `/api/v1/appointments`                                                        | 201    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:41               |
| GET       | `/api/v1/appointments/:id`                                                    | 200    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:51               |
| POST      | `/api/v1/appointments/:id/reschedule`                                         | 201    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:60               |
| POST      | `/api/v1/appointments/:id/cancel`                                             | 201    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:76               |
| POST      | `/api/v1/appointments/:id/confirm`                                            | 201    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:92               |
| POST      | `/api/v1/appointments/:id/complete`                                           | 201    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:107              |
| POST      | `/api/v1/appointments/:id/no-show`                                            | 201    | Promise<Appointment>                                     | apps/api/src/appointments/appointments.controller.ts:122              |
| POST      | `/api/v1/auth/login`                                                          | 200    | Promise<AuthResponse>                                    | apps/api/src/auth/auth.controller.ts:54                               |
| POST      | `/api/v1/auth/owner/activate/request`                                         | 202    | inferred: inspect service serializer                     | apps/api/src/auth/auth.controller.ts:75                               |
| POST      | `/api/v1/auth/owner/activate/confirm`                                         | 200    | inferred: inspect service serializer                     | apps/api/src/auth/auth.controller.ts:85                               |
| POST      | `/api/v1/auth/forgot-password`                                                | 202    | inferred: inspect service serializer                     | apps/api/src/auth/auth.controller.ts:95                               |
| POST      | `/api/v1/auth/reset-password`                                                 | 200    | inferred: inspect service serializer                     | apps/api/src/auth/auth.controller.ts:103                              |
| POST      | `/api/v1/auth/change-password`                                                | 200    | Promise<ChangePasswordResponse>                          | apps/api/src/auth/auth.controller.ts:111                              |
| POST      | `/api/v1/auth/refresh`                                                        | 200    | Promise<AuthResponse>                                    | apps/api/src/auth/auth.controller.ts:126                              |
| POST      | `/api/v1/auth/logout`                                                         | 204    | Promise<void>                                            | apps/api/src/auth/auth.controller.ts:144                              |
| GET       | `/api/v1/auth/me`                                                             | 200    | AuthenticatedUser                                        | apps/api/src/auth/auth.controller.ts:155                              |
| GET       | `/api/v1/availability`                                                        | 200    | Promise<AvailabilityResponse>                            | apps/api/src/availability/availability.controller.ts:24               |
| GET       | `/api/v1/availability/earliest`                                               | 200    | Promise<EarliestAvailabilityResponse>                    | apps/api/src/availability/availability.controller.ts:33               |
| GET       | `/api/v1/specializations`                                                     | 200    | Promise<Specialization[]>                                | apps/api/src/catalog/specializations.controller.ts:15                 |
| GET       | `/api/v1/clinics/current`                                                     | 200    | Promise<ClinicProfile>                                   | apps/api/src/clinic/clinic.controller.ts:20                           |
| PATCH     | `/api/v1/clinics/current`                                                     | 200    | Promise<ClinicProfile>                                   | apps/api/src/clinic/clinic.controller.ts:27                           |
| PUT       | `/api/v1/clinics/current/opening-hours`                                       | 200    | Promise<ClinicProfile>                                   | apps/api/src/clinic/clinic.controller.ts:38                           |
| GET       | `/api/v1/conversations`                                                       | 200    | Promise<ConversationSummary[]>                           | apps/api/src/conversations/conversations.controller.ts:54             |
| GET (SSE) | `/api/v1/conversations/events`                                                | 200    | Observable<MessageEvent>                                 | apps/api/src/conversations/conversations.controller.ts:63             |
| GET       | `/api/v1/conversations/assignees`                                             | 200    | Promise<ConversationAssignee[]>                          | apps/api/src/conversations/conversations.controller.ts:69             |
| GET       | `/api/v1/conversations/:id`                                                   | 200    | Promise<ConversationDetail>                              | apps/api/src/conversations/conversations.controller.ts:77             |
| GET       | `/api/v1/conversations/:id/messages`                                          | 200    | Promise<ConversationMessage[]>                           | apps/api/src/conversations/conversations.controller.ts:86             |
| POST      | `/api/v1/conversations/:id/handoff`                                           | 201    | Promise<ConversationActionResult>                        | apps/api/src/conversations/conversations.controller.ts:96             |
| POST      | `/api/v1/conversations/:id/resume-bot`                                        | 201    | Promise<ConversationActionResult>                        | apps/api/src/conversations/conversations.controller.ts:106            |
| POST      | `/api/v1/conversations/:id/messages`                                          | 201    | Promise<QueuedManualMessage>                             | apps/api/src/conversations/conversations.controller.ts:120            |
| GET       | `/api/v1/conversations/:id/templates`                                         | 200    | Promise<ConversationTemplateOption[]>                    | apps/api/src/conversations/conversations.controller.ts:136            |
| POST      | `/api/v1/conversations/:id/template-messages`                                 | 201    | Promise<QueuedManualMessage>                             | apps/api/src/conversations/conversations.controller.ts:145            |
| POST      | `/api/v1/conversations/:id/assign`                                            | 201    | Promise<ConversationActionResult>                        | apps/api/src/conversations/conversations.controller.ts:161            |
| POST      | `/api/v1/conversations/:id/read`                                              | 201    | Promise<ConversationActionResult>                        | apps/api/src/conversations/conversations.controller.ts:177            |
| GET       | `/api/v1/doctor/me`                                                           | 200    | Promise<Doctor>                                          | apps/api/src/doctors/doctor-self.controller.ts:59                     |
| GET       | `/api/v1/doctor/me/appointments`                                              | 200    | Promise<Appointment[]>                                   | apps/api/src/doctors/doctor-self.controller.ts:69                     |
| POST      | `/api/v1/doctor/me/appointments/:id/transition`                               | 201    | Promise<Appointment>                                     | apps/api/src/doctors/doctor-self.controller.ts:87                     |
| GET       | `/api/v1/doctor/me/schedule`                                                  | 200    | Promise<DoctorSchedule>                                  | apps/api/src/doctors/doctor-self.controller.ts:109                    |
| PUT       | `/api/v1/doctor/me/schedule`                                                  | 200    | Promise<DoctorSchedule>                                  | apps/api/src/doctors/doctor-self.controller.ts:118                    |
| POST      | `/api/v1/doctor/me/exceptions`                                                | 201    | Promise<ScheduleException>                               | apps/api/src/doctors/doctor-self.controller.ts:137                    |
| DELETE    | `/api/v1/doctor/me/exceptions/:exceptionId`                                   | 204    | Promise<void>                                            | apps/api/src/doctors/doctor-self.controller.ts:153                    |
| GET       | `/api/v1/doctor/me/queue`                                                     | 200    | Promise<TokenQueueSession[]>                             | apps/api/src/doctors/doctor-self.controller.ts:170                    |
| GET       | `/api/v1/doctor/me/queue/:id`                                                 | 200    | Promise<TokenQueueSnapshot>                              | apps/api/src/doctors/doctor-self.controller.ts:183                    |
| POST      | `/api/v1/doctor/me/queue/:id/call-first`                                      | 201    | Promise<TokenQueueEntry \| null>                         | apps/api/src/doctors/doctor-self.controller.ts:197                    |
| POST      | `/api/v1/doctor/me/queue/:id/complete-next`                                   | 201    | Promise<TokenQueueActionResult>                          | apps/api/src/doctors/doctor-self.controller.ts:213                    |
| POST      | `/api/v1/doctor/me/queue/:id/no-show-next`                                    | 201    | Promise<TokenQueueActionResult>                          | apps/api/src/doctors/doctor-self.controller.ts:231                    |
| POST      | `/api/v1/doctor/me/queue/:id/close`                                           | 201    | Promise<TokenQueueSession>                               | apps/api/src/doctors/doctor-self.controller.ts:249                    |
| GET       | `/api/v1/doctors`                                                             | 200    | Promise<Doctor[]>                                        | apps/api/src/doctors/doctors.controller.ts:40                         |
| POST      | `/api/v1/doctors`                                                             | 201    | Promise<Doctor>                                          | apps/api/src/doctors/doctors.controller.ts:46                         |
| GET       | `/api/v1/doctors/:id`                                                         | 200    | Promise<Doctor>                                          | apps/api/src/doctors/doctors.controller.ts:61                         |
| PATCH     | `/api/v1/doctors/:id`                                                         | 200    | Promise<Doctor>                                          | apps/api/src/doctors/doctors.controller.ts:70                         |
| PUT       | `/api/v1/doctors/:id/services`                                                | 200    | Promise<Doctor>                                          | apps/api/src/doctors/doctors.controller.ts:86                         |
| PATCH     | `/api/v1/doctors/:id/booking-mode`                                            | 200    | Promise<Doctor>                                          | apps/api/src/doctors/doctors.controller.ts:103                        |
| DELETE    | `/api/v1/doctors/:id`                                                         | 200    | Promise<Doctor>                                          | apps/api/src/doctors/doctors.controller.ts:120                        |
| GET       | `/health/live`                                                                | 200    | ReturnType<HealthService['liveness']>                    | apps/api/src/health/health.controller.ts:13                           |
| GET       | `/health/ready`                                                               | 200    | Promise<Awaited<ReturnType<HealthService['readiness']>>> | apps/api/src/health/health.controller.ts:20                           |
| GET       | `/metrics`                                                                    | 200    | Promise<void>                                            | apps/api/src/observability/metrics.controller.ts:23                   |
| GET       | `/api/v1/operations/failures`                                                 | 200    | Promise<OperationalFailures>                             | apps/api/src/operations/operations.controller.ts:36                   |
| POST      | `/api/v1/operations/webhooks/:id/replay`                                      | 201    | Promise<OperationalReplayResult>                         | apps/api/src/operations/operations.controller.ts:45                   |
| POST      | `/api/v1/operations/messages/:id/replay`                                      | 201    | Promise<OperationalReplayResult>                         | apps/api/src/operations/operations.controller.ts:55                   |
| POST      | `/api/v1/operations/reminders/:id/replay`                                     | 201    | Promise<OperationalReplayResult>                         | apps/api/src/operations/operations.controller.ts:65                   |
| POST      | `/api/v1/operations/retention/run`                                            | 201    | Promise<PayloadRetentionResult>                          | apps/api/src/operations/operations.controller.ts:76                   |
| GET       | `/api/v1/appointments/:id/notification`                                       | 200    | Promise<AppointmentNotificationStatus \| null>           | apps/api/src/patient-portal/appointment-notification.controller.ts:22 |
| POST      | `/api/v1/appointments/:id/send-new-link`                                      | 201    | Promise<AppointmentNotificationDispatch>                 | apps/api/src/patient-portal/appointment-notification.controller.ts:31 |
| POST      | `/api/v1/patient-portal/exchange`                                             | 200    | Promise<PatientPortalAppointment>                        | apps/api/src/patient-portal/patient-portal.controller.ts:53           |
| GET       | `/api/v1/patient-portal/reschedule/options`                                   | 200    | Promise<PortalRescheduleOptions>                         | apps/api/src/patient-portal/patient-portal.controller.ts:74           |
| GET       | `/api/v1/patient-portal/appointment`                                          | 200    | Promise<PatientPortalAppointment>                        | apps/api/src/patient-portal/patient-portal.controller.ts:82           |
| GET       | `/api/v1/patient-portal/csrf`                                                 | 200    | Promise<PortalCsrf>                                      | apps/api/src/patient-portal/patient-portal.controller.ts:89           |
| POST      | `/api/v1/patient-portal/verification/request`                                 | 201    | Promise<PortalVerificationChallenge>                     | apps/api/src/patient-portal/patient-portal.controller.ts:97           |
| POST      | `/api/v1/patient-portal/verification/verify`                                  | 200    | Promise<PortalStepUp>                                    | apps/api/src/patient-portal/patient-portal.controller.ts:115          |
| POST      | `/api/v1/patient-portal/actions/cancel/prepare`                               | 201    | Promise<PortalActionIntent>                              | apps/api/src/patient-portal/patient-portal.controller.ts:133          |
| POST      | `/api/v1/patient-portal/actions/reschedule/prepare`                           | 201    | Promise<PortalActionIntent>                              | apps/api/src/patient-portal/patient-portal.controller.ts:150          |
| POST      | `/api/v1/patient-portal/actions/cancel/commit`                                | 200    | Promise<PortalMutationResult>                            | apps/api/src/patient-portal/patient-portal.controller.ts:167          |
| POST      | `/api/v1/patient-portal/actions/reschedule/commit`                            | 200    | Promise<PortalMutationResult>                            | apps/api/src/patient-portal/patient-portal.controller.ts:186          |
| POST      | `/api/v1/patient-portal/logout`                                               | 204    | Promise<void>                                            | apps/api/src/patient-portal/patient-portal.controller.ts:205          |
| GET       | `/api/v1/patients`                                                            | 200    | Promise<PatientSummary[]>                                | apps/api/src/patients/patients.controller.ts:32                       |
| POST      | `/api/v1/patients`                                                            | 201    | Promise<PatientSummary>                                  | apps/api/src/patients/patients.controller.ts:41                       |
| GET       | `/api/v1/patients/:id`                                                        | 200    | Promise<PatientDetail>                                   | apps/api/src/patients/patients.controller.ts:51                       |
| GET       | `/api/v1/platform/payments`                                                   | 200    | Promise<OfflinePaymentList>                              | apps/api/src/platform/platform-payments.controller.ts:33              |
| GET       | `/api/v1/platform/payments/:paymentId`                                        | 200    | Promise<OfflinePayment>                                  | apps/api/src/platform/platform-payments.controller.ts:40              |
| POST      | `/api/v1/platform/clinics/:clinicId/payments`                                 | 201    | Promise<OfflinePayment>                                  | apps/api/src/platform/platform-payments.controller.ts:47              |
| GET       | `/api/v1/platform/plans`                                                      | 200    | Promise<PlatformPlan[]>                                  | apps/api/src/platform/platform-plans.controller.ts:26                 |
| POST      | `/api/v1/platform/plans`                                                      | 201    | Promise<PlatformPlan>                                    | apps/api/src/platform/platform-plans.controller.ts:31                 |
| PATCH     | `/api/v1/platform/plans/:planId`                                              | 200    | Promise<PlatformPlan>                                    | apps/api/src/platform/platform-plans.controller.ts:43                 |
| POST      | `/api/v1/platform/plans/:planId/archive`                                      | 201    | Promise<PlatformPlan>                                    | apps/api/src/platform/platform-plans.controller.ts:56                 |
| GET       | `/api/v1/platform/subscriptions`                                              | 200    | Promise<ClinicSubscription[]>                            | apps/api/src/platform/platform-subscriptions.controller.ts:29         |
| GET       | `/api/v1/platform/clinics/:clinicId/subscription`                             | 200    | Promise<ClinicSubscription>                              | apps/api/src/platform/platform-subscriptions.controller.ts:34         |
| POST      | `/api/v1/platform/clinics/:clinicId/subscription`                             | 201    | Promise<ClinicSubscription>                              | apps/api/src/platform/platform-subscriptions.controller.ts:41         |
| PATCH     | `/api/v1/platform/clinics/:clinicId/subscription`                             | 200    | Promise<ClinicSubscription>                              | apps/api/src/platform/platform-subscriptions.controller.ts:50         |
| POST      | `/api/v1/platform/bootstrap`                                                  | 201    | Promise<{ userId: string }>                              | apps/api/src/platform/platform.controller.ts:40                       |
| GET       | `/api/v1/platform/clinics`                                                    | 200    | Promise<PlatformClinic[]>                                | apps/api/src/platform/platform.controller.ts:48                       |
| PATCH     | `/api/v1/platform/clinics/:clinicId/status`                                   | 200    | Promise<PlatformClinic>                                  | apps/api/src/platform/platform.controller.ts:55                       |
| POST      | `/api/v1/platform/clinics`                                                    | 201    | Promise<ProvisionedClinic>                               | apps/api/src/platform/platform.controller.ts:66                       |
| POST      | `/api/v1/platform/clinics/:clinicId/owner-invitation/resend`                  | 201    | Promise<OwnerInvitation>                                 | apps/api/src/platform/platform.controller.ts:76                       |
| PATCH     | `/api/v1/platform/clinics/:clinicId/owner-invitation`                         | 200    | Promise<OwnerInvitation>                                 | apps/api/src/platform/platform.controller.ts:86                       |
| POST      | `/api/v1/platform/clinics/:clinicId/whatsapp/signup-session`                  | 201    | Promise<EmbeddedSignupSession>                           | apps/api/src/platform/platform.controller.ts:97                       |
| GET       | `/api/v1/platform/clinics/:clinicId/whatsapp/message-options`                 | 200    | Promise<ProviderMessageOption[]>                         | apps/api/src/platform/platform.controller.ts:107                      |
| POST      | `/api/v1/platform/clinics/:clinicId/whatsapp/message-options/:optionId/setup` | 201    | Promise<ProviderMessageOption>                           | apps/api/src/platform/platform.controller.ts:116                      |
| POST      | `/api/v1/platform/clinics/:clinicId/whatsapp/message-options/refresh`         | 201    | Promise<ProviderMessageRefresh>                          | apps/api/src/platform/platform.controller.ts:127                      |
| POST      | `/api/v1/platform/clinics/:clinicId/whatsapp/complete-signup`                 | 201    | Promise<WhatsappConnection>                              | apps/api/src/platform/platform.controller.ts:137                      |
| GET       | `/api/v1/platform/clinics/:clinicId/whatsapp/templates`                       | 200    | Promise<ProviderTemplateEvidence[]>                      | apps/api/src/platform/provider-template-review.controller.ts:28       |
| GET       | `/api/v1/record-deletion/:resource`                                           | 200    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:30         |
| GET       | `/api/v1/record-deletion/:resource/:id/preview`                               | 200    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:48         |
| POST      | `/api/v1/record-deletion/:resource/:id/archive`                               | 201    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:61         |
| POST      | `/api/v1/record-deletion/:resource/:id/restore`                               | 201    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:80         |
| GET       | `/api/v1/platform/record-deletion/:resource`                                  | 200    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:99         |
| GET       | `/api/v1/platform/record-deletion/:resource/:id/preview`                      | 200    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:118        |
| POST      | `/api/v1/platform/record-deletion/:resource/:id/archive`                      | 201    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:133        |
| POST      | `/api/v1/platform/record-deletion/:resource/:id/restore`                      | 201    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:154        |
| POST      | `/api/v1/platform/record-deletion/:resource/:id/permanent`                    | 201    | inferred: inspect service serializer                     | apps/api/src/record-deletion/record-deletion.controller.ts:169        |
| GET       | `/api/v1/reports/audit`                                                       | 200    | Promise<AuditLogList>                                    | apps/api/src/reports/reports.controller.ts:19                         |
| GET       | `/api/v1/reports/audit/export`                                                | 200    | Promise<AuditLogExport>                                  | apps/api/src/reports/reports.controller.ts:29                         |
| GET       | `/api/v1/doctors/:doctorId/schedule`                                          | 200    | Promise<DoctorSchedule>                                  | apps/api/src/schedules/schedules.controller.ts:37                     |
| PUT       | `/api/v1/doctors/:doctorId/schedule`                                          | 200    | Promise<DoctorSchedule>                                  | apps/api/src/schedules/schedules.controller.ts:46                     |
| POST      | `/api/v1/doctors/:doctorId/exceptions`                                        | 201    | Promise<ScheduleException>                               | apps/api/src/schedules/schedules.controller.ts:74                     |
| DELETE    | `/api/v1/doctors/:doctorId/exceptions/:exceptionId`                           | 204    | Promise<void>                                            | apps/api/src/schedules/schedules.controller.ts:90                     |
| GET       | `/api/v1/services`                                                            | 200    | Promise<Service[]>                                       | apps/api/src/services/services.controller.ts:31                       |
| POST      | `/api/v1/services`                                                            | 201    | Promise<Service>                                         | apps/api/src/services/services.controller.ts:37                       |
| PATCH     | `/api/v1/services/:id`                                                        | 200    | Promise<Service>                                         | apps/api/src/services/services.controller.ts:47                       |
| DELETE    | `/api/v1/services/:id`                                                        | 200    | Promise<Service>                                         | apps/api/src/services/services.controller.ts:58                       |
| PUT       | `/api/v1/services/:id/doctors`                                                | 200    | Promise<Service>                                         | apps/api/src/services/services.controller.ts:69                       |
| GET       | `/api/v1/team`                                                                | 200    | Promise<TeamMember[]>                                    | apps/api/src/team/team.controller.ts:39                               |
| POST      | `/api/v1/team`                                                                | 201    | Promise<TeamMember>                                      | apps/api/src/team/team.controller.ts:45                               |
| GET       | `/api/v1/team/:id/permissions`                                                | 200    | Promise<StaffPermissionSet>                              | apps/api/src/team/team.controller.ts:55                               |
| PUT       | `/api/v1/team/:id/permissions`                                                | 200    | Promise<StaffPermissionSet>                              | apps/api/src/team/team.controller.ts:64                               |
| PATCH     | `/api/v1/team/:id`                                                            | 200    | Promise<TeamMember>                                      | apps/api/src/team/team.controller.ts:80                               |
| POST      | `/api/v1/team/:id/reset-password`                                             | 201    | Promise<ResetStaffPasswordResponse>                      | apps/api/src/team/team.controller.ts:91                               |
| DELETE    | `/api/v1/team/:id`                                                            | 200    | Promise<TeamMember>                                      | apps/api/src/team/team.controller.ts:107                              |
| GET       | `/api/v1/tenancy/memberships`                                                 | 200    | Promise<ClinicMembership[]>                              | apps/api/src/tenancy/tenancy.controller.ts:33                         |
| GET       | `/api/v1/tenancy/context`                                                     | 200    | Promise<ClinicContextResponse>                           | apps/api/src/tenancy/tenancy.controller.ts:44                         |
| GET       | `/api/v1/token-queue/availability`                                            | 200    | Promise<TokenQueueAvailability>                          | apps/api/src/token-queue/token-queue.controller.ts:40                 |
| GET       | `/api/v1/token-queue/sessions`                                                | 200    | Promise<TokenQueueSession[]>                             | apps/api/src/token-queue/token-queue.controller.ts:49                 |
| POST      | `/api/v1/token-queue/bookings`                                                | 201    | Promise<TokenQueueBookingResult>                         | apps/api/src/token-queue/token-queue.controller.ts:58                 |
| GET       | `/api/v1/token-queue/sessions/:id`                                            | 200    | Promise<TokenQueueSnapshot>                              | apps/api/src/token-queue/token-queue.controller.ts:69                 |
| POST      | `/api/v1/token-queue/sessions/:id/call-first`                                 | 201    | Promise<TokenQueueEntry \| null>                         | apps/api/src/token-queue/token-queue.controller.ts:78                 |
| POST      | `/api/v1/token-queue/sessions/:id/complete-next`                              | 201    | Promise<TokenQueueActionResult>                          | apps/api/src/token-queue/token-queue.controller.ts:92                 |
| POST      | `/api/v1/token-queue/sessions/:id/no-show-next`                               | 201    | Promise<TokenQueueActionResult>                          | apps/api/src/token-queue/token-queue.controller.ts:108                |
| POST      | `/api/v1/token-queue/sessions/:id/close`                                      | 201    | Promise<TokenQueueSession>                               | apps/api/src/token-queue/token-queue.controller.ts:124                |
| GET       | `/api/v1/whatsapp/connection`                                                 | 200    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:31 |
| POST      | `/api/v1/whatsapp/connection`                                                 | 201    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:37 |
| POST      | `/api/v1/whatsapp/connection/access-token`                                    | 201    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:47 |
| POST      | `/api/v1/whatsapp/connection/test`                                            | 201    | Promise<WhatsappConnectionTestResult>                    | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:57 |
| POST      | `/api/v1/whatsapp/connection/validate`                                        | 201    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:67 |
| POST      | `/api/v1/whatsapp/connection/subscribe`                                       | 201    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:76 |
| POST      | `/api/v1/whatsapp/connection/rotate-credentials`                              | 201    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:85 |
| DELETE    | `/api/v1/whatsapp/connection`                                                 | 200    | Promise<WhatsappConnection>                              | apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts:94 |
| GET       | `/api/v1/whatsapp/templates/capabilities`                                     | 200    | Promise<ClinicMessageCapabilities>                       | apps/api/src/whatsapp/templates/message-template.controller.ts:17     |
| GET       | `/webhooks/whatsapp`                                                          | 200    | Promise<string>                                          | apps/api/src/whatsapp/webhooks/whatsapp-webhook.controller.ts:34      |
| POST      | `/webhooks/whatsapp`                                                          | 200    | Promise<WebhookReceipt>                                  | apps/api/src/whatsapp/webhooks/whatsapp-webhook.controller.ts:50      |

## Models and relationships

### TokenQueueSession

```prisma
id              String                          @id @default(uuid()) @db.Uuid
clinicId        String                          @map("clinic_id") @db.Uuid
doctorId        String                          @map("doctor_id") @db.Uuid
localDate       DateTime                        @map("local_date") @db.Date
timezone        String
startsAt        DateTime                        @map("starts_at") @db.Timestamptz(3)
endsAt          DateTime                        @map("ends_at") @db.Timestamptz(3)
nextTokenNumber Int                             @default(1) @map("next_token_number")
status          TokenQueueSessionStatus         @default(OPEN)
closedAt        DateTime?                       @map("closed_at") @db.Timestamptz(3)
createdAt       DateTime                        @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt       DateTime                        @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic          Clinic                          @relation(fields: [clinicId], references: [id], onDelete: Cascade)
doctor          Doctor                          @relation(fields: [clinicId, doctorId], references: [clinicId, id], onDelete: Restrict)
entries         TokenQueueEntry[]
actionIntents   AppointmentPortalActionIntent[]
@@unique([clinicId, id])
@@unique([clinicId, doctorId, startsAt, endsAt])
@@index([clinicId, doctorId, localDate])
@@index([clinicId, localDate])
@@map("token_queue_sessions")
```

### TokenQueueEntry

```prisma
id             String                @id @default(uuid()) @db.Uuid
clinicId       String                @map("clinic_id") @db.Uuid
queueSessionId String                @map("queue_session_id") @db.Uuid
appointmentId  String                @unique @map("appointment_id") @db.Uuid
tokenNumber    Int                   @map("token_number")
status         TokenQueueEntryStatus @default(WAITING)
calledAt       DateTime?             @map("called_at") @db.Timestamptz(3)
completedAt    DateTime?             @map("completed_at") @db.Timestamptz(3)
createdAt      DateTime              @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt      DateTime              @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic         Clinic                @relation(fields: [clinicId], references: [id], onDelete: Cascade)
queueSession   TokenQueueSession     @relation(fields: [clinicId, queueSessionId], references: [clinicId, id], onDelete: Cascade)
appointment    Appointment           @relation(fields: [clinicId, appointmentId], references: [clinicId, id], onDelete: Cascade)
@@unique([queueSessionId, tokenNumber])
@@unique([clinicId, appointmentId])
@@index([clinicId, queueSessionId, tokenNumber])
@@index([clinicId, status])
@@map("token_queue_entries")
```

### AppointmentPortalGrant

```prisma
id            String                       @id @default(uuid()) @db.Uuid
clinicId      String                       @map("clinic_id") @db.Uuid
appointmentId String                       @map("appointment_id") @db.Uuid
tokenHash     String                       @unique @map("token_hash") @db.Char(64)
status        AppointmentPortalGrantStatus @default(ACTIVE)
expiresAt     DateTime                     @map("expires_at") @db.Timestamptz(3)
revokedAt     DateTime?                    @map("revoked_at") @db.Timestamptz(3)
lastUsedAt    DateTime?                    @map("last_used_at") @db.Timestamptz(3)
createdAt     DateTime                     @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt     DateTime                     @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic        Clinic                       @relation(fields: [clinicId], references: [id], onDelete: Cascade)
appointment   Appointment                  @relation(fields: [clinicId, appointmentId], references: [clinicId, id], onDelete: Cascade)
sessions      AppointmentPortalSession[]
notifications AppointmentNotification[]
@@unique([clinicId, id, appointmentId])
@@unique([clinicId, id])
@@index([clinicId, appointmentId])
@@index([status, expiresAt])
@@map("appointment_portal_grants")
```

### AppointmentPortalSession

```prisma
id                String                                   @id @default(uuid()) @db.Uuid
clinicId          String                                   @map("clinic_id") @db.Uuid
appointmentId     String                                   @map("appointment_id") @db.Uuid
grantId           String                                   @map("grant_id") @db.Uuid
sessionTokenHash  String                                   @unique @map("session_token_hash") @db.Char(64)
csrfTokenHash     String?                                  @map("csrf_token_hash") @db.Char(64)
csrfExpiresAt     DateTime?                                @map("csrf_expires_at") @db.Timestamptz(3)
absoluteExpiresAt DateTime                                 @map("absolute_expires_at") @db.Timestamptz(3)
lastSeenAt        DateTime                                 @default(now()) @map("last_seen_at") @db.Timestamptz(3)
stepUpVerifiedAt  DateTime?                                @map("step_up_verified_at") @db.Timestamptz(3)
revokedAt         DateTime?                                @map("revoked_at") @db.Timestamptz(3)
createdAt         DateTime                                 @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt         DateTime                                 @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic            Clinic                                   @relation(fields: [clinicId], references: [id], onDelete: Cascade)
grant             AppointmentPortalGrant                   @relation(fields: [clinicId, grantId, appointmentId], references: [clinicId, id, appointmentId], onDelete: Cascade)
challenges        AppointmentPortalVerificationChallenge[]
actionIntents     AppointmentPortalActionIntent[]
@@unique([clinicId, id])
@@unique([clinicId, id, appointmentId])
@@index([clinicId, grantId])
@@index([absoluteExpiresAt, revokedAt])
@@map("appointment_portal_sessions")
```

### AppointmentPortalVerificationChallenge

```prisma
id              String                   @id @default(uuid()) @db.Uuid
clinicId        String                   @map("clinic_id") @db.Uuid
portalSessionId String                   @map("portal_session_id") @db.Uuid
codeDigest      String                   @map("code_digest") @db.Char(64)
status          PortalVerificationStatus @default(PENDING)
attempts        Int                      @default(0)
expiresAt       DateTime                 @map("expires_at") @db.Timestamptz(3)
verifiedAt      DateTime?                @map("verified_at") @db.Timestamptz(3)
messageId       String?                  @map("message_id") @db.Uuid
createdAt       DateTime                 @default(now()) @map("created_at") @db.Timestamptz(3)
clinic          Clinic                   @relation(fields: [clinicId], references: [id], onDelete: Cascade)
portalSession   AppointmentPortalSession @relation(fields: [clinicId, portalSessionId], references: [clinicId, id], onDelete: Cascade)
message         Message?                 @relation(fields: [clinicId, messageId], references: [clinicId, id], onDelete: Restrict)
@@index([clinicId, portalSessionId, status], map: "portal_challenges_session_status_idx")
@@index([clinicId, messageId])
@@index([expiresAt, status])
@@map("appointment_portal_verification_challenges")
```

### AppointmentPortalActionIntent

```prisma
id                   String                               @id @default(uuid()) @db.Uuid
clinicId             String                               @map("clinic_id") @db.Uuid
portalSessionId      String                               @map("portal_session_id") @db.Uuid
appointmentId        String                               @map("appointment_id") @db.Uuid
action               PortalAction
targetBookingMode    AppointmentBookingMode?              @map("target_booking_mode")
targetStartAt        DateTime?                            @map("target_start_at") @db.Timestamptz(3)
targetQueueSessionId String?                              @map("target_queue_session_id") @db.Uuid
expiresAt            DateTime                             @map("expires_at") @db.Timestamptz(3)
usedAt               DateTime?                            @map("used_at") @db.Timestamptz(3)
createdAt            DateTime                             @default(now()) @map("created_at") @db.Timestamptz(3)
clinic               Clinic                               @relation(fields: [clinicId], references: [id], onDelete: Cascade)
portalSession        AppointmentPortalSession             @relation(fields: [clinicId, portalSessionId, appointmentId], references: [clinicId, id, appointmentId], onDelete: Cascade)
targetQueueSession   TokenQueueSession?                   @relation(fields: [clinicId, targetQueueSessionId], references: [clinicId, id], onDelete: Restrict)
idempotencyResults   AppointmentPortalIdempotencyResult[]
@@unique([clinicId, portalSessionId, id], map: "portal_intents_session_id_key")
@@index([clinicId, portalSessionId, appointmentId], map: "portal_intents_session_appointment_idx")
@@index([clinicId, targetQueueSessionId])
@@index([expiresAt, usedAt])
@@map("appointment_portal_action_intents")
```

### AppointmentPortalIdempotencyResult

```prisma
id              String                        @id @default(uuid()) @db.Uuid
clinicId        String                        @map("clinic_id") @db.Uuid
portalSessionId String                        @map("portal_session_id") @db.Uuid
intentId        String                        @map("intent_id") @db.Uuid
idempotencyKey  String                        @map("idempotency_key") @db.Uuid
requestDigest   String                        @map("request_digest") @db.Char(64)
resultJson      Json                          @map("result_json") @db.JsonB
expiresAt       DateTime                      @map("expires_at") @db.Timestamptz(3)
createdAt       DateTime                      @default(now()) @map("created_at") @db.Timestamptz(3)
clinic          Clinic                        @relation(fields: [clinicId], references: [id], onDelete: Cascade)
intent          AppointmentPortalActionIntent @relation(fields: [clinicId, portalSessionId, intentId], references: [clinicId, portalSessionId, id], onDelete: Cascade)
@@unique([portalSessionId, idempotencyKey], map: "portal_results_session_key_unique")
@@index([clinicId, portalSessionId, intentId], map: "portal_results_intent_idx")
@@index([expiresAt])
@@map("appointment_portal_idempotency_results")
```

### Clinic

```prisma
purgedMessageReferences    PurgedMessageReference[]
deletedAt                  DateTime?                                @map("deleted_at") @db.Timestamptz(3)
tokenQueueSessions         TokenQueueSession[]
tokenQueueEntries          TokenQueueEntry[]
portalGrants               AppointmentPortalGrant[]
appointmentNotifications   AppointmentNotification[]
portalSessions             AppointmentPortalSession[]
portalChallenges           AppointmentPortalVerificationChallenge[]
portalActionIntents        AppointmentPortalActionIntent[]
portalIdempotencyResults   AppointmentPortalIdempotencyResult[]
id                         String                                   @id @default(uuid()) @db.Uuid
name                       String
slug                       String                                   @unique
timezone                   String
currency                   String                                   @db.Char(3)
status                     ClinicStatus                             @default(ACTIVE)
entitlementMode            ClinicEntitlementMode                    @default(RESTRICTED) @map("entitlement_mode")
phone                      String?
email                      String?
addressLine1               String?                                  @map("address_line_1")
addressLine2               String?                                  @map("address_line_2")
city                       String?
state                      String?
postalCode                 String?                                  @map("postal_code")
country                    String?
latitude                   Decimal?                                 @db.Decimal(9, 6)
longitude                  Decimal?                                 @db.Decimal(9, 6)
defaultBookingHorizonDays  Int                                      @default(60) @map("default_booking_horizon_days")
defaultLeadTimeMinutes     Int                                      @default(60) @map("default_lead_time_minutes")
reminder24HourEnabled      Boolean                                  @default(true) @map("reminder_24_hour_enabled")
reminder2HourEnabled       Boolean                                  @default(false) @map("reminder_2_hour_enabled")
createdAt                  DateTime                                 @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt                  DateTime                                 @updatedAt @map("updated_at") @db.Timestamptz(3)
memberships                ClinicUser[]
openingHours               ClinicOpeningHour[]
whatsappConnections        WhatsAppConnection[]
doctors                    Doctor[]
services                   Service[]
schedules                  DoctorWeeklySchedule[]
scheduleBreaks             DoctorScheduleBreak[]
scheduleExceptions         DoctorScheduleException[]
patients                   Patient[]
appointments               Appointment[]
appointmentEvents          AppointmentEvent[]
conversations              Conversation[]
messages                   Message[]
reminders                  ReminderRecord[]
doctorServices             DoctorService[]
messageTemplates           MessageTemplate[]
auditLogs                  AuditLog[]
webhookEvents              WebhookEvent[]
whatsappOnboardingSessions WhatsAppOnboardingSession[]
staffPermissions           StaffPermission[]
subscriptions              ClinicSubscription[]
payments                   Payment[]
@@index([deletedAt])
@@map("clinics")
```

### ClinicOpeningHour

```prisma
id             String   @id @default(uuid()) @db.Uuid
clinicId       String   @map("clinic_id") @db.Uuid
weekday        Int
startLocalTime DateTime @map("start_local_time") @db.Time(0)
endLocalTime   DateTime @map("end_local_time") @db.Time(0)
clinic         Clinic   @relation(fields: [clinicId], references: [id], onDelete: Cascade)
@@unique([clinicId, weekday, startLocalTime, endLocalTime])
@@index([clinicId, weekday])
@@map("clinic_opening_hours")
```

### User

```prisma
id                         String                      @id @default(uuid()) @db.Uuid
name                       String
email                      String?                     @unique
emailVerifiedAt            DateTime?                   @map("email_verified_at") @db.Timestamptz(3)
loginId                    String?                     @unique @map("login_id")
passwordHash               String?                     @map("password_hash")
mustChangePassword         Boolean                     @default(false) @map("must_change_password")
status                     UserStatus                  @default(ACTIVE)
platformRole               PlatformRole?               @map("platform_role")
lastLoginAt                DateTime?                   @map("last_login_at") @db.Timestamptz(3)
createdAt                  DateTime                    @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt                  DateTime                    @updatedAt @map("updated_at") @db.Timestamptz(3)
memberships                ClinicUser[]
createdAppointments        Appointment[]               @relation("AppointmentCreator")
appointmentEvents          AppointmentEvent[]
assignedConversations      Conversation[]              @relation("ConversationAssignee")
takenOverConversations     Conversation[]              @relation("ConversationTakenOverBy")
sentMessages               Message[]
auditLogs                  AuditLog[]
authSessions               AuthSession[]
passwordResetTokens        PasswordResetToken[]
emailVerificationTokens    EmailVerificationToken[]
recordedPayments           Payment[]                   @relation("PaymentRecorder")
whatsappOnboardingSessions WhatsAppOnboardingSession[]
@@map("users")
```

### AuthSession

```prisma
id               String    @id @default(uuid()) @db.Uuid
userId           String    @map("user_id") @db.Uuid
refreshTokenHash String    @map("refresh_token_hash")
expiresAt        DateTime  @map("expires_at") @db.Timestamptz(3)
lastUsedAt       DateTime? @map("last_used_at") @db.Timestamptz(3)
revokedAt        DateTime? @map("revoked_at") @db.Timestamptz(3)
createdAt        DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt        DateTime  @updatedAt @map("updated_at") @db.Timestamptz(3)
user             User      @relation(fields: [userId], references: [id], onDelete: Cascade)
@@index([userId, revokedAt])
@@index([expiresAt])
@@map("auth_sessions")
```

### PasswordResetToken

```prisma
id        String    @id @default(uuid()) @db.Uuid
userId    String    @map("user_id") @db.Uuid
tokenHash String    @unique @map("token_hash")
expiresAt DateTime  @map("expires_at") @db.Timestamptz(3)
usedAt    DateTime? @map("used_at") @db.Timestamptz(3)
createdAt DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
@@index([userId, expiresAt])
@@map("password_reset_tokens")
```

### EmailVerificationToken

```prisma
id                  String             @id @default(uuid()) @db.Uuid
userId              String             @map("user_id") @db.Uuid
tokenHash           String             @unique @map("token_hash") @db.Char(64)
expiresAt           DateTime           @map("expires_at") @db.Timestamptz(3)
usedAt              DateTime?          @map("used_at") @db.Timestamptz(3)
deliveryStatus      MailDeliveryStatus @default(PENDING) @map("delivery_status")
deliveryAttemptedAt DateTime?          @map("delivery_attempted_at") @db.Timestamptz(3)
deliveryFailureCode String?            @map("delivery_failure_code") @db.VarChar(100)
createdAt           DateTime           @default(now()) @map("created_at") @db.Timestamptz(3)
user                User               @relation(fields: [userId], references: [id], onDelete: Cascade)
@@index([userId, expiresAt])
@@map("email_verification_tokens")
```

### ClinicUser

```prisma
id            String            @id @default(uuid()) @db.Uuid
clinicId      String            @map("clinic_id") @db.Uuid
userId        String            @map("user_id") @db.Uuid
role          ClinicRole
status        MembershipStatus  @default(ACTIVE)
createdAt     DateTime          @default(now()) @map("created_at") @db.Timestamptz(3)
clinic        Clinic            @relation(fields: [clinicId], references: [id], onDelete: Cascade)
user          User              @relation(fields: [userId], references: [id], onDelete: Cascade)
permissions   StaffPermission[]
doctorProfile Doctor?           @relation("DoctorUserMembership")
@@unique([clinicId, userId])
@@unique([clinicId, id])
@@index([userId, status])
@@map("clinic_users")
```

### StaffPermission

```prisma
id            String     @id @default(uuid()) @db.Uuid
clinicId      String     @map("clinic_id") @db.Uuid
clinicUserId  String     @map("clinic_user_id") @db.Uuid
permissionKey String     @map("permission_key")
allowed       Boolean    @default(true)
createdAt     DateTime   @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt     DateTime   @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic        Clinic     @relation(fields: [clinicId], references: [id], onDelete: Cascade)
clinicUser    ClinicUser @relation(fields: [clinicId, clinicUserId], references: [clinicId, id], onDelete: Cascade)
@@unique([clinicUserId, permissionKey])
@@index([clinicId, clinicUserId])
@@map("staff_permissions")
```

### Plan

```prisma
id                String               @id @default(uuid()) @db.Uuid
name              String
code              String               @unique
description       String?
priceMinor        Int                  @map("price_minor")
currency          String               @db.Char(3)
billingPeriod     PlanBillingPeriod    @default(MONTHLY) @map("billing_period")
doctorLimit       Int                  @map("doctor_limit")
receptionistLimit Int                  @map("receptionist_limit")
isActive          Boolean              @default(true) @map("is_active")
createdAt         DateTime             @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt         DateTime             @updatedAt @map("updated_at") @db.Timestamptz(3)
features          PlanFeature[]
subscriptions     ClinicSubscription[]
@@index([isActive])
@@map("plans")
```

### PlanFeature

```prisma
planId     String   @map("plan_id") @db.Uuid
featureKey String   @map("feature_key")
enabled    Boolean  @default(true)
createdAt  DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt  DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)
plan       Plan     @relation(fields: [planId], references: [id], onDelete: Cascade)
@@id([planId, featureKey])
@@index([featureKey, enabled])
@@map("plan_features")
```

### ClinicSubscription

```prisma
id                        String             @id @default(uuid()) @db.Uuid
clinicId                  String             @unique @map("clinic_id") @db.Uuid
planId                    String             @map("plan_id") @db.Uuid
agreedPriceMinor          Int                @map("agreed_price_minor")
currency                  String             @db.Char(3)
startsAt                  DateTime           @map("starts_at") @db.Timestamptz(3)
endsAt                    DateTime           @map("ends_at") @db.Timestamptz(3)
status                    SubscriptionStatus @default(ACTIVE)
doctorLimitOverride       Int?               @map("doctor_limit_override")
receptionistLimitOverride Int?               @map("receptionist_limit_override")
createdAt                 DateTime           @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt                 DateTime           @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic                    Clinic             @relation(fields: [clinicId], references: [id], onDelete: Restrict)
plan                      Plan               @relation(fields: [planId], references: [id], onDelete: Restrict)
payments                  Payment[]
@@unique([clinicId, id])
@@index([planId, status])
@@index([status, endsAt])
@@map("clinic_subscriptions")
```

### Payment

```prisma
id               String              @id @default(uuid()) @db.Uuid
idempotencyKey   String              @map("idempotency_key") @db.Uuid
clinicId         String              @map("clinic_id") @db.Uuid
subscriptionId   String?             @map("subscription_id") @db.Uuid
amountMinor      Int                 @map("amount_minor")
currency         String              @db.Char(3)
method           PaymentMethod
paidAt           DateTime            @map("paid_at") @db.Timestamptz(3)
periodFrom       DateTime            @map("period_from") @db.Date
periodTo         DateTime            @map("period_to") @db.Date
reference        String?
notes            String?
recordedByUserId String              @map("recorded_by_user_id") @db.Uuid
createdAt        DateTime            @default(now()) @map("created_at") @db.Timestamptz(3)
clinic           Clinic              @relation(fields: [clinicId], references: [id], onDelete: Restrict)
subscription     ClinicSubscription? @relation(fields: [clinicId, subscriptionId], references: [clinicId, id], onDelete: Restrict)
recordedBy       User                @relation("PaymentRecorder", fields: [recordedByUserId], references: [id], onDelete: Restrict)
@@unique([clinicId, idempotencyKey])
@@index([clinicId, paidAt])
@@index([clinicId, subscriptionId])
@@index([recordedByUserId])
@@map("payments")
```

### WhatsAppConnection

```prisma
id                        String                     @id @default(uuid()) @db.Uuid
clinicId                  String                     @unique @map("clinic_id") @db.Uuid
provider                  String
wabaId                    String                     @map("waba_id")
phoneNumberId             String                     @map("phone_number_id")
displayPhoneNumber        String                     @map("display_phone_number")
businessAccountName       String?                    @map("business_account_name")
accessTokenCiphertext     String                     @map("access_token_ciphertext")
tokenKeyVersion           Int                        @map("token_key_version")
verifyTokenCiphertext     String                     @map("verify_token_ciphertext")
verifyTokenHash           String?                    @map("verify_token_hash")
connectionStatus          ConnectionStatus           @default(PENDING) @map("connection_status")
credentialsStatus         CredentialValidationStatus @default(STORED) @map("credentials_status")
assetsStatus              AssetValidationStatus      @default(UNVALIDATED) @map("assets_status")
subscriptionStatus        WebhookSubscriptionStatus  @default(NOT_CONFIGURED) @map("subscription_status")
phoneRegistrationStatus   PhoneRegistrationStatus    @default(NOT_REGISTERED) @map("phone_registration_status")
signupAttemptId           String?                    @map("signup_attempt_id") @db.Uuid
registrationPinCiphertext String?                    @map("registration_pin_ciphertext")
credentialsValidatedAt    DateTime?                  @map("credentials_validated_at") @db.Timestamptz(3)
assetsValidatedAt         DateTime?                  @map("assets_validated_at") @db.Timestamptz(3)
callbackVerifiedAt        DateTime?                  @map("callback_verified_at") @db.Timestamptz(3)
subscriptionUpdatedAt     DateTime?                  @map("subscription_updated_at") @db.Timestamptz(3)
phoneRegisteredAt         DateTime?                  @map("phone_registered_at") @db.Timestamptz(3)
lastWebhookAt             DateTime?                  @map("last_webhook_at") @db.Timestamptz(3)
lastSuccessfulOutboundAt  DateTime?                  @map("last_successful_outbound_at") @db.Timestamptz(3)
lastErrorCode             String?                    @map("last_error_code")
lastErrorAt               DateTime?                  @map("last_error_at") @db.Timestamptz(3)
disconnectedAt            DateTime?                  @map("disconnected_at") @db.Timestamptz(3)
createdAt                 DateTime                   @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt                 DateTime                   @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic                    Clinic                     @relation(fields: [clinicId], references: [id], onDelete: Cascade)
webhookEvents             WebhookEvent[]
@@unique([provider, phoneNumberId])
@@unique([provider, verifyTokenHash])
@@unique([clinicId, id])
@@index([clinicId])
@@map("whatsapp_connections")
```

### WhatsAppOnboardingSession

```prisma
id              String    @id @default(uuid()) @db.Uuid
clinicId        String    @map("clinic_id") @db.Uuid
createdByUserId String    @map("created_by_user_id") @db.Uuid
stateHash       String    @unique @map("state_hash")
expiresAt       DateTime  @map("expires_at") @db.Timestamptz(3)
usedAt          DateTime? @map("used_at") @db.Timestamptz(3)
createdAt       DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
clinic          Clinic    @relation(fields: [clinicId], references: [id], onDelete: Cascade)
createdBy       User      @relation(fields: [createdByUserId], references: [id], onDelete: Cascade)
@@index([clinicId, expiresAt])
@@map("whatsapp_onboarding_sessions")
```

### WhatsAppPlatformState

```prisma
provider           String    @id
callbackVerifiedAt DateTime? @map("callback_verified_at") @db.Timestamptz(3)
updatedAt          DateTime  @updatedAt @map("updated_at") @db.Timestamptz(3)
@@map("whatsapp_platform_state")
```

### Doctor

```prisma
bookingMode                DoctorBookingMode         @default(TIME_SLOT) @map("booking_mode")
tokenQueueSessions         TokenQueueSession[]
id                         String                    @id @default(uuid()) @db.Uuid
clinicId                   String                    @map("clinic_id") @db.Uuid
userId                     String?                   @map("user_id") @db.Uuid
name                       String
specialization             String?
specializationId           String?                   @map("specialization_id")
specializationCustom       String?                   @map("specialization_custom")
scheduleMode               DoctorScheduleMode        @default(INHERIT_CLINIC) @map("schedule_mode")
consultationFeeMinor       Int                       @map("consultation_fee_minor")
currency                   String                    @db.Char(3)
defaultSlotDurationMinutes Int                       @map("default_slot_duration_minutes")
bookingHorizonDays         Int?                      @map("booking_horizon_days")
leadTimeMinutes            Int?                      @map("lead_time_minutes")
isActive                   Boolean                   @default(true) @map("is_active")
createdAt                  DateTime                  @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt                  DateTime                  @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic                     Clinic                    @relation(fields: [clinicId], references: [id], onDelete: Cascade)
userMembership             ClinicUser?               @relation("DoctorUserMembership", fields: [clinicId, userId], references: [clinicId, userId], onDelete: Restrict)
specializationRecord       Specialization?           @relation(fields: [specializationId], references: [id], onDelete: SetNull)
services                   DoctorService[]
schedules                  DoctorWeeklySchedule[]
breaks                     DoctorScheduleBreak[]
exceptions                 DoctorScheduleException[]
appointments               Appointment[]
@@unique([clinicId, id])
@@unique([clinicId, userId])
@@index([clinicId, isActive])
@@index([specializationId])
@@map("doctors")
```

### Service

```prisma
id              String          @id @default(uuid()) @db.Uuid
clinicId        String          @map("clinic_id") @db.Uuid
name            String
description     String?
durationMinutes Int             @map("duration_minutes")
feeMinor        Int?            @map("fee_minor")
currency        String          @db.Char(3)
isActive        Boolean         @default(true) @map("is_active")
createdAt       DateTime        @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt       DateTime        @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic          Clinic          @relation(fields: [clinicId], references: [id], onDelete: Cascade)
doctors         DoctorService[]
appointments    Appointment[]
@@unique([clinicId, name])
@@unique([clinicId, id])
@@index([clinicId, isActive])
@@map("services")
```

### Specialization

```prisma
id        String   @id
name      String
aliases   String[] @default([])
category  String
isActive  Boolean  @default(true) @map("is_active")
createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)
doctors   Doctor[]
@@index([isActive, category, name])
@@map("specializations")
```

### DoctorService

```prisma
clinicId                String  @map("clinic_id") @db.Uuid
doctorId                String  @map("doctor_id") @db.Uuid
serviceId               String  @map("service_id") @db.Uuid
feeOverrideMinor        Int?    @map("fee_override_minor")
durationOverrideMinutes Int?    @map("duration_override_minutes")
clinic                  Clinic  @relation(fields: [clinicId], references: [id], onDelete: Cascade)
doctor                  Doctor  @relation(fields: [doctorId], references: [id], onDelete: Cascade)
service                 Service @relation(fields: [serviceId], references: [id], onDelete: Cascade)
@@id([doctorId, serviceId])
@@index([clinicId])
@@map("doctor_services")
```

### DoctorWeeklySchedule

```prisma
id             String   @id @default(uuid()) @db.Uuid
clinicId       String   @map("clinic_id") @db.Uuid
doctorId       String   @map("doctor_id") @db.Uuid
weekday        Int
startLocalTime DateTime @map("start_local_time") @db.Time(0)
endLocalTime   DateTime @map("end_local_time") @db.Time(0)
isActive       Boolean  @default(true) @map("is_active")
clinic         Clinic   @relation(fields: [clinicId], references: [id], onDelete: Cascade)
doctor         Doctor   @relation(fields: [doctorId], references: [id], onDelete: Cascade)
@@index([clinicId, doctorId, weekday])
@@map("doctor_weekly_schedules")
```

### DoctorScheduleBreak

```prisma
id             String   @id @default(uuid()) @db.Uuid
clinicId       String   @map("clinic_id") @db.Uuid
doctorId       String   @map("doctor_id") @db.Uuid
weekday        Int
startLocalTime DateTime @map("start_local_time") @db.Time(0)
endLocalTime   DateTime @map("end_local_time") @db.Time(0)
clinic         Clinic   @relation(fields: [clinicId], references: [id], onDelete: Cascade)
doctor         Doctor   @relation(fields: [doctorId], references: [id], onDelete: Cascade)
@@index([clinicId, doctorId, weekday])
@@map("doctor_schedule_breaks")
```

### DoctorScheduleException

```prisma
id                   String                @id @default(uuid()) @db.Uuid
clinicId             String                @map("clinic_id") @db.Uuid
doctorId             String                @map("doctor_id") @db.Uuid
localDate            DateTime              @map("local_date") @db.Date
type                 ScheduleExceptionType
customStartLocalTime DateTime?             @map("custom_start_local_time") @db.Time(0)
customEndLocalTime   DateTime?             @map("custom_end_local_time") @db.Time(0)
reason               String?
clinic               Clinic                @relation(fields: [clinicId], references: [id], onDelete: Cascade)
doctor               Doctor                @relation(fields: [doctorId], references: [id], onDelete: Cascade)
@@unique([doctorId, localDate])
@@index([clinicId, localDate])
@@map("doctor_schedule_exceptions")
```

### Patient

```prisma
deletedAt     DateTime?      @map("deleted_at") @db.Timestamptz(3)
id            String         @id @default(uuid()) @db.Uuid
clinicId      String         @map("clinic_id") @db.Uuid
whatsappE164  String         @map("whatsapp_e164")
name          String?
email         String?
status        PatientStatus  @default(ACTIVE)
firstSeenAt   DateTime       @default(now()) @map("first_seen_at") @db.Timestamptz(3)
lastSeenAt    DateTime       @default(now()) @map("last_seen_at") @db.Timestamptz(3)
createdAt     DateTime       @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt     DateTime       @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic        Clinic         @relation(fields: [clinicId], references: [id], onDelete: Cascade)
appointments  Appointment[]
conversations Conversation[]
@@unique([clinicId, whatsappE164])
@@unique([clinicId, id])
@@index([clinicId, deletedAt])
@@map("patients")
```

### Appointment

```prisma
bookingMode        AppointmentBookingMode    @default(TIME_SLOT) @map("booking_mode")
tokenQueueEntry    TokenQueueEntry?
portalGrants       AppointmentPortalGrant[]
notifications      AppointmentNotification[]
id                 String                    @id @default(uuid()) @db.Uuid
clinicId           String                    @map("clinic_id") @db.Uuid
patientId          String                    @map("patient_id") @db.Uuid
doctorId           String                    @map("doctor_id") @db.Uuid
serviceId          String?                   @map("service_id") @db.Uuid
startAt            DateTime                  @map("start_at") @db.Timestamptz(3)
endAt              DateTime                  @map("end_at") @db.Timestamptz(3)
timezone           String
feeMinor           Int                       @map("fee_minor")
currency           String                    @db.Char(3)
status             AppointmentStatus         @default(CONFIRMED)
source             AppointmentSource
bookingReference   String                    @unique @map("booking_reference")
cancellationReason String?                   @map("cancellation_reason")
cancelledAt        DateTime?                 @map("cancelled_at") @db.Timestamptz(3)
createdByUserId    String?                   @map("created_by_user_id") @db.Uuid
createdAt          DateTime                  @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt          DateTime                  @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic             Clinic                    @relation(fields: [clinicId], references: [id], onDelete: Restrict)
patient            Patient                   @relation(fields: [patientId], references: [id], onDelete: Restrict)
doctor             Doctor                    @relation(fields: [doctorId], references: [id], onDelete: Restrict)
service            Service?                  @relation(fields: [serviceId], references: [id], onDelete: Restrict)
createdBy          User?                     @relation("AppointmentCreator", fields: [createdByUserId], references: [id], onDelete: SetNull)
events             AppointmentEvent[]
reminders          ReminderRecord[]
@@unique([clinicId, id])
@@index([clinicId, startAt])
@@index([doctorId, startAt])
@@index([patientId, startAt])
@@index([clinicId, status])
@@map("appointments")
```

### AppointmentEvent

```prisma
id            String               @id @default(uuid()) @db.Uuid
clinicId      String               @map("clinic_id") @db.Uuid
appointmentId String               @map("appointment_id") @db.Uuid
eventType     String               @map("event_type")
actorType     AppointmentActorType @map("actor_type")
actorUserId   String?              @map("actor_user_id") @db.Uuid
metadataJson  Json                 @default("{}") @map("metadata_json") @db.JsonB
createdAt     DateTime             @default(now()) @map("created_at") @db.Timestamptz(3)
clinic        Clinic               @relation(fields: [clinicId], references: [id], onDelete: Restrict)
appointment   Appointment          @relation(fields: [appointmentId], references: [id], onDelete: Cascade)
actorUser     User?                @relation(fields: [actorUserId], references: [id], onDelete: SetNull)
@@index([clinicId, appointmentId, createdAt])
@@map("appointment_events")
```

### Conversation

```prisma
id                    String             @id @default(uuid()) @db.Uuid
clinicId              String             @map("clinic_id") @db.Uuid
patientId             String             @map("patient_id") @db.Uuid
whatsappPhoneNumberId String             @map("whatsapp_phone_number_id")
mode                  ConversationMode   @default(BOT)
status                ConversationStatus @default(OPEN)
assignedUserId        String?            @map("assigned_user_id") @db.Uuid
takenOverByUserId     String?            @map("taken_over_by_user_id") @db.Uuid
takenOverAt           DateTime?          @map("taken_over_at") @db.Timestamptz(3)
botState              String             @default("IDLE") @map("bot_state")
botContextJson        Json               @default("{}") @map("bot_context_json") @db.JsonB
lastInboundAt         DateTime?          @map("last_inbound_at") @db.Timestamptz(3)
lastOutboundAt        DateTime?          @map("last_outbound_at") @db.Timestamptz(3)
lastMessageAt         DateTime?          @map("last_message_at") @db.Timestamptz(3)
unreadCount           Int                @default(0) @map("unread_count")
handoffRequestedAt    DateTime?          @map("handoff_requested_at") @db.Timestamptz(3)
createdAt             DateTime           @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt             DateTime           @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic                Clinic             @relation(fields: [clinicId], references: [id], onDelete: Cascade)
patient               Patient            @relation(fields: [patientId], references: [id], onDelete: Restrict)
assignedUser          User?              @relation("ConversationAssignee", fields: [assignedUserId], references: [id], onDelete: SetNull)
takenOverBy           User?              @relation("ConversationTakenOverBy", fields: [takenOverByUserId], references: [id], onDelete: SetNull)
messages              Message[]
@@unique([clinicId, patientId, whatsappPhoneNumberId])
@@unique([clinicId, id])
@@index([clinicId, mode, status, lastMessageAt])
@@index([clinicId, takenOverByUserId])
@@map("conversations")
```

### Message

```prisma
portalChallenges        AppointmentPortalVerificationChallenge[]
id                      String                                   @id @default(uuid()) @db.Uuid
clinicId                String                                   @map("clinic_id") @db.Uuid
conversationId          String                                   @map("conversation_id") @db.Uuid
providerMessageId       String?                                  @map("provider_message_id")
direction               MessageDirection
senderType              MessageSenderType                        @map("sender_type")
messageType             MessageType                              @map("message_type")
textBody                String?                                  @map("text_body")
structuredPayloadJson   Json?                                    @map("structured_payload_json") @db.JsonB
providerPayloadJson     Json?                                    @map("provider_payload_json") @db.JsonB
status                  MessageStatus
failureCode             String?                                  @map("failure_code")
failureMessage          String?                                  @map("failure_message")
outboundSendState       OutboundSendState                        @default(NOT_STARTED) @map("outbound_send_state")
outboundSendAttempts    Int                                      @default(0) @map("outbound_send_attempts")
outboundSendStartedAt   DateTime?                                @map("outbound_send_started_at") @db.Timestamptz(3)
sentByUserId            String?                                  @map("sent_by_user_id") @db.Uuid
createdAt               DateTime                                 @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt               DateTime                                 @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic                  Clinic                                   @relation(fields: [clinicId], references: [id], onDelete: Cascade)
conversation            Conversation                             @relation(fields: [conversationId], references: [id], onDelete: Cascade)
sentByUser              User?                                    @relation(fields: [sentByUserId], references: [id], onDelete: SetNull)
reminder                ReminderRecord?
appointmentNotification AppointmentNotification?
@@unique([clinicId, providerMessageId])
@@unique([clinicId, id])
@@index([clinicId, conversationId, createdAt])
@@index([clinicId, outboundSendState, updatedAt])
@@index([direction, status, outboundSendState, createdAt])
@@map("messages")
```

### AppointmentNotification

```prisma
id                    String                        @id @default(uuid()) @db.Uuid
clinicId              String                        @map("clinic_id") @db.Uuid
appointmentId         String                        @map("appointment_id") @db.Uuid
grantId               String?                       @map("grant_id") @db.Uuid
replacedGrantId       String?                       @map("replaced_grant_id") @db.Uuid
purpose               String
generation            Int                           @default(1)
status                AppointmentNotificationStatus @default(PENDING)
portalTokenCiphertext String                        @map("portal_token_ciphertext")
portalTokenKeyVersion Int                           @map("portal_token_key_version")
messageId             String?                       @unique @map("message_id") @db.Uuid
attempts              Int                           @default(0)
lastError             String?                       @map("last_error")
createdAt             DateTime                      @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt             DateTime                      @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic                Clinic                        @relation(fields: [clinicId], references: [id], onDelete: Cascade)
appointment           Appointment                   @relation(fields: [clinicId, appointmentId], references: [clinicId, id], onDelete: Cascade)
grant                 AppointmentPortalGrant?       @relation(fields: [clinicId, grantId], references: [clinicId, id], onDelete: Cascade)
message               Message?                      @relation(fields: [messageId], references: [id], onDelete: SetNull)
@@unique([clinicId, appointmentId, purpose, generation])
@@index([status, updatedAt])
@@index([clinicId, appointmentId, createdAt])
@@index([clinicId, grantId])
@@index([clinicId, replacedGrantId])
@@map("appointment_notifications")
```

### WebhookEvent

```prisma
id                   String                  @id @default(uuid()) @db.Uuid
clinicId             String                  @map("clinic_id") @db.Uuid
whatsappConnectionId String                  @map("whatsapp_connection_id") @db.Uuid
provider             String
eventKey             String                  @map("event_key")
payloadHash          String                  @map("payload_hash")
payloadJson          Json                    @map("payload_json") @db.JsonB
receivedAt           DateTime                @default(now()) @map("received_at") @db.Timestamptz(3)
processedAt          DateTime?               @map("processed_at") @db.Timestamptz(3)
processingStatus     WebhookProcessingStatus @default(RECEIVED) @map("processing_status")
retryCount           Int                     @default(0) @map("retry_count")
error                String?
clinic               Clinic                  @relation(fields: [clinicId], references: [id], onDelete: Restrict)
whatsappConnection   WhatsAppConnection      @relation(fields: [whatsappConnectionId], references: [id], onDelete: Restrict)
@@unique([provider, eventKey])
@@index([clinicId, receivedAt])
@@index([whatsappConnectionId, processingStatus, receivedAt])
@@index([processingStatus, receivedAt])
@@map("webhook_events")
```

### ReminderRecord

```prisma
id                String         @id @default(uuid()) @db.Uuid
clinicId          String         @map("clinic_id") @db.Uuid
appointmentId     String         @map("appointment_id") @db.Uuid
reminderType      String         @map("reminder_type")
scheduledFor      DateTime       @map("scheduled_for") @db.Timestamptz(3)
status            ReminderStatus @default(SCHEDULED)
providerMessageId String?        @map("provider_message_id")
messageId         String?        @unique @map("message_id") @db.Uuid
attempts          Int            @default(0)
lastError         String?        @map("last_error")
createdAt         DateTime       @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt         DateTime       @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic            Clinic         @relation(fields: [clinicId], references: [id], onDelete: Cascade)
appointment       Appointment    @relation(fields: [appointmentId], references: [id], onDelete: Cascade)
message           Message?       @relation(fields: [messageId], references: [id], onDelete: SetNull)
@@unique([appointmentId, reminderType, scheduledFor])
@@index([clinicId, status, scheduledFor])
@@map("reminder_records")
```

### MessageTemplate

```prisma
id                   String                    @id @default(uuid()) @db.Uuid
clinicId             String                    @map("clinic_id") @db.Uuid
blueprintId          String?                   @map("blueprint_id") @db.Uuid
provider             String
providerTemplateName String                    @map("provider_template_name")
languageCode         String                    @map("language_code")
purpose              String
category             String?
approvalStatus       TemplateApprovalStatus    @default(UNKNOWN) @map("approval_status")
componentsJson       Json                      @map("components_json") @db.JsonB
parameterMappingJson Json                      @default("[]") @map("parameter_mapping_json") @db.JsonB
isActive             Boolean                   @default(true) @map("is_active")
createdAt            DateTime                  @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt            DateTime                  @updatedAt @map("updated_at") @db.Timestamptz(3)
clinic               Clinic                    @relation(fields: [clinicId], references: [id], onDelete: Cascade)
blueprint            MessageTemplateBlueprint? @relation(fields: [blueprintId], references: [id], onDelete: SetNull)
@@unique([clinicId, provider, providerTemplateName, languageCode])
@@index([blueprintId])
@@map("message_templates")
```

### MessageTemplateBlueprint

```prisma
id                   String            @id @default(uuid()) @db.Uuid
code                 String            @unique
title                String
description          String
languageCode         String            @map("language_code")
languageLabel        String            @map("language_label")
purpose              String
category             String            @default("UTILITY")
providerTemplateName String            @map("provider_template_name")
bodyText             String            @map("body_text")
footerText           String?           @map("footer_text")
exampleValuesJson    Json              @default("[]") @map("example_values_json") @db.JsonB
parameterMappingJson Json              @default("[]") @map("parameter_mapping_json") @db.JsonB
sortOrder            Int               @default(0) @map("sort_order")
isActive             Boolean           @default(true) @map("is_active")
createdAt            DateTime          @default(now()) @map("created_at") @db.Timestamptz(3)
updatedAt            DateTime          @updatedAt @map("updated_at") @db.Timestamptz(3)
messageTemplates     MessageTemplate[]
@@index([purpose, isActive, sortOrder])
@@map("message_template_blueprints")
```

### AuditLog

```prisma
id              String   @id @default(uuid()) @db.Uuid
clinicId        String?  @map("clinic_id") @db.Uuid
deletedClinicId String?  @map("deleted_clinic_id") @db.Uuid
actorUserId     String?  @map("actor_user_id") @db.Uuid
actorType       String   @map("actor_type")
action          String
entityType      String   @map("entity_type")
entityId        String?  @map("entity_id") @db.Uuid
beforeJson      Json?    @map("before_json") @db.JsonB
afterJson       Json?    @map("after_json") @db.JsonB
requestId       String   @map("request_id")
ipAddress       String?  @map("ip_address") @db.Inet
createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
clinic          Clinic?  @relation(fields: [clinicId], references: [id], onDelete: SetNull)
actorUser       User?    @relation(fields: [actorUserId], references: [id], onDelete: SetNull)
@@index([clinicId, createdAt])
@@index([clinicId, entityType, entityId])
@@map("audit_logs")
```

### PurgedMessageReference

```prisma
clinicId          String  @map("clinic_id") @db.Uuid
messageId         String  @map("message_id") @db.Uuid
providerMessageId String? @map("provider_message_id")
clinic            Clinic  @relation(fields: [clinicId], references: [id], onDelete: Cascade)
@@id([clinicId, messageId])
@@unique([clinicId, providerMessageId])
@@map("purged_message_references")
```
