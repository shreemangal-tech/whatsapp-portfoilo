# Secure UI Redesign — P14 Patient Portal

## Outcome

The patient portal is a focused mobile-first appointment status surface. It
shows minimal clinic identity, a masked patient reference, local appointment
date/time or queue session, Doctor, Service, booking reference, and only the
server-authorized Reschedule and Cancel actions. Token appointments prioritize
Your token, Now serving, Patients ahead, and the last update time.

Queue refresh preserves the last known values and now announces a clear stale
status when refresh fails. Verification remains an explicit six-digit step.
Cancel and reschedule retain the existing CSRF-protected prepare/commit flow,
idempotency key, current availability lookup, conflict-safe failure message,
and expired/invalid-link fail-closed boundary. Link fragments are removed from
browser history immediately and never rendered.

## Verification

- Portal unit coverage exercises one-time link exchange, fragment removal,
  masked output, XSS-safe text rendering, queue polling/manual refresh,
  stale-data recovery, verification, no-slot, cancel and reschedule flows.
- Deterministic Chromium covers a 320px token view, allowed actions, no
  horizontal overflow, screenshot evidence and axe; the invalid-link boundary
  remains covered at 375px.
- Disposable PostgreSQL integration covers token exchange, origin and CSRF
  enforcement, step-up expiry/rate limits, prepare/commit semantics,
  idempotency, concurrent mutation conflicts and inactive/expired access.
