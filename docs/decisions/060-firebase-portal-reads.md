# ADR 060 — Public native portal session and appointment reads

Status: Accepted; public portal reads locally verified.

Preserve PostgreSQL. Expose native exchange, appointment read, CSRF and logout
routes on the existing shared contract. Require explicit portal origin
configuration, matching allowed origins, and a Secure HttpOnly SameSite=Strict
host-only session cookie. No bearer session or raw grant is returned in JSON.
Exchange checks origin/JSON; protected logout checks origin/JSON/CSRF in its
revocation transaction. Reject duplicate session cookies and extra query inputs.
Use the existing durable limiter with the direct transport address.

Build the redacted appointment DTO inside the same conditional transaction as
session exchange or access. Revalidate all clinic/doctor/service/queue references.
Use actual quoted fees/currency, configured contact/address, clinic-local times
and current queue state/counts; never expose patient IDs, full phone numbers,
session tokens, emails, internal notes or other patients' details. Share retained
SQL presentation helpers unchanged. Hide mutation capabilities until their OTP
and action routes are registered; this is an explicit deployment capability.

Read queries use the existing clinic fence and current queue ownership, exclude
cancelled entries from patients ahead and reject multiple CURRENT entries as
inconsistent. A failed read-model build must not create a usable session or set a
cookie. Missing portal configuration yields a stable 503, with no production
localhost default. No clinical/LLM feature is added.

OTP delivery/verification, prepared atomic actions and options, notification link
delivery/activation, browser acceptance, full workflow registration and real cloud
verification remain required by the full backend objective.

HTTP and grant/session regression passes 33/33 (67.35s). Workspace build/lint/
typecheck, native units 60/60, retained API units 155/155 and the actual exported
Functions exchange/read/CSRF/logout journey pass. The local transport test uses
explicit cookie headers; browser and real cloud acceptance remain pending. See
`docs/firebase/NATIVE_PORTAL_READS.md` for scope and configuration.
