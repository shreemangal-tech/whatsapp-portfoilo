# Retained template setup and refresh

ADR083 completes the two retained platform message-option contracts:

- `POST /api/v1/platform/clinics/:clinicId/whatsapp/message-options/:optionId/setup`
  returns 201 `ProviderMessageOption` after completed durable setup and a complete
  current provider snapshot.
- `POST /api/v1/platform/clinics/:clinicId/whatsapp/message-options/refresh`
  returns 201 `ProviderMessageRefresh` containing options, provider evidence and
  the actual completed snapshot timestamp, after all provider pages are published.

Both use strict empty bodies, configured blueprint inputs and current Platform
Owner/clinic/provider scope. Inline driving respects durable leases, retry times,
shared provider mutation claims and a bounded request budget. Unfinished work
returns a visible 503 with `operationId` and the existing scoped `progressUrl`.
Inspect progress before retrying; a timeout is never treated as permission to
submit another uncertain provider create. The durable worker and recovery sweep
continue serving these operations.

A newly created PENDING provider template returns `WAITING_FOR_META`. Only actual
approved, compatible current provider facts permit `READY` and outbound capability.
Provider submission itself cannot establish approval. A completed setup retry
refreshes provider facts without another create. Final response serialization
rechecks authority, connection/configuration and snapshot identity under the
clinic gate, using the same public option/evidence rules as read APIs.

Native clients that want background acknowledgement use the additional
`.../message-options/refresh/async` or `.../message-options/:optionId/setup/async`
paths. These retain 202 `WhatsappTemplateSync` / `WhatsappTemplateSetup` bodies.
Existing progress, review and password-confirmed reconciliation APIs remain.

See `docs/IMPLEMENTATION_STATUS.md` for verification. Emulator runtime keeps live
providers disabled; persistence/adapter tests exercise completed and uncertain
outcomes. Cloud configuration and real Meta approval/testing remain external
acceptance work. PostgreSQL is preserved.
