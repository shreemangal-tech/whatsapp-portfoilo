# Native clinic settings and reminder policy

WP-005 for the separate Firebase backend; PostgreSQL remains available.
Architecture: [ADR033](../decisions/033-firebase-clinic-settings-and-reminder-policy.md).

## Implemented contracts

| Operation                                   | Permission    | Behavior                                                                              |
| ------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| GET `/api/v1/clinics/current`               | CLINIC_READ   | Stored clinic profile and sorted opening hours                                        |
| PATCH `/api/v1/clinics/current`             | CLINIC_UPDATE | Validated partial settings, audit, timezone guard and reminder reconciliation request |
| PUT `/api/v1/clinics/current/opening-hours` | CLINIC_UPDATE | Atomic replacement of up to 28 validated local ranges                                 |

All operations require a session-bound Firebase bearer token. `X-Clinic-Id`
selects context; current user/session/membership and server permissions authorize
it. Revocation before a write commits aborts/retries the write. Body clinic IDs
and other unknown profile fields are rejected. No default business hours exist.

Settings include location/contact information, currency/timezone, booking horizon,
lead time and both reminder flags. Profile responses support the full existing
160-character provisioning name; profile edits retain their 120-character limit.
Country values are uppercased. Audit records contain before/after snapshots.

## Scheduling invariants

Future HELD and CONFIRMED appointments prevent timezone changes. The aggregate
query and mutation use the clinic gate, including phantom protection against a
booking inserted between the query and commit. Future native appointment writers
must touch the clinic document on every mutation affecting that predicate.

Clinic currency is canonical for future native catalog serializers. Appointment
price/currency snapshots are historical and must not change with clinic settings.
UTC timestamps and clinic-local opening hours retain their distinct meanings.

## Durable reminder reconciliation

Flag changes atomically replace `reminderPolicyJobs/{clinicId}` with a new
revision and reset cursor. The Firestore event invokes the bounded worker; a
Scheduler sweep recovers unfinished jobs. Each invocation handles at most ten
appointments; cursor and that appointment's reminder changes commit together.
Stale workers cannot advance a superseding settings revision. Independent jobs
continue even if another clinic fails; recovery surfaces an aggregate error.

The shared pure `reminderSchedule` function supplies SQL and Firebase's 24-hour /
2-hour rules. Only confirmed appointments with live WhatsApp/reminders entitlement
produce future schedules. Queue bookings resolve the clinic-owned queue session
start time. Scheduled obsolete records are cancelled; deterministic keys prevent
duplicate schedules; SENT records are never reset. A stale backlog is cancelled
in chunks of 50 before replacement schedules are created.

The worker contains no email/WhatsApp provider calls. Appointment lifecycle
writers must call its policy inside their atomic mutation protocol and respect
the read-before-write rule. Actual reminder delivery remains a later package;
that worker must revalidate current appointment/flags/plan before external effects.

## Verification

`test/clinic-settings.integration.ts` covers stored profiles/hours, validation,
tenant isolation/RBAC, revocation during commit, concurrent timezone/booking,
reminder flag changes/idempotency, sent preservation, token anchors/foreign links,
plan cancellation/time boundaries, superseding jobs, bounded recovery/backlogs,
concurrent appointment change, failure isolation and authenticated HTTP contracts.

Shared policy unit tests cover UTC timing, half-open future boundaries, flags,
appointment state and entitlement. Runtime smoke also exercises the actual
Functions Firestore reminder trigger against isolated demo records.

Verification results are recorded in `IMPLEMENTATION_STATUS.md` after checks.
Cloud IAM, deployed composite indexes, Node24 runtime, actual Scheduler timers,
provider delivery and full browser acceptance still require staging verification.
No paid cloud resources or production data are changed by this package.
