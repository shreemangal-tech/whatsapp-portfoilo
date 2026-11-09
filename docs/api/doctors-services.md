# Doctors and services API

All endpoints require a bearer access token and an `X-Clinic-Id` header. The
selected clinic is derived from the authenticated user's active membership;
resource IDs are never accepted as proof of clinic access.

## Permissions

- Receptionists, administrators, and owners may read doctors and services.
- Administrators and owners may create, update, deactivate, and assign them.

These are role defaults, not unconditional grants: effective custom permissions,
active membership and purchased plan features are checked server-side. Doctor
access requires `doctor_availability`; service access requires `services`.
`PATCH /api/v1/doctors/:id` additionally requires `SCHEDULE_WRITE` whenever the
body contains `scheduleMode`, even if its value is unchanged. Ordinary profile
edits still require only `DOCTOR_WRITE`. Missing staff permission returns
`403 FORBIDDEN`; a disabled sole membership invalidates access (`401`).

## Doctors

- `GET /api/v1/doctors` lists the clinic's active and inactive doctors.
- `POST /api/v1/doctors` creates a doctor.
- `GET /api/v1/doctors/:id` returns one clinic-owned doctor.
- `PATCH /api/v1/doctors/:id` updates a doctor.
- `DELETE /api/v1/doctors/:id` deactivates a doctor without deleting history.

Doctor input supports a required `name` and optional `specialization`, `bio`,
and `isActive` fields where applicable. Assigned services are returned with
their effective fee and duration overrides.

## Services

- `GET /api/v1/services` lists the clinic's active and inactive services.
- `POST /api/v1/services` creates a service.
- `PATCH /api/v1/services/:id` updates a service.
- `DELETE /api/v1/services/:id` deactivates a service without deleting history.
- `PUT /api/v1/services/:id/doctors` atomically replaces doctor assignments.

Services require a clinic-unique name, duration in minutes, and ISO 4217
currency. Fees are stored as non-negative integer minor units. Each doctor
assignment may override the service fee and duration; omitting an override uses
the service default. Sending an empty assignment list clears all assignments.

Every supplied doctor ID is revalidated in the selected clinic before the
replacement occurs. A cross-clinic or unknown ID fails the whole transaction,
leaving existing assignments unchanged.

## Errors and auditing

Validation failures use `INVALID_CATALOG_INPUT`, missing clinic-owned resources
use `RESOURCE_NOT_FOUND`, duplicate service names use `RESOURCE_CONFLICT`, and
cross-clinic assignment attempts use `TENANT_MISMATCH`. Mutations write an audit
record in the same database transaction as the domain change.
