# Native staff and Doctor token queues

Separate Firebase implementation alongside retained PostgreSQL. See
[ADR039](../decisions/039-firebase-token-queues.md). Current verification results
are recorded in [implementation status](../IMPLEMENTATION_STATUS.md). Patient
portal/bot grants, patient queue rescheduling/status and actual delivery remain
dependent work; this package does not claim full Firebase completion.

## API

All routes use session-bound Firebase authentication, current clinic membership
and plan features. Staff booking requires both TOKEN_QUEUE_WRITE and
APPOINTMENT_WRITE. Other staff reads/writes require TOKEN_QUEUE_READ or
TOKEN_QUEUE_WRITE. Doctor routes resolve current active linked Doctor and the
token_queue feature inside the same transaction, without granting staff access.
Caller Doctor selectors and unknown identity/state/token fields are rejected.

| Staff operation                                        | Result                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------- |
| GET `/api/v1/token-queue/availability`                 | Configured session availability for a current patient/service/Doctor/date |
| GET `/api/v1/token-queue/sessions`                     | Materialized current working windows with retained counters/status        |
| POST `/api/v1/token-queue/bookings`                    | Real appointment, WAITING entry and monotonic token                       |
| GET `/api/v1/token-queue/sessions/{id}`                | Scoped roster/current/waiting aggregate with actual patient/service data  |
| POST `/api/v1/token-queue/sessions/{id}/call-first`    | Existing current token or earliest waiting token                          |
| POST `/api/v1/token-queue/sessions/{id}/complete-next` | Finish expected current appointment and call next                         |
| POST `/api/v1/token-queue/sessions/{id}/no-show-next`  | Mark expected current no-show and call next                               |
| POST `/api/v1/token-queue/sessions/{id}/close`         | Close only when no WAITING/CURRENT entries remain                         |

Doctor equivalents are GET `/api/v1/doctor/me/queue`, GET
`/api/v1/doctor/me/queue/{id}` and the four POST actions under that session path.
They cannot select or operate on another Doctor's session, including one in the
same clinic. There is no invented Doctor booking or staff rescheduling route.

## Session identity and capacity

SQL and Firebase share pure session derivation and entry transition rules.
Sessions are inherited clinic/custom Doctor working ranges with CLOSED/custom
exceptions and clinic timezone. Breaks affect available capacity, not session
identity. Materialization uses a deterministic scoped application UUID for the
clinic/Doctor/start/end tuple. Repeated/concurrent reads preserve the existing
counter and CLOSED state. Changed schedules materialize new windows without
rewriting historical sessions; booking rejects stale windows.

Allocation checks current active patient, Doctor mode, service assignment,
effective terms, lead/horizon and actual interval blockers in the conditional
transaction. It chooses the earliest free hidden interval within that session.
Token presentation uses the live session start/end; hidden capacity timestamps
are not patient queue positions. Counter, appointment, entry, reference, events,
audits and session-anchored reminder records commit together. Failed allocations
do not consume a token. Cancelled token numbers remain used even when capacity
is freed. No client token number, sample data or process-local mutex is used.

## Queue operations and atomicity

Call-first returns the existing CURRENT entry or promotes the lowest WAITING
token. Complete/no-show-and-next compares `expectedCurrentEntryId`, updates its
appointment/entry and obsolete reminders, then calls the next WAITING token in
one commit. Stale repeated advances cannot finish the next patient. Closing with
active entries fails and repeated materialization cannot reopen a closed queue.
Existing appointment cancellation also cancels linked WAITING/CURRENT entries.

Every session/entry/appointment/event writer must touch the clinic gate. Current
authorization, linkage, session counter and reference reads are also fenced.
Appointment mutations expose internal read/prepare/apply plans so queue operations
reuse monetary snapshots, capacity, state machine, reminders and audit behavior.
Every read completes before applying plans; a failing next-entry/reference or
reminder preparation leaves the previous appointment and queue untouched.

The initial 100-way run exposed premature domain rejections when a fresh query
was compared with an older cached dependency. The adapter now revalidates reads
before surfacing callback errors and retries changed versions/existence without
publishing failed attempts. Stable errors return once. Successful mutations still
publish through one atomic conditional commit. The same capacity key is computed
once per transaction attempt, returned as defensive copies, never reused across
attempts or after staged writes. Full jitter is capped at two seconds and retries
remain bounded at 64. Earlier failed runs remain recorded in ADR039.

## Verification boundary

Integration covers stable session materialization, retained closed state,
custom/inherited hours, timezone, breaks, stale windows, actual terms/history and
session-anchored reminders, 100-way cross-client token/capacity allocation, full
capacity rollback, idempotent call-first, competing/stale advances, terminal and
closed-state behavior, strict input, RBAC/plan/tenant/reference guards, revoked
authorization/linkage before commit and staff/Doctor HTTP journeys. Separate
tests verify rejected callback retries, absent/deleted dependencies, stable error
rollback and capacity-copy/cache/commit boundaries.

Functions runtime smoke additionally exercises real staff booking and Doctor
list/snapshot/advance/close, stale advance denial, retained CLOSED state and
terminal reminder cancellation. All synthetic data stays in the isolated demo
emulator project and is cleaned afterward. No real provider send occurs.

Actual Node24/cloud IAM/indexes, contention/cost/latency, timers, browser/provider
acceptance and complete deployment remain unverified. Portal/bot patient identity,
patient queue reschedule/status and notification delivery remain unfinished.
PostgreSQL schema/data and production routing are retained.
