# ADR 021: Permission-safe workspaces and explicit plan dependencies

Status: Accepted

## Context

An appointments plan could omit doctor availability. The combined appointments
and doctors request then failed the entire workspace. Staff read access also
exposed write controls and triggered unrelated catalog requests. Doctor profile
updates could change schedule mode without the separate schedule permission.

## Decision

- Share the feature dependency graph in contracts. New plans and explicit feature
  replacements must include all dependencies; reject invalid combinations with
  `PLAN_FEATURE_DEPENDENCIES_MISSING` and `missingFeatures` before writing.
- Preserve ADR 019/020: do not infer purchased grants, rewrite old plans, or
  silently change subscriptions. The provider reviews a new plan version and
  explicitly reassigns affected clinics in Billing. Limits never create staff.
- Compute UI capabilities from both effective permissions and effective plan
  features. Skip forbidden secondary reads; retain accessible primary lists.
  Hide/disable write controls and automatic read-mark mutations for read-only
  staff. The API remains authoritative.
- Require `SCHEDULE_WRITE` for the `scheduleMode` field on doctor PATCH, in
  addition to the endpoint's `DOCTOR_WRITE`. Keep authorization in guards.
- Test server permissions, revocation and tenant boundaries against PostgreSQL.
  A dedicated permission-audit configuration uses the existing in-memory live
  event adapter; it is not a substitute for Redis transport integration tests.

## Consequences

Legacy inconsistent plans remain visible for repair without gaining access.
Booking is unavailable until its necessary catalogs and schedule are readable.
Existing appointment history remains accessible when the doctor catalog is not.
No data migration, new role, or expanded owner authority is introduced.
