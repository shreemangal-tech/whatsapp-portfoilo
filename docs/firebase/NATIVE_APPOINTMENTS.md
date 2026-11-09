# Native appointment lifecycle

Separate Firebase implementation alongside retained PostgreSQL. See
[ADR037](../decisions/037-firebase-appointment-lifecycle.md). Verification is in
[implementation status](../IMPLEMENTATION_STATUS.md); the full Firebase backend
remains incomplete.

## Staff API

All routes require session-bound Firebase authentication and current clinic
membership, permissions and the appointments plan feature. `X-Clinic-Id` selects
an authorized context; client identifiers cannot grant access.

| Operation                                   | Permission        | Behavior                                                      |
| ------------------------------------------- | ----------------- | ------------------------------------------------------------- |
| GET `/api/v1/appointments`                  | APPOINTMENT_READ  | Ordered, cursor-paged stored appointments with filters/search |
| POST `/api/v1/appointments`                 | APPOINTMENT_WRITE | Freshly validated CONFIRMED time-slot booking                 |
| GET `/api/v1/appointments/{id}`             | APPOINTMENT_READ  | Stored contact/catalog/queue references and audit events      |
| POST `/api/v1/appointments/{id}/reschedule` | APPOINTMENT_WRITE | Atomic move preserving identity and quoted money              |
| POST `/api/v1/appointments/{id}/cancel`     | APPOINTMENT_WRITE | Reason, cancellation time and linked queue cancellation       |
| POST `/api/v1/appointments/{id}/confirm`    | APPOINTMENT_WRITE | HELD to CONFIRMED                                             |
| POST `/api/v1/appointments/{id}/complete`   | APPOINTMENT_WRITE | CONFIRMED to COMPLETED                                        |
| POST `/api/v1/appointments/{id}/no-show`    | APPOINTMENT_WRITE | CONFIRMED to NO_SHOW                                          |

Time-slot creation revalidates the active retained patient, Doctor/service
assignment, effective fee/duration/currency, timezone, schedule, exceptions,
lead/horizon and actual HELD/CONFIRMED interval blockers. UTC values are normalized
before persistence. Queue Doctors require dedicated queue booking; these routes
do not invent token allocation.

## Atomicity and history

Doctor own access adds GET `/api/v1/doctor/me/appointments` and POST
`/api/v1/doctor/me/appointments/{id}/transition` (ADR038). Current active linkage
and the appointments entitlement are resolved inside the same transaction;
clinic-wide appointment grants are not required. The own list shares staff
pagination/date/search rules but rejects Doctor selectors and foreign cursors.
Own transitions accept only COMPLETED/NO_SHOW, reject foreign appointments even
when extra staff permissions exist, and reuse atomic reminders/events/audits.
Token appointments require dedicated queue actions. Link revocation before
commit prevents the mutation. The staff routes keep their permission checks.

Every appointment/event/queue-state writer must update the clinic gate. A change
to an observed booking, schedule, patient, plan, membership or session invalidates
the conditional commit. Capacity is freshly queried within that transaction;
read-only availability never reserves a slot. No process-local mutex provides
correctness.

Creation publishes appointment, scoped reference claim, event, audit and reminder
records together. Reschedule retains the ID/reference and original fee/currency/
timezone snapshot, matching SQL, while checking current destination duration and
availability. A failed move leaves the original booking and reminders intact.
Cancellation updates the appointment and any linked WAITING/CURRENT queue entry
in the same commit. Other queue transitions/rescheduling require the queue module.

Reminder policy prepares every read before the write phase using server-owned
proposed appointment state. Terminal mutations cancel scheduled work; already
SENT work stays SENT. An oversized inconsistent backlog returns
`REMINDER_RECONCILIATION_REQUIRED` without publishing a partial mutation. Existing
bounded reconciliation can repair it. Durable records are not a claim of actual
message delivery, which remains a later package.

Get/list resolve actual retained patient/Doctor/service and queue references,
validate tenant and relation ownership, and return stored events in deterministic
createdAt/ID order. Terminal states stay terminal through the shared SQL/Firebase
state machine. No clinical fields or sample data are introduced.

List order is raw appointment start/ID ascending, matching SQL. Cursor identity is
clinic scoped. Date filters use clinic timezone for time slots (including SQL's
strict end-before-next-day boundary) and queue-session local date for tokens.
Search preserves case-insensitive booking-reference/patient-name substring and
literal phone substring semantics by scanning ordered pages until the requested
limit or exhaustion. Cloud scan cost/latency remains an acceptance requirement.

## Verification boundary

Integration covers real persistence/history, 100-way contention across independent
Firestore clients, stale/overlapping/off-grid slots, concurrent moves and terminal
transitions, failed reschedule rollback, money snapshots/current duration,
atomic reminders, sent-history retention, oversized/corrupt reminder references,
precommit membership/schedule/patient changes, input privacy, tenant/RBAC/plan
checks, DST/local dates, more than 100 stored rows, current retained catalog names,
linked queue cancellation and authenticated HTTP journeys.

Functions runtime smoke creates its appointment through the real API and checks
duplicate denial, patient history, availability, move and cancellation/reminders.
All fixtures are confined to the separate demo emulator project and cleaned up.
Staff and Doctor queue operations are covered in [native token queues](NATIVE_TOKEN_QUEUES.md).
Cloud Node24/indexes/IAM/contention/costs, patient queue reschedule/status,
portal grants/notifications, provider delivery, remaining SaaS/deletion,
deployment and browser acceptance remain incomplete. PostgreSQL schema/data and
production routing are preserved.
