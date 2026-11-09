# ADR 014: Additive SaaS identity, permission, and billing foundation

- Status: Accepted for SAAS-001
- Date: 2026-09-13

## Context

The corrected SaaS plan introduces owner email activation, staff login IDs, a
doctor clinic role, per-member permissions, database-driven plans,
subscriptions, and offline payments. The existing production model still has
the clinic roles `OWNER`, `ADMIN`, and `RECEPTIONIST`, and current authorization
depends on the `ADMIN` role. Removing or rewriting that role before the new
permission service is enforcing equivalent grants would reduce access for
existing managers and could disrupt clinic operations.

The new tenant-owned relationships must also preserve the repository's rule
that cross-clinic references are rejected by the database, not merely by UI or
controller validation.

## Decision

Introduce the persistence foundation additively:

- add `DOCTOR` while temporarily retaining the legacy `ADMIN` enum value;
- allow a user to have a nullable deliverable email and/or a globally unique
  login ID, while requiring at least one identity;
- add pending-verification status, email-verification timestamps and hashed
  one-use activation-token storage;
- add first-login password-change state and reuse the existing password-reset
  token model;
- link a Doctor to the authenticated clinic membership through
  `(clinic_id, user_id)`, so a user from another clinic cannot be attached;
- store staff permission overrides in clinic-scoped normalized rows;
- store platform plans and normalized feature flags;
- keep one current subscription record per clinic, including negotiated price
  and optional limit overrides;
- store offline payments as append-only records with no update/delete metadata,
  retaining the amount and billing period captured at payment time; and
- enforce nonnegative limits/prices, valid periods, nonempty keys, and
  tenant-consistent permission/payment relations with database constraints.

This package does not activate subscription gates, change login behavior,
convert existing `ADMIN` rows, or assign plans to existing clinics. Those
changes occur only after their application services and compatibility tests
exist. Consequently, existing clinics remain operational and no production
data is rewritten by this migration.

## Legacy ADMIN retirement sequence

1. Implement the centralized permission catalog and evaluator.
2. Backfill each legacy `ADMIN` membership with the documented
   manager-equivalent permission bundle.
3. Change those memberships to `RECEPTIONIST` in a guarded migration.
4. Verify that no `ADMIN` memberships remain.
5. Remove role-based `ADMIN` checks from API and Admin UI.
6. Remove the enum value in a later migration only after exact-head regression
   and production acceptance succeed.

## Consequences

- The migration is forward-safe and leaves appointment, WhatsApp, queue,
  membership, and session data untouched.
- New plan and subscription tables are inert until the entitlement service is
  introduced, avoiding accidental suspension of existing clinics.
- Application code must validate that a linked membership has role `DOCTOR`;
  the database guarantees tenant ownership but cannot express that enum rule in
  a foreign key.
- Plan codes, login IDs, permission keys, and feature keys must be normalized by
  their future domain services before persistence.
- Payment correction, if required, must be represented by an explicit future
  adjustment/reversal design rather than overwriting historical records.
