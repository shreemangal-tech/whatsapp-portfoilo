# ADR 013: Patient portal and token queue persistence foundation

- Status: Accepted for WP-PT-001
- Date: 2026-09-06

## Scope

The user requested only WP-PT-001 of the supplied Secure Patient Appointment Portal + Token Queue plan. This extends the master plan's appointment operations scope with persistence and shared contracts only. No routes, booking behavior, provider templates, grants, or historical tokens are enabled by this package.

## Decision

Keep the existing appointment lifecycle and overlap protection. Add separate doctor mode and appointment snapshot enums, both defaulting to TIME_SLOT. Use additive tables for queue sessions/entries, hashed portal grants/sessions, verification digests, action intents, and idempotency results.

Represent all new tenant relationships as composite foreign keys in Prisma and SQL. Carry appointmentId through browser sessions so their grant and action intents are bound to the same appointment by composite keys, including within one clinic. Verification messages must belong to the same clinic. Retain an optional message reference with RESTRICT deletion; cleanup must unlink it before deleting a referenced message.

Persist normalized reschedule targets as either a UTC slot start or a queue session reference. A database check enforces the action/target shape. This is preparation metadata, not a reservation; fresh transactional availability checks remain required in later packages. Idempotency records bind the session, intent, request digest, and minimal outcome JSON; future consumers must validate outcomes with shared contracts and never persist credentials or full patient profiles there.

Use partial unique indexes for one CURRENT entry per queue and one ACTIVE grant per appointment. Keep historical revoked/expired grants. Use regular uniqueness for token numbers, appointment queue membership, secret hashes, and session/idempotency key pairs. Check positive counters, sensible expiry/range bounds, and SHA-256 digest shape. OTP digests require a separately managed keyed HMAC in WP-PT-007; no OTP secret or implementation is introduced now.

## Consequences

Existing APIs and their OpenAPI surface stay unchanged. New shared schemas are foundations for later routes, not claims of available endpoints. No doctor mode setter is exposed until safe mode-change and token-booking behavior are implemented. No data backfill issues portal access or changes historical booking style. Application-level locking, authorization, expiry, replay handling, lifecycle transitions, and secret generation remain required follow-up work.
