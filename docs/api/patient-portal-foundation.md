# Patient portal and token queue foundation — WP-PT-001

## Availability

This document records the WP-PT-001 persistence and contract foundation. The later read-only grant/session API is documented in [Patient portal grant and session security](patient-portal-security.md).

The implementation follows WP-PT-001 of the user-supplied `SECURE_PATIENT_APPOINTMENT_PORTAL_TOKEN_QUEUE_CODEX_PLAN.md`. Later work packages in that document are not part of this change. See [ADR 013](../decisions/013-patient-portal-schema-foundation.md) for the persistence decisions.

## Shared contracts

`@clinic/contracts` exports the new schemas from `patient-portal.ts` and `token-queue.ts`:

- Separate `doctorBookingModeSchema` and `appointmentBookingModeSchema` support `TIME_SLOT | TOKEN_QUEUE` without changing existing create/update inputs.
- Staff queue session and entry schemas include internal IDs. `patientQueueStatusSchema` includes only the patient's token number, current number, active patients ahead, and `OPEN | CLOSED` queue status.
- `patientPortalAppointmentSchema` is a strict, mode-discriminated read model. It includes masked patient contact and operational clinic/doctor/service details; it excludes internal ownership IDs, patient contact profiles, and other patients' queue entries. Producers must also mask the display name as described in the plan.
- Exchange accepts only a canonical 32-byte base64url `portalToken`. OTP verification accepts a challenge ID and six-character code, preserving leading zeroes.
- Cancel preparation accepts an empty object. Reschedule preparation accepts either `{ target: { bookingMode: 'TIME_SLOT', startAt } }` or `{ target: { bookingMode: 'TOKEN_QUEUE', queueSessionId } }`.
- Preparation results contain `intentId`, `action`, and `expiresAt`. Commit accepts only `intentId`; the separate idempotency header schema requires a UUID. Neither value is authorization.
- Minimal persisted mutation outcomes contain only action and resulting appointment status. Request digests will detect reuse of a key with different input in the future domain implementation.

All portal inputs reject unknown fields, including client-supplied clinic, patient, and appointment IDs. These schemas do not implement authentication, authorization, masking, expiry, step-up verification, or lifecycle rules themselves. WP-PT-005 now derives read ownership from stored session relationships and validates request/response shapes at its boundary; later mutation packages must preserve the same rule.

## Migration

`20260906120000_patient_portal_token_queue_foundation` is additive and transactional. It adds two defaulted mode columns, seven enums, and seven tables:

- `token_queue_sessions`, `token_queue_entries`
- `appointment_portal_grants`, `appointment_portal_sessions`
- `appointment_portal_verification_challenges`
- `appointment_portal_action_intents`, `appointment_portal_idempotency_results`

Existing and newly created appointments/doctors default to `TIME_SLOT`. Existing UTC times, fees, sources, lifecycle states, and overlap safeguards stay intact. The migration creates no queue entries or portal grants for historical appointments.

Composite foreign keys enforce clinic ownership on every new relation. Browser sessions and intents also bind the exact appointment, and idempotency results bind the exact session/intent. SQL-only partial unique indexes enforce one CURRENT token per queue and one ACTIVE grant per appointment. Regular unique keys enforce per-session token numbering, one queue entry per appointment, unique credential hashes, and per-browser-session idempotency keys. SQL checks validate digest formats, counters, expiry/range bounds, and normalized intent target shapes.

Grant/session/CSRF hashes use lowercase SHA-256 hex representation. Verification digests reserve the same shape for keyed HMAC-SHA-256; raw grants, session secrets, CSRF tokens, and OTP codes have no dedicated persistence columns. CSRF hash/expiry are an optional pair until session behavior is implemented. Result JSON must be an object and future writers must validate it with `portalMutationResultSchema`.

Deploy through the normal `pnpm db:deploy` migration process before running code generated against the new schema. There are no new environment variables or provider dependencies in this package. The working clinic database was not migrated during local verification; a disposable `_test` database was used.

## Verification

- Fresh deploy: all 18 migrations apply to an empty disposable PostgreSQL database.
- Legacy upgrade: integration tests apply the preceding 17 migrations in an isolated schema, insert legacy doctors/appointments, then apply the new migration and assert unchanged defaults, status, instants, fees, and empty portal/queue tables.
- Persistence regression: constraints reject tenant mismatches for every new resource, wrong same-clinic appointment/session bindings, duplicate grants/tokens, invalid digests/counters, malformed reschedule targets, and mismatched idempotency session/intent relationships.
- Database integration tests are now included in package lint and strict TypeScript checks.

Queue allocation/concurrency workflows, transactional appointment refactoring, and read-only portal security are implemented by WP-PT-002 through WP-PT-005. Frontend, mutation authentication, reminder reconciliation, and notification delivery remain in later packages.
