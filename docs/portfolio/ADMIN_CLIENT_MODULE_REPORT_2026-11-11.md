# Har module ka admin aur client review

Review date 11 November 2026. Branch codex/admin-client-audit-20261111. Reviewed application ef0fc00 and earlier audit 1b9676c.

## Report ko kaise padhein

Admin ka matlab platform provider hai. Client ka matlab subscribing business owner hai. Customer ka matlab us business ko WhatsApp karne wala person hai. In teen roles ke permissions aur journeys alag hain.

Source-reviewed means implementation inspect hui hai. Runtime-checked means explicitly mentioned local check hua hai. Pending means proof abhi nahi hai. Source-reviewed ko production pass nahi maana gaya hai.

User ke PostgreSQL + Next.js direction ko current target maana hai. Nest API backend hai. Older Firebase-first scope aur legacy clinic modules historical compatibility ke liye retained hain. Product documents mein older checkpoints current completion evidence nahi hain.

## Overall judgement

Local preview admin login, business listing aur owner profile access tak usable hai. Paying-client launch abhi ready nahi hai. Onboarding, recovery, generic business plan presentation, mutation audit coverage aur operational acceptance mein gaps hain. Real email aur separate-number WhatsApp pilot configuration pending hai.

Fresh checks in this review found API readiness HTTP 200, running API/admin containers and healthy PostgreSQL/Redis. QUEUE_WORKERS_ENABLED is false. Earlier verified admin login and owner login are historical evidence from this same app version. This report did not rerun those credentialed journeys or execute browser automation, suites, billing mutations or real messages.

## Module coverage

### M01 — Authentication, sessions and login

**Admin.** Platform owner signs in through the shared login screen. One-time bootstrap creates the first platform owner. Its setup token was removed after the local account was created.

**Client.** Existing owner signs in with email/password. New self-registration must complete verification before normal owner access.

**Evidence.** AuthController, AuthService, OwnerActivationService and PlatformService implement these paths. Prior local login checks passed. Session expiry, refresh races, logout across devices and browser behavior remain unverified in this report.

**Problem.** F01 below identifies platform password recovery exclusion.

**Acceptance.** Exercise valid/invalid credentials, pending verification, refresh expiry, logout, disabled user and foreign-tenant selection through normal browser entry points.

Sources — apps/api/src/auth/auth.controller.ts, auth.service.ts, owner-activation.service.ts and apps/api/src/platform/platform.service.ts.

### M02 — Registration, verification and mail

**Admin.** Provider creation returns whether the owner's activation email was sent and supports resend/email correction.

**Client.** Create an account accepts name/email, sends a verification link, then the owner creates a password. Signup UI returns to sign-in after the request.

**Problem.** F02 records that self-signup discards a failed mail-delivery result. The local mail sender is unconfigured, so onboarding cannot finish through real mail here.

**Acceptance.** Test duplicate signup, expired/used links, mail failure, resend throttling, typo correction and recovery without exposing whether arbitrary email addresses exist.

Sources — apps/api/src/auth/owner-activation.service.ts, apps/api/src/mail/mail.service.ts, resend-mail.provider.ts, apps/admin/components/clinic-workspace.tsx register handler.

### M03 — Business creation and account ownership

**Admin.** Add business collects business name, owner identity, timezone and currency, and creates the account and tenant together.

**Client.** Verified self-signup users can create one workspace. The service locks the user and refuses an existing membership.

**Problems.** Existing registered users cannot be provisioned by the admin path, duplicate business names collide, and Hindi-only names generate an invalid slug. These are F03–F05.

**Acceptance.** Verify self-create/admin-create races, retries after timeouts, one-email ownership, multilingual names and two unrelated same-name businesses. A retry should help the user find the already-created workspace.

Sources — apps/api/src/portfolio/portfolio-workspace.service.ts, apps/api/src/platform/platform.service.ts provisionClinic, apps/admin/components/platform-workspace.tsx, apps/admin/lib/clinic-form-options.ts.

### M04 — Business directory and lifecycle

**Admin.** List/search businesses, review their owner and connection, change active status and open a workspace.

**Client.** Access depends on active tenant membership and business status.

**Findings.** F06 covers clinic terminology. Suspended-business support access is a product decision Q01. The admin list currently loads all nondeleted businesses with owner/connection relations without pagination, a scale concern rather than a measured performance failure.

**Acceptance.** Verify suspension while sessions are open, reopening after reactivation, deleted records, search and large lists.

Sources — apps/api/src/platform/platform.service.ts listClinics, apps/admin/components/platform-workspace.tsx, apps/api/src/tenancy/clinic-context.guard.ts.

### M05 — Admin support access

**Admin.** Can inspect an active business as read-only support. The guard rejects non-GET/HEAD business workspace requests. Provider provisioning, plans and provider Meta setup remain separate admin operations.

**Client.** Profile, calendar and messages remain owner-controlled.

**Assessment.** Server-side restrictions are present. A disabled UI button alone is not the authorization mechanism. No complete route-by-route attack test was executed.

**Acceptance.** With admin support context, GETs succeed and direct PATCH/POST attempts fail. Verify settings, notes, meeting decisions, outgoing messages, legacy routes and operational replay.

Sources — apps/api/src/tenancy/clinic-context.guard.ts, apps/api/src/entitlements/feature-entitlement.guard.ts, apps/admin/components/clinic-workspace.tsx.

### M06 — Plans and feature catalogue

**Admin.** Can manage plans, included features, prices and limits.

**Client.** Features are derived from the assigned entitlement rather than client-supplied flags.

**Problem.** F07 records product mismatch. The plan editor exposes doctor/receptionist limits, doctor availability and clinic token-queue descriptions. These do not explain the single-owner product the provider is selling.

**Acceptance.** Define a portfolio-specific sellable feature set and verify actual business routes obey it. Preserve legacy plan behavior where still needed.

Sources — apps/admin/components/platform-plans-workspace.tsx, apps/api/src/plans/plan.service.ts, apps/api/src/platform/platform-plans.controller.ts.

### M07 — Subscriptions and expiry

**Admin.** Assigns or updates a plan with start/end dates, status, agreed price and overrides.

**Client.** A new workspace does not automatically receive paid access. An active subscription is needed for features that require one.

**Evidence.** Subscription writes lock the tenant, validate dates/plan status and reconcile asynchronous work. This source review does not prove expiry or downgrade behavior in running queues.

**Acceptance.** Cover no subscription, future start, expiry boundary, suspension, renewal, downgrade while messages are queued and restoring access. Explain required provider action clearly to a new owner.

Sources — apps/api/src/subscriptions/subscription.service.ts, apps/api/src/entitlements/entitlement.service.ts, apps/admin/components/platform-billing-workspace.tsx.

### M08 — Billing and payments

**Admin.** Records offline payments, filters payment history and links payments to a subscription. Creation checks currency and uses a tenant-scoped idempotency key.

**Client.** This implementation should be described as provider-managed subscription billing. The reviewed routes do not establish an online checkout, automatic collection, refund or customer receipt portal.

**Assessment.** Manual accounting is suitable if that is the commercial operating model. It does not prove money was collected. Payment recording and subscription activation are distinct operations.

**Acceptance.** Repeat the same payment key, retry with changed amount, select a foreign subscription, use a wrong currency and verify audit history. Decide correction/refund procedures before operational use.

Sources — apps/api/src/payments/payment.service.ts, apps/api/src/platform/platform-payments.controller.ts, apps/admin/components/platform-billing-workspace.tsx.

### M09 — Owner dashboard

**Admin.** Can inspect business overview under read-only support.

**Client.** Sees upcoming meetings, pending requests and inquiry counts. Summary counts use the owner's timezone and bounded queries.

**Assessment.** Source implementation exists. Empty, loading and error UI are present in the dashboard components, but their accessibility and multi-device behavior were not demonstrated here.

**Acceptance.** Compare counts to persisted records around midnight and DST, verify refresh after a decision and ensure inquiry actions stay disabled for admin support.

Sources — apps/api/src/portfolio/portfolio-owner-summary.service.ts, apps/admin/components/portfolio/portfolio-dashboard.tsx.

### M10 — Business profile

**Admin.** Reads identity/contact details through support.

**Client.** Edits business identity, public contacts, timezone, description and address. Changes are tenant-scoped and audited.

**Evidence.** Profile writes use a transaction. Timezone changes have future-meeting safeguards. Earlier owner profile read passed locally.

**Acceptance.** Clear optional fields, submit invalid URLs/email/timezones, save concurrent partial edits and verify customer-visible text. Confirm unsaved-change protection in the browser.

Sources — apps/api/src/portfolio/portfolio-profile.service.ts, apps/admin/components/settings/settings-business-details.tsx.

### M11 — Setup readiness and activation

**Admin.** Can arrange provider setup and inspect readiness.

**Client.** Explicitly activates business replies after connection readiness. Profile edits do not silently activate automation.

**Evidence.** Activation checks for future legacy appointments and a connected, ready WhatsApp connection before persisting portfolio mode.

**Gap.** Full profile → calendar → WhatsApp → test → activate onboarding still needs a browser demonstration. Saving settings is not proof of a successful customer test.

**Acceptance.** Partial Meta setup, missing callback evidence and existing future legacy appointments must prevent activation with actionable messages.

Sources — apps/api/src/portfolio/portfolio-profile.service.ts activate, packages/whatsapp/src/connection-readiness.ts, apps/admin/components/settings/settings-whatsapp.tsx.

### M12 — FAQs, custom questions and menu

**Admin.** Inspects saved business answers in support mode.

**Client.** Configures welcome/fallback text, questions, aliases, answers and menu ordering. Writes are owner-validated and audited.

**Customer.** Gets deterministic configured answers or fallback/handoff. Natural-language variations work only where configured matching supports them.

**Acceptance.** Test alias collisions, mixed case/punctuation, multilingual text, disabled items, reordering and unknown questions. Do not promise arbitrary conversational understanding.

Sources — apps/api/src/portfolio/portfolio-assistant.service.ts, apps/api/src/automation/portfolio-automation.service.ts, apps/admin/components/settings/settings-business-assistant.tsx.

### M13 — Availability and meeting types

**Admin.** Reads owner calendar policy.

**Client.** Configures meeting types, hours, breaks, closed dates, buffers, minimum notice, booking horizon and approval/inquiry-only modes.

**Problems.** F08 records blanket refusal to save any policy change when a future confirmed meeting exists. F09 records missing audit attribution for booking-policy mutation.

**Acceptance.** Safely permit changes that preserve existing commitments. Test DST, breaks, midnight boundaries, timezone change and repeated identical saves.

Sources — apps/api/src/portfolio/portfolio-booking.service.ts, apps/admin/components/settings/settings-business-booking.tsx.

### M14 — Meeting requests and owner calendar

**Admin.** Can review meetings but cannot decide them through support context.

**Client.** Approves/rejects/cancels requests and reschedules eligible meetings. Notifications expose their state.

**Evidence.** Approval rechecks policy, duration, availability and overlap under a tenant lock. The service handles database exclusion conflicts. Source evidence is not a passed concurrent-booking test.

**Acceptance.** Two customers compete for one interval, two approval requests race, a policy changes before approval, and the same decision is retried. Verify customer copy distinguishes pending and confirmed.

Sources — apps/api/src/portfolio/portfolio-meetings.service.ts, portfolio-meetings.controller.ts, packages/database/prisma/migrations, apps/admin/components/portfolio/portfolio-owner-workspace.tsx.

### M15 — Customer booking lookup, cancellation and rescheduling

**Admin.** Investigates customer outcomes through the business workspace.

**Client.** Receives booking changes and handles approval-mode handoffs.

**Customer.** Can inspect own bookings, explicitly confirm cancellation or choose a replacement through the WhatsApp conversation.

**Evidence.** Automation uses conversation contact identity and routes mutations through transaction-aware meeting services.

**Acceptance.** Foreign contact and tenant IDs fail, stale selections fail safely, failed replacement preserves the original booking, duplicate messages do not create duplicate transitions, HUMAN mode pauses automation.

Sources — apps/api/src/automation/portfolio-automation.service.ts, apps/api/src/portfolio/portfolio-meetings.service.ts.

### M16 — Inquiries and lead management

**Admin.** Views inquiries and private notes through read-only support.

**Client.** Lists/filter leads, opens the originating conversation, changes status and notes.

**Customer.** Can inquire independently of booking. Guided intake stores the inquiry against the existing inbound event.

**Problems.** F09 covers missing audit for owner status/note edits. Q02 covers differences between the documented lead states and implemented NEW/FOLLOW_UP/WON/LOST. Detail history retrieves the latest 100 events without a history cursor, so it should not be described as unlimited visible history.

**Acceptance.** Duplicate inbound, closed-case reopening, out-of-order messages, status races and more than 100 events. Ensure private notes never enter customer replies.

Sources — apps/api/src/portfolio/portfolio-inquiry.service.ts, portfolio-inquiry.controller.ts, apps/admin/components/portfolio/portfolio-dashboard.tsx.

### M17 — Inbox, handoff and live updates

**Admin.** Can view threads and delivery evidence, with send/actions disabled in support mode.

**Client.** Opens conversations, takes over, replies under messaging policy and returns to automation where supported.

**Customer.** Human takeover stops bot replies. Incoming messages still need durable persistence.

**Evidence.** Existing conversations service and Redis-backed live events are reused. No cross-tenant event-stream test or reconnect browser journey was run here.

**Acceptance.** Reconnect after a network interruption, switch businesses with a stream open, race takeover against inbound messages, and distinguish queued/accepted/delivered/read/failed.

Sources — apps/api/src/conversations/conversations.service.ts, apps/api/src/live-events/conversation-live-events.service.ts, apps/admin/components/inbox-workspace-v2.tsx.

### M18 — Meta connection and credentials

**Admin.** Starts provider setup for a selected business.

**Client.** Can start the same Embedded Signup service using owner authorization and their own number.

**Evidence.** Signup has expiring state, encrypted credentials, registration/subscription steps and connection readiness. A separate number was explicitly selected for this application.

**Blocker.** Current local Meta app configuration is absent. No new live signup or number verification was performed.

**Acceptance.** Wrong/expired/reused state, cancelled signup, partial provider failure, reconnect to a different WABA, credential rotation and callback verification. Never infer connected status from merely receiving a code.

Sources — apps/api/src/platform/platform.service.ts, business-whatsapp-signup.controller.ts, apps/api/src/whatsapp/connection/whatsapp-connection.service.ts.

### M19 — Templates and the 24-hour follow-up

**Admin.** Oversees provider setup and template readiness.

**Client.** Syncs actual approved templates and assigns business purposes. Can follow up on an open inquiry outside the service window with an eligible template and explicit consent confirmation.

**Customer.** A reply reopens the ordinary service window according to the existing policy.

**Evidence.** Business follow-up is body-only, static and utility-category, requires HUMAN mode and rechecks eligibility through the sender. Template approval is not locally fabricated.

**Acceptance.** Revoked approval, changed WABA, language mismatch, missing consent, already-followed-up inquiry, closed inquiry and inbound reply arriving before dispatch. Real approval/delivery still requires the pilot.

Sources — apps/api/src/whatsapp/templates/message-template.service.ts, apps/api/src/conversations/conversations.service.ts, apps/api/src/whatsapp/outbound/outbound-message-processor.service.ts.

### M20 — Webhook ingestion and inbound processing

**Admin.** Needs failure visibility and replay procedures.

**Client.** Expects incoming messages to survive duplicate callbacks and restarts.

**Evidence.** Ingestion verifies the raw-body signature, persists webhook events and enqueues through the established queue. Business processing reuses tenant resolution and existing conversation handling.

**Blocker.** Local workers are disabled. HTTP health does not establish that queued inbound is processed.

**Acceptance.** Invalid signatures, unknown numbers, identical retries, reordered status callbacks, Redis interruption and worker restart. Verify one durable customer outcome per provider event.

Sources — apps/api/src/whatsapp/webhooks/webhook-ingestion.service.ts, apps/api/src/whatsapp/processing/webhook-event-processor.service.ts.

### M21 — Outbound delivery and recovery

**Admin.** Investigates queued, failed and ambiguous sends and performs authorized recovery.

**Client.** Needs truthful send status and actionable failures.

**Evidence.** Existing outbound staging, dispatcher, processor and policy services remain the sending path. Operational replay routes exist.

**Gap.** Platform read-only support blocks tenant POST replay routes. If provider-led replay is expected, define a narrowly authorized audited operation rather than silently widening support permissions.

**Acceptance.** Provider timeout after acceptance, queue retry, duplicate claim, expired session, revoked credentials and status reconciliation. A queue acknowledgement must not be displayed as delivery.

Sources — apps/api/src/whatsapp/outbound, apps/api/src/operations/operations.controller.ts and operations.service.ts.

### M22 — Reminders and meeting notices

**Admin.** Inspects notification state and investigates delivery failures.

**Client.** Sees status notices and appropriate reminders. Cancelling or replacing meetings must invalidate old reminders.

**Evidence.** Portfolio notice persistence and reconciliation link to an existing message identity. Code uses locks around notice preparation and meeting changes.

**Blocker.** Disabled workers and absent live template configuration prevent local end-to-end delivery acceptance.

**Acceptance.** 24-hour and 1-hour timing, late confirmation, cancellation during dispatch, reschedule during claim, restart after staging and expired plan/session at send time.

Sources — apps/api/src/portfolio/portfolio-meeting-notification.service.ts, portfolio-meeting-outbox.ts, portfolio-reminder-policy.ts, apps/api/src/whatsapp/outbound/outbound-message-processor.service.ts.

### M23 — Audit, analytics and reporting

**Admin.** Needs evidence of who changed client data, subscription access and operational state.

**Client.** Gets portfolio dashboard summary, but the inherited Reports and Analytics controllers are marked LegacyClinicOnly.

**Problems.** F09 records missing owner mutation audit coverage. Existing legacy audit/export endpoints therefore must not be advertised as available portfolio reporting.

**Acceptance.** Each material owner/admin mutation should have actor, tenant, before/after and timestamp recorded in the same transaction. Decide a business-facing audit reader/export scope.

Sources — apps/api/src/audit/audit.service.ts, apps/api/src/plans/platform-audit.service.ts, apps/api/src/reports/reports.controller.ts, apps/api/src/analytics/analytics.controller.ts.

### M24 — Deletion, retention and data lifecycle

**Admin.** Existing platform deletion flows and retention operations require distinct permissions and review.

**Client.** Needs a clear account/business closure and data-retention policy. Existing legacy record deletion should not be assumed to support portfolio inquiries/meetings.

**Evidence.** Record-deletion services dispatch by resource and permission. Payload retention has a dedicated service. No destructive action was executed.

**Acceptance.** Inventory supported resources, foreign-tenant denial, active-record dependencies, archive/restore, audit retention and verified backup restore before offering customer deletion guarantees.

Sources — apps/api/src/record-deletion/record-deletion.controller.ts, record-deletion.service.ts, apps/api/src/operations/payload-retention.service.ts.

### M25 — Security, authorization and tenant isolation

**Admin.** Has intentional platform-wide access, with business-support write restrictions.

**Client.** Tenant header is checked against authenticated membership. Business tenants reject staff roles and legacy-only routes.

**Evidence.** Guards implement these boundaries. Zod schemas validate many mutation inputs, and credentials are encrypted through the existing Meta path.

**Acceptance.** Execute a route inventory with owner A, owner B, platform admin, expired token and suspended business. Include SSE streams, search, templates, exports, replay and deletion. No security-complete claim follows from static guards alone.

Sources — apps/api/src/tenancy, apps/api/src/auth, apps/api/src/entitlements, packages/contracts, packages/security.

### M26 — Responsive UI, accessibility and errors

**Admin.** Directory, plans and billing need clear business terminology and error recovery.

**Client.** Dashboard, inbox, calendar and settings need keyboard, mobile, loading, empty, stale-session and unsaved-form behavior.

**Evidence.** Components contain loading/error/disabled states. This audit inspected code, not rendered desktop/mobile journeys.

**Acceptance.** Keyboard-only navigation, focus after dialogs, screen-reader labels, narrow viewport overflow, slow network, failed save/retry, session expiry and unsaved-change navigation.

Sources — apps/admin/components/clinic-workspace.tsx, platform-workspace.tsx, platform-plans-workspace.tsx, platform-billing-workspace.tsx, portfolio and settings components.

### M27 — Deployment, database, health and CI

**Admin/operator.** Runs Next.js, Nest API, PostgreSQL, Redis and workers with shared schema/configuration.

**Client.** Needs reliable login and predictable persistence during restart and releases.

**Evidence.** Local readiness returned 200 and PostgreSQL/Redis were healthy during this review. Prior app build and 42-migration deployment evidence is recorded in IMPLEMENTATION_STATUS. Workers remain disabled.

**Gap.** CI configuration exists, but the codex branch push pattern is not included in main CI push triggers. A push is not a passing CI run. No workflow was manually triggered for this report.

**Acceptance.** Same-commit lint/typecheck/build/unit/integration/browser results, restore rehearsal, queue restart/recovery, TLS/cookie configuration, logging redaction and a real pilot.

Sources — infra/deployment, packages/database/prisma, apps/api/src/health, apps/api/src/worker.ts, .github/workflows/ci.yml.

### M28 — Retained legacy modules and Firebase

Clinic, doctors, doctor self-service, patients, services/catalog, schedules, availability, appointments, token queue, team, patient portal, legacy reminders and Firebase are retained compatibility areas. The business product is not intended to expose their multi-resource workflows.

**Admin.** Legacy plan/template terminology must not accidentally sell those workflows as portfolio capabilities.

**Client.** Direct URLs/API calls must follow the same product boundary as navigation.

**Evidence and limit.** LegacyClinicOnly is present on inherited Reports/Analytics and several legacy controllers. This report does not certify every legacy module or Firebase regression. They need boundary and compatibility tests whenever shared authentication, guards or provider code changes.

**Acceptance.** Business tenants are denied incompatible routes, genuine legacy tenants retain prior behavior, and no original Receptionio files are altered.

Sources — apps/api/src/tenancy/legacy-clinic-only.decorator.ts, apps/api/src/tenancy/clinic-context.guard.ts, retained domain directories under apps/api/src, docs/portfolio/PRODUCT_SCOPE.md.

## Confirmed defect register

| ID  | Priority | Confirmed condition                                                    | Practical consequence                                                                                  | Required correction                                          |
| --- | -------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| F01 | P1       | Bootstrap admin fails password-reset eligibility                       | Admin cannot use the normal recovery flow                                                              | Add secured platform recovery with identity verification     |
| F02 | P1       | Signup discards FAILED delivery result                                 | Client waits for an email that was not sent                                                            | Truthful, enumeration-safe failure and retry UI              |
| F03 | P1       | Provider always creates a new User                                     | Existing self-registered client cannot be provisioned                                                  | Lock and link eligible unassigned accounts                   |
| F04 | P1       | Provider slug derived solely from name is unique                       | Unrelated same-name businesses conflict                                                                | Server-generated collision-resistant identity                |
| F05 | P1       | Slug helper removes all Devanagari characters                          | Hindi-only business name fails onboarding                                                              | Unicode-friendly names with independent identity             |
| F06 | P2       | Portfolio platform list/navigation says Clinics                        | Generic business positioning is confusing                                                              | Portfolio-specific terminology throughout                    |
| F07 | P1       | Plan editor markets staff/doctor features                              | Admin cannot confidently describe a one-owner package                                                  | Portfolio plan presentation and verified entitlement mapping |
| F08 | P1       | Booking policy PUT rejects all edits with any future confirmed meeting | Busy owner cannot add a holiday or change future availability without cancelling/rescheduling bookings | Validate actual conflicts and preserve existing reservations |
| F09 | P1       | Inquiry updates and booking-policy writes lack actor/audit calls       | No accountable history for important owner changes                                                     | Actor propagation and transactionally recorded audit events  |

F01–F06 have reproduction details in ADMIN_CLIENT_AUDIT_2026-11-11.md. F07 is directly visible in platform-plans-workspace.tsx plan descriptions and doctor/receptionist inputs. F08 follows PortfolioBookingService.put's unconditional future-meeting check. F09 follows PortfolioInquiryController.update/PortfolioInquiryService.update and PortfolioBookingController.put/PortfolioBookingService.put, which do not accept actorUserId or call AuditService. Profile and FAQ paths demonstrate the existing audited pattern that can be reused.

No P0 exploit or data-loss incident was demonstrated. This is not evidence that none exists.

## Product questions for the provider

- Q01 — Should platform support inspect suspended businesses without reactivating them?
- Q02 — Should lead stages remain NEW/FOLLOW_UP/WON/LOST, or match the older scope's NEW/CONTACTED/QUALIFIED/CLOSED?
- Q03 — Is manual payment recording the intended V1 commercial process, and who handles payment corrections/refunds?
- Q04 — Should the provider be allowed to replay failed delivery jobs, and which explicit audited permissions should authorize that operation?
- Q05 — What business-facing plan features and limits should the provider sell? Existing clinic staff limits do not answer this.

These are unresolved choices, not invented implementation requirements. They do not block recording or prioritizing the confirmed defects.

## Admin journey acceptance checklist

1. Bootstrap/login/recover the platform account.
2. Create two unrelated businesses with equal names and distinct owner emails.
3. Provision for an already-registered but unassigned client.
4. Inspect verification failure, resend and corrected email.
5. Assign a suitable plan and record a payment without implying automatic payment capture.
6. Inspect owner workspace without mutating owner data.
7. Suspend/reactivate and verify session/queue behavior.
8. Investigate failure, audit, retention and approved recovery.
9. Confirm portfolio terminology and mobile/keyboard operation.

## Client and customer journey acceptance checklist

1. Signup, receive verification, set password and sign in.
2. Create exactly one business, configure profile/timezone and understand plan status.
3. Save availability and FAQs, including Hindi business names and text.
4. Connect the separately chosen WhatsApp number and explicitly activate.
5. Customer gets configured answers, fallback and human handoff.
6. Inquiry persists once and owner can follow up with consent-aware templates.
7. Customer books, cancels and reschedules without cross-contact access or overlap.
8. Owner approves/rejects and sees truthful notification outcomes.
9. Reminders survive restart and stop after cancellation.
10. Recovery, expiry, mobile navigation and error retry are demonstrated.

## Delivery and verification limits

This is a module-by-module source and local-configuration report. It covers the portfolio product plus shared infrastructure and identifies the retained legacy boundary. It does not claim every source line, browser screen, external service or race has been executed. Full suites, live mail, Meta pilot, billing mutation tests and destructive restore/deletion exercises were not run during this reporting task. Findings are documented for remediation, not fixed by this report.
