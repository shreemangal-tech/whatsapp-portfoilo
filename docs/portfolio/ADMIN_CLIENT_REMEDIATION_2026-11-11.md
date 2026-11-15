# Admin and client audit remediation — 11 November 2026

Source: `codex/admin-client-audit-20261111`, `ADMIN_CLIENT_MODULE_REPORT_2026-11-11.md`.

## Phases and defect register

| Finding | Phase | Code change                                                                                                                                                                                                                 | Acceptance intent                                                                              |
| ------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| F01     | 1     | Bootstrapped Platform Owner can request a one-time password reset using their account email. The token is consumed atomically; success verifies email possession, revokes existing sessions and is audited.                 | Recover platform access without creating a new privileged account.                             |
| F02     | 1     | Registration and resend return truthful, non-enumerating language with a resend path when email is absent. Delivery failures continue to be recorded by the existing mail service.                                          | Never promise delivery when the provider returned `FAILED`; do not disclose account existence. |
| F03     | 1     | Provider provisioning reuses an already verified, active, unassigned account under account lock. Assigned, pending, disabled, or privileged accounts are refused. Reused accounts receive `NOT_REQUIRED` activation status. | Avoid duplicate-user signup conflicts without replacing an existing password.                  |
| F04/F05 | 1     | Server assigns random-suffixed ASCII-safe business slugs; a Hindi-only name falls back to `business-<random>`. The submitted name is retained unchanged.                                                                    | Equal/non-Latin business names can be provisioned independently.                               |
| F08     | 2     | Future confirmed reservations are checked against the proposed calendar (working hours, closures, type/duration, timezone and buffer safety). Unrelated edits are allowed.                                                  | Do not block harmless changes or invalidate confirmed meetings.                                |
| F09     | 2     | Owner inquiry changes and booking policy edits take a tenant lock and write actor-attributed before/after audit records in the same database transaction.                                                                   | Trace owner changes to a user and tenant.                                                      |
| F06     | 3     | Portfolio provider navigation, directory, lifecycle actions and labels say _Business_, filter to business workspaces and exclude legacy patient/doctor deleted-record controls.                                             | Do not present a clinic dashboard to portfolio customers.                                      |
| F07     | 3–4   | Portfolio mode routes to a separate business plan catalog and business billing ledger. Legacy clinic plans/billing stay in their own screens and retain their original behavior.                                            | Never expose doctor/receptionist/token-queue pricing to a portfolio customer.                  |

## Phase 4 — standalone business commerce

- Added `business_plans`, `business_subscriptions` and `business_payments` with an additive Prisma migration, required tenant links, date/amount checks and idempotency indexes.
- Added platform-owner-only endpoints for catalog creation, immutable assigned plans, archive, business subscription assignment and manual payment recording. All writes are audited in their database transaction.
- Business subscriptions are separated from legacy clinic subscriptions. Assigned plans cannot be edited, avoiding retroactive pricing changes; existing assignments survive plan archive.
- Manual payment records retain an immutable snapshot of the original plan ID, currency, amount, period and recorder. Retrying a payment key with identical details returns the same record; conflicting reuse is rejected.
- Portfolio navigation uses dedicated **Business plans** and **Business billing** views. They show no healthcare limits. Prices are provider-configured; this release does not invent subscription tiers or prices.
- A `SUSPENDED` or `CANCELLED` billing record is administrative **only**. It does not silently disable a working WhatsApp account, and recording a payment never automatically changes subscription dates or status.

## Phase 5 — verification and release gates

| Gate                                          | State                             | Evidence / required action                                                                                                                                                             |
| --------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source review                                 | Complete                          | Checked tenant and platform access controls, plan-lock order, record parsing, ledger idempotency, pricing immutability and portfolio/legacy route separation.                          |
| Regression tests                              | Written; execution pending        | `business-commerce.service.spec.ts` and `business-commerce.spec.ts` cover plan, subscription, isolation, payment and validation behavior. Run Vitest in a full checked-out repository. |
| Prisma validation and migration               | Pending deployment environment    | Run Prisma `validate`, `generate`, migration review and deploy against a disposable PostgreSQL instance before production.                                                             |
| API/admin build and lint                      | Pending CI/dependency environment | Run workspace typecheck, frontend build and lint after full repository checkout and dependency install.                                                                                |
| End-to-end portfolio and legacy browser flows | Pending configured staging        | Test admin plan edits, billing retries, multiple businesses, mobile/desktop, permissions and clinic regression.                                                                        |
| WhatsApp/template provider acceptance         | Pending authorized staging        | Use approved Meta test numbers/templates; do not infer delivery from `QUEUED`.                                                                                                         |

**No live payments, WhatsApp sends, email sends, database migrations, deployments or GitHub Actions were triggered by this change.**

## Scope limits and operational gates

- The existing signed WhatsApp webhook, provider messaging, meeting notifications and template flow were intentionally not rewritten.
- Existing _clinic_ mode retains its legacy admin plans, billing and clinic labels; portfolio mode is business-only.
- Business pricing and manual payment recording are implemented as provider-managed configuration. Automatic charging, refunds, entitlement limits and the actual plan feature matrix remain product decisions (Q03/Q05) and are deliberately not guessed.
- Q01, Q02 and Q04 remain policy questions in the source report. No unsupported decision was made about suspended-business access, lead stages or outbound replay rights.
- Unit/regression cases have been **written but not executed** in this environment. No build, lint, GitHub Action, migration, deployment, mail delivery, live WhatsApp send or Meta-template verification was run.
- Before release, an authorized operator must review the diff, run the test/build suite, exercise real sender and owner recovery emails, and verify WhatsApp flows against an approved Meta test number. No guarantee of zero defects is possible without those checks.
