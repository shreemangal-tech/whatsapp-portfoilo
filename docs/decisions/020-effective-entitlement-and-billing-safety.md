# ADR 020 — Effective entitlement and billing safety

## Status

Accepted for the 2026-09-23 incident-audit remediation.

## Context

The original SaaS rollout separated plan features from staff permissions, but
its compatibility fallback treated every clinic without a subscription as a
legacy clinic. Newly provisioned clinics could therefore receive broad access
before billing setup, while subscribed clinics could lose navigation without a
clear explanation. Background automation and offline payments also needed the
same authoritative policy and retry guarantees as request-time APIs.

## Decision

1. Persist a clinic entitlement mode. Existing clinics are migrated to
   `LEGACY_FULL_ACCESS`; all newly created clinics default to `RESTRICTED`.
   A restricted clinic without a subscription has source `UNASSIGNED`, no plan
   features, and a stable denial reason.
2. A subscription grants features only while its status is `ACTIVE`,
   `PAYMENT_DUE`, or `GRACE_PERIOD`, `startsAt <= now`, and either `endsAt` is
   absent or `now < endsAt`. `SUSPENDED`, `CANCELLED`, not-started, and expired
   subscriptions fail closed.
3. Navigation and nested workspaces use the same effective entitlement as the
   API. Permissions remain a second, independent requirement and never expand
   the purchased feature set.
4. Assigned or archived plans are immutable. Commercial or capability changes
   require a new plan version and an explicit subscription reassignment.
5. Inbound bot automation, bot outbound messages, and reminder scheduling and
   delivery re-check effective entitlements. Subscription changes reconcile
   queued automation and scheduled reminders. Manual staff messages and
   already-committed patient appointment confirmations remain available as
   deliberate operational-safety exceptions. Existing signed patient-portal
   grants also retain read, cancellation, and rescheduling access so a
   commercial downgrade cannot trap a patient in an appointment; creating new
   appointments remains subject to the appointments entitlement.
6. Offline payment writes require a clinic-scoped idempotency key. A retry with
   the same payload returns the original receipt; a changed payload conflicts.
   Payment history is clinic-filtered and cursor-paginated.
7. API errors retain stable codes and structured entitlement details through
   the Admin client so operators see the exact missing feature or lifecycle
   state.

## Consequences

- New clinics cannot use paid capabilities before subscription assignment.
- The grandfathered cohort is explicit, queryable, and removable by a future
  migration instead of being inferred from missing data.
- Downgrades and suspension stop unattended paid automation without deleting
  tenant data or silently blocking staff-authored patient communication.
- Plan history remains auditable because active assignments never point at a
  mutating commercial definition.
- Payment retries and large billing histories no longer create duplicate
  receipts or disappear behind a global first-page limit.
