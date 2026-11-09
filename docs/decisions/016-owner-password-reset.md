# ADR 016: Clinic Owner password reset lifecycle

- Status: Accepted for SAAS-003
- Date: 2026-09-13

## Context

Clinic Owners authenticate with verified, deliverable email addresses, while
staff authenticate with clinic-issued login IDs whose email delivery cannot be
assumed. Password recovery must not disclose account existence, persist raw
secrets, or leave existing authenticated sessions usable after a credential
change.

## Decision

- Public recovery is available only to active, email-verified users with an
  active Clinic `OWNER` membership. Staff recovery remains a separate
  owner-managed lifecycle in SAAS-004.
- Forgot-password requests always return the same `202` response for eligible
  and unknown emails. Delivery failures are logged without secrets and do not
  change that public response.
- Generate a 256-bit opaque secret, store only its SHA-256 digest, and expire it
  after one hour. The Admin reset URL carries the raw secret in its fragment.
- Serialize issuance on the user row before invalidating older unused records,
  so concurrent requests leave at most one current database token.
- A successful reset atomically claims the token, writes the Argon2id password
  hash, invalidates every other unused reset record, revokes every active auth
  session, and records a tenant-scoped audit event for each active Owner
  membership.
- Invalid, expired, reused, or ineligible tokens return the stable
  `PASSWORD_RESET_INVALID` domain error.

## Consequences

- Existing access and refresh tokens stop working immediately after reset
  because access-token authentication revalidates the backing session.
- A mail outage can leave an unreachable live token until it expires or a new
  request invalidates it, but it cannot expose the secret or account existence.
- Platform Owner recovery is outside this owner-specific flow and requires an
  explicit platform recovery policy before implementation.
