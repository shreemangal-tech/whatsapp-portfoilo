# ADR 018: Doctor identity linking and default own scope

- Status: Accepted for SAAS-005
- Date: 2026-09-13

## Context

SAAS-001 added the nullable tenant-bound Doctor-to-User foreign key, but it did
not activate application behavior. A `DOCTOR` membership without a verified
link must not gain access to an arbitrary Doctor ID supplied by a browser. The
future permission engine may grant broader clinic access, but must not be a
prerequisite for safe default Doctor behavior.

## Decision

- A Clinic Owner creates a Doctor login only against an existing active,
  unlinked Doctor profile in the current server-resolved clinic.
- The service creates a login-ID-only User, `DOCTOR` membership, temporary
  password state, and Doctor link in one transaction while locking the profile.
- Existing global identities are not silently reused for this flow. Login-ID
  and link conflicts fail with stable domain errors.
- Linked Doctor memberships cannot be converted into another role. Disabling
  access does not delete or unlink the operational Doctor profile.
- Doctor self-service uses a guard that revalidates the active membership and
  active `(clinicId, userId)` Doctor link on every request.
- Own-resource controllers receive only the resolved Doctor ID. Client
  `doctorId` fields are rejected and never used for authorization.
- General role permissions for `DOCTOR` remain fail-closed until SAAS-006. The
  dedicated self-service boundary provides profile, appointment, schedule, and
  queue access without granting clinic-wide legacy permissions.

## Consequences

- A guessed Doctor UUID cannot cross Doctor or tenant boundaries.
- Doctor profile history survives account disablement and can continue to
  support patient-facing appointment history.
- Login creation is safe under concurrent attempts because the Doctor row is
  locked and the database uniqueness constraints remain the final authority.
- Multi-clinic or pre-existing User reuse needs an explicit future linking
  workflow rather than an implicit credential takeover.
