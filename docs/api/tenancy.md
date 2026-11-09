# Tenancy and RBAC API

Both endpoints require a valid bearer access token.

## List memberships

`GET /api/v1/tenancy/memberships`

Returns only active memberships for the authenticated user whose clinics are also active. Each item contains the membership role and the clinic's public identity, slug, and timezone. Clients use this list to present a clinic selector; they do not construct authorization scope independently.

## Resolve current clinic

`GET /api/v1/tenancy/context`

Requires `X-Clinic-Id`. The API joins that selection to the authenticated user and returns the verified membership context and effective permissions. Missing selection returns `400 CLINIC_CONTEXT_REQUIRED`; malformed, inactive, disabled, and cross-tenant selections return `403 TENANT_MISMATCH` without revealing membership details.

All future tenant-owned API routes use the same guard chain:

1. verify the access token and active server-side session;
2. resolve active clinic membership from PostgreSQL;
3. check explicit role permissions;
4. pass only the verified clinic ID to tenant-scoped domain queries.

## Permission matrix

| Capability                       | Owner | Admin | Receptionist |
| -------------------------------- | ----- | ----- | ------------ |
| Clinic read                      | yes   | yes   | yes          |
| Clinic update                    | yes   | yes   | no           |
| Team management                  | yes   | no    | no           |
| WhatsApp configuration           | yes   | no    | no           |
| Doctors/services/schedules write | yes   | yes   | no           |
| Appointments write               | yes   | yes   | yes          |
| Inbox conversations write        | yes   | yes   | yes          |
| Audit read                       | yes   | yes   | no           |

Receptionists retain read access to clinic, doctor, service, and schedule information needed for appointment and inbox operations.
