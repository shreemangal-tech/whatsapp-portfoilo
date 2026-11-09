# CODEX_START_HERE.md

## Objective

Take ownership of implementing the Clinic WhatsApp Receptionist defined in `MASTER_DEVELOPMENT_PLAN.md`.

The goal is a production-quality V1, not a prototype.

## First actions

1. Read `AGENTS.md`.
2. Read `MASTER_DEVELOPMENT_PLAN.md` completely.
3. Inspect the repository before creating or replacing files.
4. If the repo is empty, begin with WP-001.
5. If implementation already exists, map it against the work packages and continue from the first incomplete dependency.
6. Create/update `docs/IMPLEMENTATION_STATUS.md`.
7. Do not introduce AI/LLM functionality in V1.

For the current repository-wide scope, hardcoding, complexity, and staff-UX review, read `docs/PRODUCT_SIMPLICITY_AUDIT_2026-08-11.md` after the implementation status.

## Required implementation order

Follow dependencies; do not jump directly to chatbot UI.

### Foundation

- WP-001 Bootstrap monorepo
- WP-002 Database + Prisma foundation
- WP-003 Auth and sessions
- WP-004 Tenancy/RBAC
- WP-005 Clinic settings

### Scheduling core

- WP-006 Doctors/services
- WP-007 Schedules
- WP-008 Slot engine
- WP-009 Appointment lifecycle
- WP-010 Scheduling concurrency tests
- WP-011 Admin appointments UI

### WhatsApp core

- WP-012 WhatsApp provider adapter
- WP-013 Webhook verification/signature/dedupe
- WP-014 Message persistence and status
- WP-015 Conversation state machine
- WP-016 Booking flow
- WP-017 My appointment/reschedule/cancel
- WP-018 Information/menu flows

### Staff operations

- WP-019 Human handoff
- WP-020 Inbox UI/live events

### Notifications

- WP-021 Reminder engine
- WP-022 Template management

### Product completion

- WP-023 Dashboard analytics
- WP-024 Settings/onboarding UX
- WP-025 Security/reliability hardening
- WP-026 End-to-end pilot test suite
- WP-027 Deployment/runbooks

## Execution behavior

For each WP:

1. Inspect relevant code and current tests.
2. Write a concise implementation plan.
3. Add or update schema/contracts first where required.
4. Implement backend domain behavior.
5. Add authorization and tenant enforcement.
6. Implement frontend only after API contract is stable enough.
7. Add tests.
8. Run lint/typecheck/tests/build.
9. Fix failures.
10. Update `docs/IMPLEMENTATION_STATUS.md`.
11. Continue to the next WP unless genuinely blocked by an external credential/approval requirement.

External Meta credentials must not block development of the rest of the system:

- implement provider interfaces
- use sanitized webhook fixtures in tests
- document exactly what real credentials/action are needed for live acceptance
- do not fake a successful production connection

## Hard constraints

- No hardcoded clinic/business data.
- No production mock data.
- No cross-tenant data access.
- No double booking race.
- No raw Meta API calls from random business modules.
- No secrets in source.
- No AI in appointment decision paths.
- No swallowing errors.
- No infinite retry loops.
- No giant single-file implementation.
- No microservices in V1.
- No medical-record scope creep.

## UX expectation

The admin UI should be clean, fast, responsive, and operational rather than decorative.

Every screen needs:

- loading state
- empty state
- error state
- success feedback for mutations
- disabled/submitting state
- responsive layout

Priority:

1. usability
2. consistency
3. accessibility
4. visual polish

## Stop conditions

Only stop implementation for:

- missing external credential that is truly required for the next live-only verification step
- ambiguous destructive migration affecting existing real data
- a scope conflict that cannot be safely resolved from the master plan

Otherwise make the safest reasonable implementation decision, document it, test it, and continue.

## Final V1 validation

Before declaring V1 complete, demonstrate with tests and documented manual acceptance:

1. Clinic owner can log in.
2. Clinic cannot access another clinic.
3. Doctor/service/schedule can be configured.
4. Availability is calculated from real configuration.
5. Concurrent same-slot booking cannot create two appointments.
6. Patient inbound WhatsApp message is received and persisted.
7. Menu flow works.
8. Patient can book.
9. Patient can reschedule.
10. Patient can cancel.
11. Timings/fees/services/address come from configuration.
12. Patient can request a receptionist.
13. Bot stops in HUMAN mode.
14. Staff can reply from inbox.
15. Staff can resume bot.
16. Delivery/read/failure statuses update.
17. Reminder jobs survive process restart through durable queue state.
18. Cancel/reschedule invalidates obsolete reminders.
19. Approved template path is used when required for business-initiated messaging.
20. Admin UI works without seed/mock data.
21. Logs contain correlation context without leaking secrets.
22. Health/readiness checks work.
23. Backup/deployment/runbook exists.
24. CI is green.

When all are satisfied, prepare a concise release summary with:

- architecture
- implemented modules
- migrations
- environment variables
- deployment instructions
- Meta onboarding steps still requiring real business credentials
- known limitations
- recommended pilot checklist
