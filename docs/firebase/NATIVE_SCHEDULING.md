# Native schedules and availability

Local WP-007/WP-008 implementation for the separate Firebase backend.
PostgreSQL remains available. See
[ADR035](../decisions/035-firebase-schedules-and-availability.md).

## Implemented routes

Every operation requires a session-bound Firebase bearer token and authenticated
clinic context selected by `X-Clinic-Id`.

| Route                                                 | Operations | Authority                                                       |
| ----------------------------------------------------- | ---------- | --------------------------------------------------------------- |
| `/api/v1/doctors/{doctorId}/schedule`                 | GET, PUT   | SCHEDULE_READ / SCHEDULE_WRITE; explicit mode also DOCTOR_WRITE |
| `/api/v1/doctors/{doctorId}/exceptions`               | POST       | SCHEDULE_WRITE                                                  |
| `/api/v1/doctors/{doctorId}/exceptions/{exceptionId}` | DELETE     | SCHEDULE_WRITE                                                  |
| `/api/v1/doctor/me`                                   | GET        | Current linked active Doctor + doctor_availability              |
| `/api/v1/doctor/me/schedule`                          | GET, PUT   | Current linked active Doctor + doctor_availability              |
| `/api/v1/doctor/me/exceptions`                        | POST       | Current linked active Doctor + doctor_availability              |
| `/api/v1/doctor/me/exceptions/{exceptionId}`          | DELETE     | Current linked active Doctor + doctor_availability              |
| `/api/v1/availability`                                | GET        | SCHEDULE_READ                                                   |
| `/api/v1/availability/earliest`                       | GET        | SCHEDULE_READ                                                   |

Shared permission-to-feature policy applies to staff routes. Doctor own-resource
routes derive their ID from current membership and profile linkage, independent
of client selectors or stale token privileges. An unlinked, disabled, inactive or
foreign profile cannot use them. Own schedule input rejects mode/identity fields;
an extraneous GET selector never changes the server-selected Doctor.

## Schedule semantics

Weekly ranges and breaks are replaced together in one conditional commit with
the clinic gate and bounded before/after audits. An omitted mode preserves the
stored mode; it does not silently select CUSTOM. Explicit selection requires
additional authority, including when selecting the existing value. Inherited
breaks must fit current clinic hours. Custom ranges and breaks use the same shared
validation contracts as SQL. No business hours are supplied for a fresh clinic.

Exceptions are unique per clinic/Doctor/local date. Creation/deletion, uniqueness
checks, tenant references, current authority and audits participate in one atomic
commit. Dates remain clinic-local date labels; UTC is used for audit timestamps.
Deleting an exception requires both its owning Doctor and clinic to match.
Schedule changes preserve existing appointments and their historical terms.

## Availability semantics

The shared candidate resolver obtains current assignment overrides, service
duration, Doctor defaults, clinic timezone/currency, effective weekly hours,
breaks, exceptions, lead time and horizon. SQL and Firebase use the same pure
candidate slot generator. Catalog readiness and availability resolve the same
effective rules; readiness remains a configuration signal.

Actual HELD/CONFIRMED appointments block half-open UTC intervals. The overlap query
also finds appointments beginning before the requested local day. Cancelled,
completed and no-show records do not block slots. DST gaps, midnight boundaries
and real elapsed slot duration follow the existing shared engine.

Earliest search clamps past requests to the clinic's current date, respects each
Doctor's horizon, orders slots by UTC start and Doctor name and returns at most 20. Internal available-date discovery searches generated free slots, not merely
the next calendar dates. Its pagination and optional reschedule exclusion are
validated; exclusion must resolve to a stored appointment in the same clinic.
There is no public REST exclusion parameter or added date-discovery endpoint.

Read helpers can participate in an already authorized domain transaction. Their
query snapshots use the complete clinic writer gate, supporting more than 450
stored appointments without adding every result to the commit. Every future
appointment writer must touch this gate and store canonical UTC startAt/endAt.
Booking must still perform its own fresh transactional overlap/state checks.
Availability responses alone do not reserve a slot.

## Verification and limits

The new native suite covers schedule replacement/permissions, inherited/custom
validation, exception races and deletion scope, Doctor own-resource binding and
link revocation before commit, concurrent replacements, real blockers/terms,
overnight overlap, DST, lead/horizon/inactive service behavior, earliest ordering,
available-date pagination/exclusion, tenant/RBAC/query rejection, 500 stored
overlap rows and a concurrent booking invalidating an observed view.

HTTP journeys exercise staff and Doctor routes. Runtime smoke additionally runs
against actual Functions, verifies current membership changes, stored blockers,
earliest slots, own schedule/exception behavior and the existing durable triggers.
All fixture data stays in the isolated demo project and is cleaned afterward.

Exact results are recorded in `IMPLEMENTATION_STATUS.md`. Composite index
definitions are included; deployed indexes, IAM, real Node24/cloud contention and
costs, actual Scheduler timers and complete browser/provider acceptance remain
staging work. Patient APIs are covered in [native patients](NATIVE_PATIENTS.md).
Staff time-slot lifecycle is covered in [native appointments](NATIVE_APPOINTMENTS.md).
Staff and Doctor queue operations are covered in [native token queues](NATIVE_TOKEN_QUEUES.md).
Patient queue reschedule/status, messaging, portal, remaining SaaS/deletion and
deployment remain incomplete in the full goal.
