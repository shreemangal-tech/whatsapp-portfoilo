# Secure UI Redesign — P13 Platform Owner

## Outcome

Platform Owner remains a separate Clinics / Plans / Billing workspace with an
explicit platform-versus-clinic context badge. The Clinics master/detail view is
now searchable by clinic name, slug, or owner email, handles empty and
no-match states, and accommodates long legal names. Clinic lifecycle changes
use the shared focus-managed confirmation dialog rather than a browser-native
prompt.

Plans preserve grouped capability review, exact integer minor-unit pricing,
staff limits, archived snapshots, and unsaved-change protection. Billing keeps
clinic selection, current plan and effective limits, explicit subscription
terms, immutable offline payment capture, idempotency, currency validation, and
paginated history. No clinic operational metric is presented as global revenue.

## Verification

- Component coverage exercises clinic provisioning/invitations/lifecycle,
  plan creation/edit/archive and dirty state, plus subscription and immutable
  payment flows.
- Deterministic Chromium covers the responsive searchable clinic master/detail,
  long-name layout, accessible lifecycle confirmation, screenshot and axe.
- Disposable PostgreSQL integration covers Platform-Owner-only authorization,
  clinic lifecycle, plans/entitlements, minor-unit billing, payment idempotency,
  pagination and tenant boundaries.
