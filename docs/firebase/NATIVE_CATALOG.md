# Native doctor/service catalog

WP-006 implementation for the separate Firebase backend. PostgreSQL remains
available. [ADR034](../decisions/034-firebase-catalog-and-shared-scheduling.md)
records the native relationship representation and its mandatory writer gate.

## Implemented API

All routes use `/api/v1`, a session-bound Firebase bearer token and authenticated
clinic membership/permissions selected by `X-Clinic-Id`.

| Resource        | Implemented operations                                                       |
| --------------- | ---------------------------------------------------------------------------- |
| Doctors         | list, get, create, update, deactivate, replace services, change booking mode |
| Services        | list, create, update, deactivate, replace doctors                            |
| Specializations | list configured active directory items                                       |

Doctor/service reads and writes enforce their corresponding shared permissions
and plan features. Assignment replacements require both DOCTOR_WRITE and
SERVICE_WRITE. Supplying scheduleMode additionally requires SCHEDULE_WRITE;
supplying serviceIds on doctor creation additionally requires SERVICE_WRITE,
including empty arrays. IDs from bodies and routes are revalidated in the clinic.

Doctor admission/reactivation uses current gated aggregate plan limits.
Case-insensitive service names remain unique, including retained inactive records.
Deactivation preserves history and Doctor user linkage. Booking-mode changes
reject future HELD/CONFIRMED appointments; unchanged mode requests are harmless.
Catalog DTOs always use current clinic currency, while historical appointment
price/currency snapshots remain untouched.

## Relationships and readiness

Both doctor and service screens can replace up to 500 counterpart assignments.
Each endpoint stores its last complete bounded replacement and a clinic revision.
For a pair, the newer endpoint revision supplies membership and overrides,
including absence. An empty replacement therefore removes older edges. Each
mutation publishes one endpoint snapshot, the clinic revision and an audit in
one conditional commit. No asynchronous relationship mirror is authoritative.

The catalog uses gated snapshots whose entire payload is protected by the
clinic's update-time fence. Every catalog/schedule/link/deletion writer must touch
the clinic document, including changes that do not affect query membership.
Ordinary authorization/session/reference reads retain individual version fences.
Audits store bounded endpoint before/after snapshots rather than expanded inverse
lists, keeping large relationship sets within Firestore document limits.

`@clinic/scheduling` contains the existing SlotEngine, effective fee/duration
resolver and shared readiness evaluator. SQL compatibility imports re-export or
wrap these implementations. Readiness uses real assigned active services,
clinic/custom hours, duration overrides, breaks, dated exceptions, lead times,
booking horizon and clinic timezone. Empty fresh configuration stays unready.
Readiness describes valid configuration; booking still needs a fresh overlap
check in the upcoming appointment module.

Native bounded weekly hours and breaks live on Doctor records. Dated exceptions
live under `clinics/{clinicId}/scheduleExceptions`. Scheduling administration and
availability APIs are now implemented in [the scheduling package](NATIVE_SCHEDULING.md);
no fixture schedules are provided by production.

## Explicit specialization configuration

No taxonomy is created at startup. An absent directory returns an empty list.
An operator can supply an approved JSON document with an `items` array containing
id, name, category, aliases and isActive for each item. Identifiers must be unique.
The import validates the whole document (at most 256 KB) and atomically audits its
replacement. This bound also keeps combined before/after audits below Firestore's
document limit.

After building the native app, validate an approved local document without a
Firebase connection:

```powershell
pnpm --filter @clinic/firebase-functions reference:import C:\approved\specializations.json --check
```

To apply it, configure the same explicit project/environment/origin safeguards
as the backend, supply `FIREBASE_REFERENCE_OPERATOR`, and use `--apply`. Emulator
mode requires a demo project and loopback Auth/Firestore. Cloud mode requires the
existing explicit cloud guard and appropriate operator IAM credentials. Do not
substitute clinic/user fixture data for approved reference configuration. This
package has not applied any cloud reference data.

## Verification and remaining scope

The native catalog integration suite covers real persistence/contracts, scoped
references/RBAC/body permissions, plan capacity, uniqueness, cross-side assignment
contention, the full 500-reference boundary, protected query gates, stale sessions,
booking-mode safety, configured specialization/reference fencing, actual readiness
and authenticated HTTP journeys. A deterministic 300-edit equivalence test compares
revisioned replacements against ordinary relational delete-and-replace behavior.

The full Functions smoke additionally creates a session-bound synthetic owner,
creates a doctor/service, configures working hours, verifies real readiness and
removes the relationship through the opposite endpoint. It cleans its demo data.
No provider destination is contacted.

Result counts are recorded in `IMPLEMENTATION_STATUS.md`. Real Node24/cloud
contention, deployed indexes/IAM, costs and full browser parity remain staging
acceptance. Appointments/token queues, WhatsApp delivery,
portal, remaining SaaS/deletion and deployment remain incomplete in the full goal.
