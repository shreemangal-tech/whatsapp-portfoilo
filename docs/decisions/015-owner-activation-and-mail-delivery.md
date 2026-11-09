# ADR 015: Clinic Owner activation and transactional mail delivery

- Status: Accepted for SAAS-002
- Date: 2026-09-13

## Context

Clinic Owners must prove control of a real email address and choose their own
password. Staff identifiers are not necessarily email addresses. Existing
active owner accounts are already trusted and must remain usable during the
upgrade. Authentication code also needs a mail boundary that can later serve
password reset without coupling domain logic to a vendor SDK.

## Decision

- Accept one normalized `identifier` at login and resolve it against the
  separately unique `email` and `login_id` columns.
- Create new clinic owners as `PENDING_VERIFICATION` with no password hash.
- Store only SHA-256 activation-token digests. A resend invalidates prior unused
  tokens, and confirmation claims a valid token atomically before activating
  the account and recording a tenant-scoped audit event.
- Enforce verified email from active `OWNER` membership during login, refresh,
  and access-token authentication. Backfill only existing active owners as
  verified during migration so they are not locked out.
- Put raw activation secrets in an Admin URL fragment, keeping them out of web
  server requests and logs.
- Introduce `MailService` and a provider interface. The first production adapter
  calls Resend's HTTPS email endpoint with an idempotency key, using the native
  runtime HTTP client and no vendor SDK. API startup requires explicit provider,
  sender, and API-key configuration.
- If initial delivery fails after clinic creation, preserve the pending account,
  report the delivery state to the Platform Owner, and allow recovery through
  the generic resend endpoint. Never log the raw token or provider credential.

## Consequences

- A clinic and pending owner remain durable even during a mail-provider outage.
- Unknown and eligible activation-request responses are indistinguishable by
  status and body.
- Password reset can reuse the mail abstraction in SAAS-003.
- Removing nullable `password_hash` would require a different non-login secret
  representation for pending accounts; the nullable state is therefore valid
  only while the user is pending verification.

## 2026-09-19 operational visibility amendment

- Persist `PENDING`, `SENT`, or `FAILED` against every owner activation token,
  together with the last attempt time and a sanitized failure code.
- Expose the latest invitation state to Platform Owners without exposing token
  hashes, raw activation secrets, provider credentials, or provider response
  bodies.
- Allow only Platform Owners to retry a pending owner's invitation from the
  clinic management API, and tenant-audit that action.
- Serialize token issuance per owner and reuse a recent pending/sent attempt for
  60 seconds. This prevents rapid duplicate requests from issuing multiple
  usable links or sending duplicate mail while still allowing a failed attempt
  to be retried immediately.

## 2026-09-23 pending-owner correction amendment

- Allow a Platform Owner to correct the email address only while the clinic
  owner remains `PENDING_VERIFICATION`. An activated owner cannot be reassigned
  through the invitation workflow.
- Normalize and globally revalidate the replacement address server-side,
  invalidate every older unused activation link, send a fresh invitation, and
  audit the old/new address with the resulting delivery state.
- Expose the correction as an inline “Edit email” action beside retry so an
  operator can recover from a typo without deleting or recreating the clinic.
- Treat blank provider credentials and sender values as explicit configuration
  failures before making any provider request.
