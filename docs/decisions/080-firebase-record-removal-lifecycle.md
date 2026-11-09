# ADR 080 — Scoped record removal lifecycle

Status: archive/restore lifecycle locally verified; permanent purge remains required.

Preserve PostgreSQL. Implement the retained clinic/platform removal inventory,
preview and archive/restore APIs for patients, doctors, services, staff, clinics
and plans. Derive tenant access from current membership permissions; platform
access requires fresh Platform Owner authority and explicit clinic scope for
tenant resources. Owner memberships remain protected. Reuse existing catalog,
team and plan mutation rules, capacity checks, identity work and audits.

Use current persisted relationship counts, including queue-session end times for
active queue appointments. Read fresh counts inside the same conditional commit
for patient/clinic archive. All participating domain writers share the clinic
gate, preventing a concurrent booking/send from escaping the deletion check.
Archived clinic restoration keeps it INACTIVE, matching the retained backend.
Plans remain immutable after archive. History remains intact during archive.

Permanent removal is a dependent durable purge package. It must require current
password confirmation, revalidate preview blockers and authority, fence new work,
preserve operational audits/minimal delivery tombstones and finish cleanup across
bounded retryable commits. Do not mount a placeholder permanent action or mark
the whole deletion module complete before that package is verified.

Verification: native removal integration passes 20/20 (38.34s); existing catalog,
team and billing regression passes 36 cases. Retained SQL deletion integration
passes 17/17 (8.12s) after all 32 fresh disposable migrations; its containers were
removed. Workspace unit tasks 17/17 (native 89), lint 20/20, typecheck 24/24 and
build 12/12 pass. Six parity guard cases pass; all 154 earlier native operations
remain and references resolve. Exported Functions regression passes authenticated
patient preview/archive/restore, followed by the same patient's booking/portal
journeys, with live providers disabled. Local Node26/cloud Node24/browser/live
acceptance remain separate. Eight retained operations are added; permanent removal
and metrics remain missing, alongside two async processing contracts.
