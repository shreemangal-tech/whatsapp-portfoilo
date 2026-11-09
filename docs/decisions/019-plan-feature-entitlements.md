# ADR 019 — Plan feature entitlements

## Status

Accepted for SAAS-007. Compatibility and lifecycle rules are amended by
[ADR 020](020-effective-entitlement-and-billing-safety.md).

## Context

The SaaS foundation already persists plans, plan features, one subscription per clinic, and optional clinic-specific doctor/receptionist limit overrides. SAAS-006 separately made clinic roles and explicit staff permissions authoritative. The next authorization layer must decide whether the clinic has purchased the feature at all, without breaking clinics that existed before subscription assignment is implemented in SAAS-008.

Clinic audit events are intentionally tenant-bound: `audit_logs.clinic_id` is required and protected by a clinic foreign key. Plan CRUD is platform-scoped and has no honest clinic ID.

## Decision

1. Keep plan features and user permissions separate. A protected clinic request is allowed only after the verified clinic context passes the required plan feature check and then the user permission check.
2. Maintain a typed feature catalog in `@clinic/contracts`. Unknown feature rows in the database are ignored by the runtime evaluator rather than silently becoming authorization capabilities.
3. Derive common plan-feature requirements centrally from clinic permission metadata. This keeps feature checks out of controllers and ensures endpoints protected by `RequireClinicPermissions` cannot accidentally skip the purchased-feature gate.
4. Doctor own-scope routes keep their server-derived Doctor context and add explicit feature metadata for appointments, token queue, and Doctor availability.
5. Historical clinics were initially treated as `LEGACY_FULL_ACCESS` when no
   subscription existed. ADR 020 replaces this implicit fallback with an
   explicit, migrated cohort marker; newly provisioned clinics fail closed
   until a subscription is assigned.
6. Archiving a plan prevents future administrative use but does not strip features from clinics already subscribed to it. Existing subscriptions continue to evaluate the archived plan until SAAS-008 changes the clinic assignment.
7. Platform plan mutations use a dedicated `platform_audit_logs` table because platform entities have no tenant ID and must not be written to the tenant-bound audit table with a fabricated clinic.
8. SAAS-007 exposes effective doctor/receptionist limits but does not enforce capacity. Capacity enforcement belongs to SAAS-009.
9. Subscription status did not block access in the original SAAS-007 slice.
   ADR 020 makes lifecycle status and effective dates authoritative.

## Consequences

- Current clinics remain operational during the staged SaaS migration.
- Plan changes take effect immediately for subscribed clinics without changing staff permissions.
- Permission grants cannot unlock a feature that the clinic plan excludes.
- Historical plan assignments remain usable after a plan is archived.
- Platform-level plan administration has durable, non-tenant audit history.
- SAAS-008 can assign subscriptions without redesigning feature authorization, and SAAS-009 can build capacity checks on the same entitlement service.
