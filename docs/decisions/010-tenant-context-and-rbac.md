# ADR 010: Tenant context and RBAC

- Status: Accepted
- Date: 2026-08-07

## Context

Users can belong to more than one clinic, while every operational query must be scoped to exactly one authorized clinic. A client-provided clinic identifier cannot be trusted as proof of access.

## Decision

Authenticated admin requests select a clinic with `X-Clinic-Id`. Before any tenant-owned controller executes, `ClinicContextGuard` resolves an active `clinic_users` row matching both that ID and the authenticated user, and also requires the clinic to be active. Only the server-resolved membership is attached to the request as clinic context.

Permissions are explicit strings in one centralized role matrix. `RequireClinicPermissions` always applies access-token verification, clinic-context resolution, and permission evaluation in that order. Domain services receive the verified clinic ID from the request context; they must not accept a separate authorization clinic ID from request bodies.

## Consequences

- A guessed or stale clinic UUID cannot cross the tenant boundary because it is joined to the authenticated user on every request.
- Multi-clinic users can switch context without minting a new login session.
- Disabled memberships and inactive clinics stop authorizing immediately.
- Future tenant-owned controllers must use `RequireClinicPermissions` and pass `CurrentClinic().clinicId` into scoped services.
- Background jobs and WhatsApp webhooks do not use the admin header; they resolve and revalidate clinic ownership from stored records as specified by their work packages.
