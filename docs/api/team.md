# Team API

All routes require an authenticated active clinic membership with `TEAM_MANAGE` (owner in V1). The active clinic comes from the validated `X-Clinic-Id` membership context.

## Routes

- `GET /api/v1/team` lists current and disabled clinic memberships.
- `POST /api/v1/team` adds an `ADMIN` or `RECEPTIONIST`, or creates a
  login-only `DOCTOR` identity linked to an existing active, unlinked Doctor
  profile. Doctor creation accepts `doctorId`, `loginId`, `initialPassword`,
  and `role: "DOCTOR"`; the profile name is authoritative and the normalized
  login ID is not treated as deliverable email. The membership, User, and
  Doctor link are committed atomically.
- `PATCH /api/v1/team/:id` changes role or status.
- `DELETE /api/v1/team/:id` deactivates the membership without deleting operational history.
- `POST /api/v1/team/:id/reset-password` accepts a 12–128 character
  `temporaryPassword`, replaces the Argon2id hash, revokes every active session
  and unused self-service reset record, and sets `mustChangePassword: true`.

Owner memberships cannot be modified or password-reset by these routes.
Linked Doctor memberships cannot be converted to a non-Doctor role; disabling
the membership preserves the Doctor profile and its operational history.
Membership IDs are always queried with the active clinic ID, so cross-tenant
identifiers return `TEAM_MEMBER_NOT_FOUND`. A global account with Platform,
Owner, or another clinic's access cannot be reset by one Clinic Owner because
that would cross an authorization boundary. Changes write `TEAM_MEMBER_ADDED`,
`TEAM_MEMBER_UPDATED`, `DOCTOR_USER_LINKED`, or `STAFF_PASSWORD_RESET` audit
events without password material. Team responses include a nullable,
clinic-safe `doctorProfile` summary so Owners can distinguish linked and
unlinked profiles without exposing User IDs through the Doctor catalog.
