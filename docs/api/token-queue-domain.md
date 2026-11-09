# Token queue domain

WP-PT-003 provides the transactional queue domain. WP-PT-004 exposes it through
authenticated, clinic-scoped staff APIs and includes the booking mode snapshot
in doctor and appointment responses.

## Authenticated staff APIs

All routes require a bearer token and a clinic membership resolved by the
standard clinic context guard. Owner, Manager, and Receptionist roles have
`TOKEN_QUEUE_READ` and `TOKEN_QUEUE_WRITE`; only Owner and Manager retain the
existing `DOCTOR_WRITE` permission needed to change booking mode.

- `PATCH /api/v1/doctors/:id/booking-mode` accepts `TIME_SLOT` or `TOKEN_QUEUE`.
  A change fails with `DOCTOR_BOOKING_MODE_CHANGE_BLOCKED` while the doctor has
  a future `HELD` or `CONFIRMED` appointment.
- `GET /api/v1/token-queue/availability` accepts `doctorId`, `patientId`,
  `serviceId`, and clinic-local `localDate`. It returns effective session ranges
  and an `available` flag. Internal capacity slots and token counters are not
  exposed.
- `POST /api/v1/token-queue/bookings` accepts `patientId`, `serviceId`, and
  `queueSessionId`. The server selects fresh hidden capacity and atomically
  creates an `ADMIN` appointment and its next monotonic token.
- `GET /api/v1/token-queue/sessions/:id` returns the staff queue snapshot.
- `POST /api/v1/token-queue/sessions/:id/call-first`, `complete-next`,
  `no-show-next`, and `close` expose the locked queue actions. Advancement takes
  `expectedCurrentEntryId` to reject stale concurrent actions.

## Session derivation

A queue session is scoped to one clinic, doctor, clinic-local date, timezone,
and effective schedule range. Each active weekly range becomes a separate
session. A break removes booking capacity inside a range but does not split or
renumber the session. `CUSTOM_HOURS` replaces weekly ranges for that date and
`CLOSED` produces no sessions. Materialized sessions retain their actual UTC
boundaries and use the database uniqueness constraint to make creation
idempotent.

Only active `TOKEN_QUEUE` doctors can derive or allocate queue sessions. Every
lookup and mutation includes the clinic scope.

## Allocation

Allocation locks the queue session row and reuses the appointment transaction
core to calculate fresh capacity under the doctor/day advisory lock. The first
available internal slot inside the session becomes a confirmed
`TOKEN_QUEUE` appointment. The same transaction increments the persisted
`nextTokenNumber`, creates the queue entry, writes appointment events, syncs
reminders, and records audit data. A rollback leaves neither an appointment nor
an entry and does not consume a token number.

Token numbers come only from `nextTokenNumber`; cancelled or otherwise terminal
numbers are never reassigned. `HELD` appointments do not receive queue tokens.

## Staff lifecycle

The state machine permits `WAITING -> CURRENT | CANCELLED` and
`CURRENT -> COMPLETED | NO_SHOW | CANCELLED`. Terminal states cannot transition.

- **Call First** returns the existing current entry when one exists. Otherwise,
  it calls the lowest waiting token.
- **Complete & Next** completes the expected current appointment and queue entry,
  then calls the lowest waiting token in one transaction.
- **No-show & Next** performs the equivalent atomic no-show transition.
- **Close Session** succeeds only when no `WAITING` or `CURRENT` entries remain.

Advancement requires the expected current entry ID. Every staff action locks the
session row. If another app instance advances first, the stale action fails with
`TOKEN_QUEUE_CURRENT_CHANGED`, preventing a second patient from being skipped.
The database partial unique index independently enforces at most one `CURRENT`
entry per session.

Existing appointment cancellation is the single cancellation path. Cancelling
a token appointment marks its active queue entry `CANCELLED`, reconciles its
reminders, writes queue and appointment audits/events, and never reuses the
token number. Generic appointment completion, no-show, and reschedule routes
reject token appointments with `TOKEN_QUEUE_ACTION_REQUIRED`; queue advancement
owns terminal queue transitions, while patient rescheduling is introduced with
the later verified portal action package.

Token-mode reminders use `TokenQueueSession.startsAt`. The appointment's hidden
capacity `startAt` remains an overlap-control detail and is not patient-facing.
Reminder template values, WhatsApp My Appointment, confirmations, appointment
lists/detail, dashboard, patient, and inbox views all derive their displayed
date/range from the queue session and include the public token where useful.
Clinic-local date filters and upcoming checks likewise use the session date/end
for token appointments.

## Stable domain errors

- `INVALID_TOKEN_QUEUE_INPUT`
- `TOKEN_QUEUE_RESOURCE_NOT_FOUND`
- `TOKEN_QUEUE_CLOSED`
- `TOKEN_QUEUE_CAPACITY_UNAVAILABLE`
- `INVALID_TOKEN_QUEUE_TRANSITION`
- `TOKEN_QUEUE_CURRENT_CHANGED`
- `TOKEN_QUEUE_HAS_ACTIVE_ENTRIES`
- `TOKEN_QUEUE_ACTION_REQUIRED`
- `DOCTOR_BOOKING_MODE_CHANGE_BLOCKED`
