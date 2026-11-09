# Final incident-audit remediation — 2026-09-23

## Scope

This record maps the findings in
`Reception_WhatsApp_FINAL_Incident_and_Full_Audit_2026-09-23.pdf` to the
implemented deterministic fixes. The PDF was treated as audit evidence and
recommendations, not as an independent authority to expand product scope.

## Remediated findings

- Effective access is the intersection of server-derived clinic membership,
  staff permission, active subscription dates/status, and exact plan feature.
- New clinics are restricted until subscription assignment; only the explicit
  migrated legacy cohort receives compatibility access.
- Admin navigation, Doctor tabs, Settings, and the Owner overview now use the
  same effective feature set as protected API routes.
- Entitlement denials preserve the stable error code, feature, lifecycle
  status, and request identifier in the Admin client.
- Assigned and archived plans cannot be edited in place; version creation and
  explicit reassignment preserve historical meaning.
- WhatsApp inbound automation, bot outbound delivery, and reminders re-check
  plan eligibility, including downgrade reconciliation.
- Offline payment recording is clinic-idempotent and clinic history uses cursor
  pagination.
- Browser focus/online recovery refreshes clinic context so access changes do
  not require a new login.

## Safety boundaries

- PostgreSQL remains the source of truth and all tenant-owned queries remain
  clinic scoped.
- The deterministic booking, availability, cancellation, and rescheduling
  engines remain free of AI/LLM decisions.
- Manual staff messages and committed appointment confirmations are preserved
  as explicit patient-safety exceptions; bot automation and reminders are paid
  feature gated.
- Existing signed patient-portal grants retain appointment read,
  cancellation, and rescheduling access as an explicit patient-safety policy;
  plan restriction cannot trap a patient in an existing appointment.
- No diagnosis, clinical notes, prescriptions, reports, or other EMR fields
  were introduced.

## Verification matrix

The regression suite covers restricted/unassigned, legacy, future, expired,
suspended, cancelled, partial-feature, assigned-plan immutability, payment
retry/conflict/pagination, worker gating, concurrency, tenant isolation, and
browser workspace behavior. Final command results are maintained in
`docs/IMPLEMENTATION_STATUS.md`.
