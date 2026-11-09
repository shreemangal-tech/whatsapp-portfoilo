# ADR 017: Staff temporary-password and recovery lifecycle

- Status: Accepted for SAAS-004
- Date: 2026-09-13

## Context

Receptionists and Doctors can authenticate with clinic-issued login IDs that
are not deliverable email addresses. Self-service email recovery therefore
cannot be assumed. Temporary credentials must not remain valid indefinitely,
and an Owner reset must stop every session created with an older credential.

## Decision

- New password-backed staff identities start with `mustChangePassword = true`.
- Authentication responses expose that flag, but the central access-token guard
  rejects every protected route until the required change succeeds. Only the
  dedicated change endpoint opts out of that gate.
- A required change is authorized by the newly created authenticated session,
  must differ from the temporary password, writes a fresh Argon2id hash, clears
  the flag, preserves the current session, revokes every other session, and
  records tenant-scoped audit events.
- Staff recovery is an Owner-managed Team operation. It uses server-resolved
  clinic context, updates the hash and flag atomically, invalidates unused reset
  records, revokes all sessions, and never stores or audits plaintext.
- An Owner cannot reset an Owner, Platform identity, or global user that is
  linked to another clinic. Resetting such an identity would allow one tenant
  to control credentials that authorize another tenant.
- Users without a Platform role or any active clinic membership cannot log in,
  refresh, or continue using an existing session.

## Consequences

- A temporary password can establish only the restricted session needed to set
  a private password; it cannot read memberships or clinic data.
- Reset access remains available without pretending a login ID is an email.
- Existing multi-clinic identities remain usable but require a future explicit
  recovery authority model rather than an unsafe single-clinic reset.
- Existing legacy `ADMIN` creation remains compatible until the retirement
  sequence in ADR 014 is completed.
