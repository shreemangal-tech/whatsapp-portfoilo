# ADR 023: Reversible removal and password-confirmed permanent deletion

Status: Accepted within the user's explicit deletion-controls request.

## Decision

Clinic operators with the corresponding write permission can reversibly remove
patients, doctors, services and staff. Patients use a deleted timestamp; existing
doctor/service active flags and staff membership status remain their reversible
removal flags. Restore remains available for clinic records. Archived plan versions remain immutable. Platform clinic removal uses a deleted
timestamp and inactive lifecycle status; platform plan removal uses its existing
archive flag. Clinic access is always derived from the authenticated membership.

Only the Platform Owner may permanently delete records. Every destructive
request verifies the current owner's password server-side and requires the
literal confirmation `DELETE PERMANENTLY`. Preview counts and blockers are
recomputed within the locked transaction; a browser preview is never authority.
Password attempts are throttled and passwords are excluded from logs/audit data.

Permanent removal requires prior reversible removal. Active appointments and
unfinished outbound sends block removal. Patient purges remove their historical
appointments, portal grants, reminders, conversations and messages atomically.
Doctor/service purges with appointment history are blocked to preserve those
appointments; doctor queue-session history also blocks purging. Unused archived records can be permanently removed. Staff purges
remove only clinic membership, retaining shared global identity; owner memberships
are protected. Assigned plans and immutable payment receipts block permanent
removal. Clinic purges require no payment receipts and no operational work in
flight, then remove tenant operational data and subscriptions atomically.

Minimal clinic-scoped message/provider identifiers recognize callbacks after patient
purges without retaining message content. Unknown callbacks still fail normally.

Audit trails survive clinic deletion with a retained clinic identifier and a
nullable active clinic relation. They are not a clinic access credential. No
payment, audit, appointment cancellation, message-history reset or provider-side
template deletion shortcut is added. A later inbound contact after a true patient
purge may create a new patient; retained webhook idempotency records prevent
replaying previously processed inbound messages.

## Evidence

OWASP recommends current-credential reauthentication for sensitive actions:
[Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html).
Prisma's referential actions and explicit transactions govern dependent cleanup:
[Referential actions](https://www.prisma.io/docs/orm/prisma-schema/data-model/relations/referential-actions).

The audit matrix, API contracts, tenant/RBAC/password/in-flight tests and browser
journeys are required before this package can be marked complete.

Reversible patient/clinic removal uses READ COMMITTED with the same parent-row
locks as booking/outbound staging, so the post-lock checks see work committed
while removal waited. Permanent removal uses SERIALIZABLE and maps competing
modifications to a retry response. A serializable removal snapshot alone is
insufficient when the existing booking writer uses READ COMMITTED.
