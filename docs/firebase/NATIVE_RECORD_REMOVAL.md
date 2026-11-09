# Scoped and platform record removal lifecycle

ADR080 implements eight retained inventory/preview/archive/restore operations
under `/api/v1/record-deletion` and `/api/v1/platform/record-deletion`. Resources
are patients, doctors, services, staff, clinics and plans. Clinic callers require
the current resource permission; clinic/plan management is platform-only.
Platform tenant-resource requests require an explicit clinic and fresh Platform
Owner authority. Headers/query IDs select a scope only after authorization.

Listing returns bounded 250-record UUID-cursor pages and supports archived
records. Owner memberships are excluded. Preview reads actual appointment,
conversation/message, queue-session, payment, webhook and subscription counts.
Active queue appointment checks use the session end, not its appointment's short
nominal duration. Historical doctor/service/queue references and immutable payment
receipts remain permanent-removal blockers.

Doctor/service and staff changes reuse existing catalog/team mutation rules,
restoration capacity checks, identity recovery and audits. Plan archive reuses its
immutable lifecycle; archived versions cannot be restored. Patient and clinic
archive recheck active appointments and pending/uncertain sends in the same
conditional commit as the state change and audit. Booking/send writers share the
clinic gate, preventing both sides of a conflicting race from committing.
Patient archive preserves history and phone claims. Clinic restore leaves the
clinic INACTIVE until a separate deliberate activation.

Final native removal integration passes 20/20 (38.34s). Catalog/team/billing
regression passes 36 cases. Tests cover both HTTP namespaces, current authority,
tenant isolation, scope overrides, protected owners, history, queue anchors,
capacity, 250-record pagination, corrupted references and a real booking/archive
race. Retained SQL deletion integration passes 17/17 (8.12s) after all 32 fresh
disposable migrations; temporary containers were removed. Workspace unit tasks
17/17, lint 20/20, typecheck 24/24 and build 12/12 pass. Six parity guard cases pass,
all 154 earlier native operations remain, and OpenAPI has no dangling references.
Exported Functions regression passes authenticated patient preview/archive/restore
followed by that patient's subsequent booking/portal journeys, with live providers
disabled. Local Node26/cloud Node24/browser/live acceptance remain separate.

ADR081 implements permanent removal and progress/recovery; see
[Firebase permanent removal](NATIVE_PERMANENT_REMOVAL.md). ADR082/083 add private
metrics and complete retained template setup/refresh contracts. Current OpenAPI
has 167 native operations and all 153 retained routes, with no missing route or
success-code gap. Final combined verification is recorded in
`docs/IMPLEMENTATION_STATUS.md`. PostgreSQL is preserved; frontend/cloud/live
acceptance remains separate.
