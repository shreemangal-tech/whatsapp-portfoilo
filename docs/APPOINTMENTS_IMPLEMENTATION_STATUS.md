# Appointments Unified Workspace — Implementation Status

Date: 2026-09-12

## Merge status

- Merged into `main`: **YES**
- Merge PR: **#19**
- Merge SHA: `b5cbf608f38a4aa70163ec06fe0f413340a4e77c`
- Merge date: **2026-09-12**
- Latest audited `main` CI: **successful**
- Production deployment: **not performed**.

## Implemented behavior

The Appointments area uses one unified workspace across single-doctor, multi-doctor, `TIME_SLOT`, `TOKEN_QUEUE`, and mixed-mode clinics. Doctor count no longer determines a separate appointment application.

The unified board preserves clinic-timezone date navigation, offers Day, Week, and Upcoming views, keeps doctor switching compact, and presents booking mode labels in receptionist-facing language. Switching doctor work-area tabs no longer unexpectedly jumps the selected date back to Today.

Historical appointments remain reachable for inactive doctors. An explicitly selected inactive doctor is retained in Day history views, while booking controls remain unavailable for that inactive doctor. Inactive historical `TOKEN_QUEUE` doctors also do not expose live queue controls.

Board-level appointment search is tenant-scoped on the server and supports patient name, mobile/WhatsApp number, and booking reference. The UI debounces search, includes it in request and pagination identity, clears clinic-scoped search state when the clinic changes, and bounds the outgoing query to the same 120-character limit enforced by the API.

The booking flow remains server-authoritative. `TIME_SLOT` doctors use exact availability; `TOKEN_QUEUE` doctors use queue sessions and assigned token numbers rather than exposing internal capacity timestamps as promised visit times.

Generic appointment Complete/No-show actions remain unavailable for token appointments so queue progression cannot be bypassed. Existing token-queue operation semantics were deliberately preserved: this branch does **not** add a new real-time start/end restriction to queue actions.

Existing transactional queue concurrency (`expectedCurrentEntryId`), cancellation synchronization, tenant isolation, RBAC, reminders, notifications, audit/event behavior, patient links, rescheduling domain logic, pagination, and backend validation were intentionally preserved.

## Files changed by the appointment branch

Final source differences from `main` are limited to:

- `apps/admin/components/appointments-page-v2.tsx`
- `apps/admin/app/appointments-unified.css`
- `apps/admin/components/appointments/appointments-unified-runtime.ts`
- `apps/admin/components/appointments/appointments-unified-runtime.spec.ts`
- `apps/admin/lib/appointment-view.ts`
- `apps/api/src/appointments/appointments.service.ts`
- `apps/api/src/appointments/dto/appointment.dto.ts`
- `apps/api/test/appointments.integration-spec.ts`
- `packages/contracts/src/appointment.ts`
- this status document

The final diff contains no token-queue service/error/panel production changes and no temporary patch workflow.

## Verification

Focused regression coverage includes inactive-doctor historical Day visibility, standard-vs-token action safety, appointment-board search by booking reference and patient mobile, existing appointment pagination, and the repository's existing token-queue integration suite.

The repository's normal `.github/workflows/ci.yml` is the authoritative final validation gate. It performs Docker Compose and production Nginx validation, formatting, lint, typecheck, unit tests, production dependency audit, migrations, integration tests, E2E tests, build, API/worker image build, API readiness smoke test, migration-image execution, and admin image build.

The exact final CI run ID, exact final branch SHA, conclusion, and merge recommendation must be taken from the completed final-head workflow run. A failed or pending run is not production-ready.

## Known limitations / intentionally deferred

- No new Arrived/Checked-in state was invented because the existing core appointment state machine does not provide a safe compatible operational arrival state in this scope.
- No new doctor-to-login identity architecture was invented. Existing permissions and clinic-wide doctor filtering remain authoritative.
- No production deployment is part of this branch task.
