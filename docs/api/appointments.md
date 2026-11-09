# Appointments API

Appointment responses include the immutable `bookingMode` snapshot. Ordinary
appointment creation remains the `TIME_SLOT` path. If the selected doctor uses
`TOKEN_QUEUE`, callers receive `TOKEN_QUEUE_ACTION_REQUIRED` and must use the
authenticated token booking API so the appointment and queue entry are created
atomically.

Cancellation remains shared across both modes and reconciles an active token
entry in the same transaction. Generic reschedule, complete, and no-show routes
reject token-mode appointments; queue completion and no-show use the queue
staff action endpoints. Token-mode reminders anchor to the queue session start,
never the internal capacity slot stored on the appointment.

Appointments are tenant-scoped operational records backed by PostgreSQL. All
routes require a bearer token, an authorized `X-Clinic-Id`, and the applicable
appointment permission. Clinic identity is derived from the authenticated
membership; request bodies cannot select a tenant.

## Endpoints

- `GET /api/v1/appointments` lists appointments ordered by start time. Optional
  filters are `doctorId`, `status`, `dateFrom`, and `dateTo`. `limit` defaults
  to 100 and is capped at 100; pass the last returned appointment ID as
  `cursor` to load the next page. Dates are clinic-local `YYYY-MM-DD` values
  and the range is inclusive.
- `POST /api/v1/appointments` creates a confirmed admin appointment from
  `patientId`, `doctorId`, optional `serviceId`, and an ISO `startAt` instant.
- `GET /api/v1/appointments/:id` returns an appointment and its ordered event
  history.
- `POST /api/v1/appointments/:id/reschedule` atomically moves an appointment
  to the ISO `startAt` instant in the body.
- `POST /api/v1/appointments/:id/cancel` cancels an appointment and accepts an
  optional `reason`.
- `POST /api/v1/appointments/:id/confirm`, `/complete`, and `/no-show` apply
  explicit lifecycle transitions.

The staff creation route records `source: ADMIN`. WhatsApp-originated sources
are reserved for the later deterministic conversation workflow.

## Lifecycle

- `HELD` may transition to `CONFIRMED` or `CANCELLED`.
- `CONFIRMED` may transition to `CANCELLED`, `COMPLETED`, or `NO_SHOW`.
- `CANCELLED`, `COMPLETED`, and `NO_SHOW` are terminal.
- Only `HELD` and `CONFIRMED` appointments may be rescheduled.

Each mutation writes an `AppointmentEvent` and an audit record in the same
database transaction. Event metadata uses stable JSON values and all instants
are returned in UTC ISO 8601 form while the appointment retains the clinic
timezone used at booking.

## Concurrency and validation

Creation and rescheduling never trust previously displayed availability. They
open a transaction, acquire a transaction-scoped PostgreSQL advisory lock for
the doctor and clinic-local date, reload tenant-owned resources and schedule
data, regenerate availability, and only then create or update the appointment.
Overlapping `HELD` and `CONFIRMED` appointments block the slot. Cancellation
releases it. Rescheduling keeps the original appointment unchanged unless the
new slot is acquired successfully.

Patient, doctor, service, and doctor-service assignment IDs are revalidated in
the selected clinic. Cross-clinic and inactive resources are not exposed.
Dedicated parallel-request coverage verifies that simultaneous claims for one
slot cannot both succeed.

## Transaction-aware domain boundary

`AppointmentTransactionService` owns the authoritative TIME_SLOT creation and
reschedule implementations. It exposes
`createValidatedAppointmentInTransaction` and
`rescheduleValidatedAppointmentInTransaction` to other backend domain modules.
Both methods require a Prisma transaction supplied by the caller; they do not
open or commit a nested transaction. This lets a later token-queue or patient
portal workflow compose its own persistence with appointment, event, audit, and
reminder changes as one atomic operation.

Transport-facing callers still use `AppointmentsService`. That facade validates
shared Zod inputs, supplies the authenticated actor/source combination, owns
standalone transactions, and retries the existing booking-reference collision
path. Direct domain callers must validate their input before invoking the
transaction core and must pass the server-derived clinic and actor identity.
The creation request is a discriminated union: patient creation maps to
`WHATSAPP_BOT`, while authenticated user creation maps to `ADMIN` or
`WHATSAPP_HUMAN`.

The core repeats the existing fresh availability calculation under the
doctor/date advisory lock. It writes the appointment, event, reminder records,
and audit entry through the same transaction client. Rescheduling additionally
locks the appointment row, revalidates patient ownership when the actor is a
patient, excludes only the current appointment from overlap checks, and leaves
the old time unchanged if any step fails. A rollback integration test verifies
that neither method leaks appointment, event, reminder, or audit writes outside
the caller transaction.

WP-PT-002 changes no REST or OpenAPI contract, adds no migration, and introduces
no TOKEN_QUEUE behavior. Existing appointments remain TIME_SLOT records.

## Stable errors

- `INVALID_APPOINTMENT_INPUT` (`400`)
- `APPOINTMENT_NOT_FOUND` (`404`)
- `RESOURCE_NOT_FOUND` (`404`)
- `SLOT_UNAVAILABLE` (`409`)
- `INVALID_APPOINTMENT_TRANSITION` (`409`)

Reminder cancellation and replacement remain synchronized inside the same
appointment transaction.
