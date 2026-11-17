# WhatsApp Portfolio release checklist

## Code written on feature/portfolio-release-hardening

| Work package                 | Static implementation evidence                                                                                                                                                                                         | Verification                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| P-001 product boundary       | Generic business navigation and explicitly activated PostgreSQL tenants. Tenant-facing clinic controllers return 404 for activated business tenants. The PostgreSQL clinic paths are retained.                         | Pending                                                        |
| P-002 profile and activation | Owner-only profile and explicit audited activation. Opening the workspace and saving FAQs do not switch routing. An additive migration preserves the previous profile/calendar routing predicate for existing tenants. | Pending                                                        |
| P-003 meetings               | Tenant calendar, approval and instant modes, UTC slots, overlap constraint, revalidated approval and transactional rescheduling. Local clock transitions cannot produce misleading slots.                              | Pending                                                        |
| P-004 deterministic WhatsApp | Existing signed webhook and outbound worker, configurable answers and aliases, help fallback, handoff, and stable booking selections.                                                                                  | Pending                                                        |
| P-005 inquiries              | Tenant-scoped inbound event history, lead status, private notes and link to the originating inbox conversation.                                                                                                        | Pending                                                        |
| P-006 workspace              | Dashboard, Inbox, Calendar and Settings, with upcoming/history controls and owner-managed profile, FAQ order, availability and template assignment.                                                                    | Responsive and accessibility acceptance pending                |
| P-007 notices                | Durable, tenant-scoped status notices and reminders reuse the existing message identity. Worker validates meeting state, entitlement, template approval and the 24-hour window.                                        | Queue recovery, provider delivery and crash acceptance pending |
| P-008 release                | Regression cases written and manual gates below recorded.                                                                                                                                                              | Open                                                           |

The local Docker build, onboarding migration, and basic owner API checks passed on
`ef0fc00`. See [the implementation status](IMPLEMENTATION_STATUS.md#local-docker-verification--2026-11-11)
for the exact checks. Package and pilot acceptance remain open.

## P0/P1 findings fixed in code

| Priority | Affected source                                                                                                                       | Root cause and change                                                                                                                                                                                                                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0       | `20261110170000_portfolio_activation/migration.sql`, `business-profile.ts`                                                            | The original database category check rejected valid values such as AGENCY and RETAIL. The follow-up migration widens the check to match the business contract and existing rows are retained.                                                                                                                                                   |
| P0       | `portfolio-profile.service.ts`, `portfolio-assistant.service.ts`, `clinic-context.guard.ts`, business settings and legacy controllers | Opening the workspace or saving draft data could switch an existing tenant to business routing. Explicit owner activation now changes the persisted tenant mode under a lock and audit. Activated businesses are denied tenant-facing clinic routes.                                                                                            |
| P0       | `portfolio-meeting-notification.service.ts`, `portfolio-meeting-outbox.ts`, `outbound-message-processor.service.ts`                   | A notice could be staged or claimed concurrently with cancellation. The tenant lock now serializes transitions with stage and claim. The worker also rechecks reminder eligibility and entitlement before claiming.                                                                                                                             |
| P0       | `webhook-event-processor.service.ts`, `outbound-message-processor.service.ts`                                                         | Delayed events could start an automation whose reply was outside the customer-service window, and queued replies could outlive the window. Expired inbound remains in the inbox and inquiry history, and the sender enforces the existing policy at dispatch.                                                                                   |
| P0       | `webhook-event-processor.service.ts`, `outbound-message-processor.service.ts`                                                         | Inbound booking/inquiry writes could lock the tenant after contact rows while staging did the opposite. Inbound takes the tenant lock first. Provider status callbacks lock and reread the correlated message before applying status. Failure and retry exhaustion use compare-and-set on unsent state.                                         |
| P0       | `portfolio-automation.service.ts`, `portfolio-meetings.service.ts`                                                                    | Numbered commands could interrupt booking and refreshed availability could silently move a selection. Each prompt persists the presented IDs/UTC times, and booking revalidates the chosen time transactionally. Approval rejects a removed or changed meeting type and recalculates current buffers.                                           |
| P0       | `message-template.service.ts`, `whatsapp-connection.service.ts`, `outbound-message-processor.service.ts`                              | Business purposes and mappings could not be assigned through the API, and old template or credential evidence could survive connection changes. The owner can sync and assign approved business utility templates. WABA changes invalidate old approvals, stale syncs cannot write, and the worker checks the assigned template before sending. |
| P1       | `portfolio-meeting-notification.service.ts`, `portfolio-reminder-policy.ts`, `portfolio-owner-workspace.tsx`                          | Fixed-size backfill repeatedly scanned the same meetings, unresolved notices could consume the dispatch batch, and accepted/queued outcomes were conflated. Backfill selects meetings missing eligible notices, retry work is deferred, and the calendar distinguishes scheduled, queued, accepted, failed and uncertain states.                |
| P1       | `portfolio-meetings.service.ts`, `portfolio-meeting-calendar.tsx`, `portfolio-owner-workspace.tsx`                                    | Old meetings could occupy the entire calendar limit, the owner could not replace a booking, and repeated wall times were ambiguous. Upcoming/history views, atomic replacement and numeric time offsets address these cases.                                                                                                                    |
| P1       | `portfolio-whatsapp-menu.ts`, `settings-business-assistant.tsx`, `portfolio-inquiry.service.ts`, `portfolio-dashboard.tsx`            | Tied FAQ aliases could select an arbitrary answer. Ambiguous matches now fall back. Owners can reorder FAQs and manage inquiry status, history and notes from the dashboard.                                                                                                                                                                    |

## Follow-up on customer and inquiry workflows

- Customer booking mutations use the WhatsApp contact from the verified,
  tenant-scoped conversation and require explicit confirmation. The previous
  booking is retired only after replacement validation. Unit and database
  integration cases cover the prompts, wrong-contact and wrong-tenant denial,
  and a caught validation error leaving the original booking intact.
- Guided intake binds the completed form to the persisted provider event.
  The owner sees inbox handoff, paginated leads, and an in-app new inquiry
  alert that refreshes once a minute while the workspace is visible.

## Owner onboarding and inquiry follow-up

- A business owner can register with an email address, use the existing
  verification link to set a password, then create one workspace with explicit
  business name, timezone and currency. A platform admin can still provision a
  workspace for a new owner. The existing plan assignment controls paid access.
- Platform admins can inspect portfolio dashboards, settings, calendars and
  inboxes. Portfolio support requests cannot change owner data or send messages.
  Provisioning, plan assignment and provider setup remain platform operations.
- Either the owner or the platform admin can start the existing Meta Embedded
  Signup flow. Use a separate WhatsApp number for this app. Keep the working
  reference connection and credentials in their current environment.
- Obtain Meta approval for a body-only utility template with no placeholders,
  then sync and assign **Inquiry follow-up** in WhatsApp settings. Inbox permits
  one follow-up per closed reply window on an open inquiry after the owner
  confirms the customer's permission. Reopening the window or closing the
  inquiry before dispatch suppresses the queued follow-up.
- Real verification email and Meta onboarding require the deployment's
  mail sender, Meta configuration, verified callback, and workers.

## Meta and deployment gates

1. Review the existing portfolio migrations and the new additive
   `20261110170000_portfolio_activation` migration before applying them in the
   approved deployment process. Confirm the backfill tenant list. A tenant with
   a pre-existing portfolio profile or calendar keeps its former routing. Review
   queued legacy messages and future clinic work for those tenants before rollout.
   Apply the follow-up `20261110180000_portfolio_customer_workflows` index
   migration and `20261110190000_business_self_signup`. Generate the Prisma client and deploy API and workers against
   the same schema.
2. For a new business, configure public details, FAQs, and optional calendar
   availability. Connect the business's own WhatsApp number through the existing
   Meta setup, verify readiness, then activate business replies in Settings.
3. Obtain actual Meta approval for two body-only UTILITY templates in the
   connected WABA. Example status body `Your meeting is {{1}}. Scheduled time is {{2}}.`
   maps status then date/time. Example reminder body
   `Reminder: your meeting starts at {{1}}.` maps date/time. The templates
   must use positional parameters, the correct language, and plain text without
   links or buttons. In WhatsApp settings, refresh approval from Meta and assign
   the purposes and placeholder order. This UI cannot mark a template approved.
4. Verify signed webhook ingestion, rejected signatures, replay, tenant
   isolation, slot races, DST, expiry and owner actions with fixtures and a
   database. Verify browser navigation, keyboard focus, responsiveness and
   loading/error states in both product modes.
5. Run an authorized live pilot for actual Meta setup, approved utility
   delivery and status callbacks, connection rotation and failure recovery.
   Queue acceptance is distinct from customer delivery. Ambiguous provider
   sends wait for status reconciliation. A text notice whose session expires
   in the queue is surfaced for manual follow-up.
6. The 24-hour reminder expires one hour after its due time. The one-hour
   reminder expires 15 minutes after its due time. Recheck both windows
   and validate no reminder is sent for a replaced/cancelled booking.

## Open scope and verification

- Customers can view and cancel their own upcoming meetings with MY BOOKINGS.
  Instant changes use the same transaction and overlap checks as owner changes.
  In approval mode, the owner handles change requests in Inbox while the
  original meeting stays booked.
- INQUIRY collects the customer name, topic and details in the existing
  conversation. Details and optional contact preferences stay in its inbound
  history. The completion step updates the existing lead and hands off to the
  owner without creating a meeting.
- The dashboard pages open and closed leads. A signed-in owner sees new inquiries
  in the workspace alert. Approved utility templates cover owner-initiated
  inquiry follow-up and automated meeting notices. External owner alerts remain open.
- Existing legacy code and documents were inventoried. The detailed static
  review focused on the active PostgreSQL portfolio, shared authorization and
  WhatsApp paths. A complete line-level audit of the imported Firebase and
  clinic application remains open.
- Unit and integration regression cases were written. Tests, typechecks, builds,
  lint, E2E, browser automation, CI, migrations, deployment and real WhatsApp
  sends were not executed. No live Meta or production readiness is established.

## Files changed in the initial hardening commit

- `apps/admin/components/clinic-workspace.tsx`
- `apps/admin/components/inbox-workspace-v2.tsx`
- `apps/admin/components/inbox/inbox-thread.tsx`
- `apps/admin/components/portfolio/portfolio-dashboard.tsx`
- `apps/admin/components/portfolio/portfolio-meeting-calendar.tsx`
- `apps/admin/components/portfolio/portfolio-owner-workspace.tsx`
- `apps/admin/components/settings-workspace-v2.tsx`
- `apps/admin/components/settings/settings-business-assistant.tsx`
- `apps/admin/components/settings/settings-business-details.tsx`
- `apps/admin/components/settings/settings-business-templates.tsx`
- `apps/admin/components/settings/settings-whatsapp.tsx`
- `apps/api/src/analytics/analytics.controller.ts`
- `apps/api/src/appointments/appointments.controller.ts`
- `apps/api/src/automation/portfolio-automation.service.spec.ts`
- `apps/api/src/automation/portfolio-automation.service.ts`
- `apps/api/src/availability/availability.controller.ts`
- `apps/api/src/catalog/specializations.controller.ts`
- `apps/api/src/clinic/clinic.controller.ts`
- `apps/api/src/conversations/conversations.controller.ts`
- `apps/api/src/conversations/conversations.service.ts`
- `apps/api/src/doctors/doctor-self.controller.ts`
- `apps/api/src/doctors/doctors.controller.ts`
- `apps/api/src/entitlements/entitlement.service.ts`
- `apps/api/src/patient-portal/appointment-notification.controller.ts`
- `apps/api/src/patients/patients.controller.ts`
- `apps/api/src/portfolio/portfolio-assistant.service.spec.ts`
- `apps/api/src/portfolio/portfolio-assistant.service.ts`
- `apps/api/src/portfolio/portfolio-inquiry.service.spec.ts`
- `apps/api/src/portfolio/portfolio-inquiry.service.ts`
- `apps/api/src/portfolio/portfolio-meeting-notification.service.spec.ts`
- `apps/api/src/portfolio/portfolio-meeting-notification.service.ts`
- `apps/api/src/portfolio/portfolio-meeting-outbox.ts`
- `apps/api/src/portfolio/portfolio-meetings.controller.ts`
- `apps/api/src/portfolio/portfolio-meetings.service.spec.ts`
- `apps/api/src/portfolio/portfolio-meetings.service.ts`
- `apps/api/src/portfolio/portfolio-owner-summary.service.spec.ts`
- `apps/api/src/portfolio/portfolio-owner-summary.service.ts`
- `apps/api/src/portfolio/portfolio-profile.service.spec.ts`
- `apps/api/src/portfolio/portfolio-profile.service.ts`
- `apps/api/src/portfolio/portfolio-reminder-policy.spec.ts`
- `apps/api/src/portfolio/portfolio-reminder-policy.ts`
- `apps/api/src/portfolio/portfolio-whatsapp-menu.spec.ts`
- `apps/api/src/portfolio/portfolio-whatsapp-menu.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/services/services.controller.ts`
- `apps/api/src/tenancy/clinic-context.guard.ts`
- `apps/api/src/tenancy/clinic-context.types.ts`
- `apps/api/src/tenancy/legacy-clinic-only.decorator.ts`
- `apps/api/src/token-queue/token-queue.controller.ts`
- `apps/api/src/whatsapp/connection/whatsapp-connection.controller.ts`
- `apps/api/src/whatsapp/connection/whatsapp-connection.service.ts`
- `apps/api/src/whatsapp/outbound/outbound-message-processor.service.ts`
- `apps/api/src/whatsapp/outbound/outbound-message.service.ts`
- `apps/api/src/whatsapp/processing/webhook-event-processor.service.ts`
- `apps/api/src/whatsapp/templates/message-template.controller.ts`
- `apps/api/src/whatsapp/templates/message-template.service.ts`
- `apps/api/test/outbound-message.integration-spec.ts`
- `apps/api/test/tenancy.integration-spec.ts`
- `docs/portfolio/BUSINESS_RELEASE_CHECKLIST.md`
- `docs/portfolio/IMPLEMENTATION_STATUS.md`
- `packages/contracts/src/business-meeting-message.spec.ts`
- `packages/contracts/src/business-meeting-message.ts`
- `packages/contracts/src/business-profile.ts`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/whatsapp-template.spec.ts`
- `packages/contracts/src/whatsapp-template.ts`
- `packages/database/prisma/migrations/20261110170000_portfolio_activation/migration.sql`
- `packages/database/prisma/schema.prisma`
