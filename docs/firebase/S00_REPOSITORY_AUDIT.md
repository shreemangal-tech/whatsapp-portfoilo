# S00 repository audit — 2026-10-13

Baseline source SHA: `eb4f04d9d062515a1e49e9c8c34a3bbfd1d72389` on
`feature/firebase-native-migration`; underlying product baseline
`978c639e819104d965853d7752803509dcc9edeb`. Worktree was clean before switching
from `codex/admin-public-assets`. Main and the previous branch are retained.
No live database, Firebase resource, DNS or Meta configuration was changed.

## Reproducible inventory

Run `node infra/firebase/audit-inventory.mjs`. The script refuses other branches,
extracts controller decorators with the TypeScript AST, captures method parameters,
response types, authorization decorators and implementation bodies, hashes all SQL
migrations, and inventories database/queue/locking dependencies.

- [API/model register](S00_API_MODEL_REGISTER.md): every source model field,
  relationship, unique/index definition, route and declared result type.
- [Machine inventory](S00_SOURCE_INVENTORY.json): controller method bodies and
  class/method guards, 41 models, 32 SQL migrations, custom SQL constraints,
  persistence/queue dependency callsites and test file inventory.
- [Contract snapshot](S00_CONTRACT_SNAPSHOT.json): all exported shared contract
  sources with hashes. Retain the existing Zod serializers, DTO validation and
  stable domain error factories during adapter work.
- [Error factories](S00_ERROR_CONTRACTS.json) and
  [runtime Swagger](S00_OPENAPI_SNAPSHOT.json): stable status/error source and
  132 paths/153 operations, cross-checked against the AST controller register.
- [Existing target matrix](FIREBASE_PARITY_MATRIX.md): disposition of all 41 models.

This is a source inventory, not a demonstration that any Firebase route has API
parity. Inferred results require the referenced service serializer; SSE, cookies,
CSV responses, `@Res()` and error filters need transport-specific comparisons.
The register includes the SSE endpoint; health, metrics and Meta webhooks bypass
the global `/api` prefix and version. Nest POST defaults remain 201 unless
overridden, including operations that a speculative REST rewrite might make 200.

## Verified module-by-module migration checklist

Checked means the existing boundary/dependency was inspected and mapped, **not**
that the module was migrated. Each row retains its legacy code and tests.

| Audit | Module/source under apps/api/src                                  | Current invariant / dependency to replace                                                                                                                                                                                                                              | Acceptance owner |
| ----- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| [x]   | auth                                                              | Argon2id PHC hash, email/loginId, rotating refresh hash, per-request session/user revalidation, first-password-change, invitation/reset/verification tokens, generic errors/throttling. Firebase import lacks advertised Argon2 support; legacy bridge/reset required. | S04, SEC/PORT    |
| [x]   | tenancy, team, doctors/doctor-context.guard.ts                    | Authenticated `X-Clinic-Id` selects membership, never grants access; active clinic/member, centralized role+overrides, linked doctor own-scope; identity can span clinics.                                                                                             | S04, SEC         |
| [x]   | platform, plans, subscriptions, payments, entitlements            | Platform Owner outside clinic membership; immutable assigned/archived plans; negotiated integer/decimal monetary terms; transitive features and seat limits; payment idempotency digest, periods and audit. Replace joins/FKs with current-state transactions.         | S13, BILL        |
| [x]   | clinic, booking-rules, doctors, services, schedules, availability | IANA timezone, inherited clinic hours, split ranges/breaks, exceptions, lead/horizon, effective fee/duration and active resources; protect mutations against future commitments. Keep pure slot calculations before repository conversion.                             | S05, BOOK        |
| [x]   | appointments/appointment-transaction.service.ts                   | Doctor/day advisory lock, patient/appointment rows and parent SHARE locks; fresh capacity checks, terms snapshots, state machine, audit/event/reminder/notification in transaction.                                                                                    | S06, BOOK        |
| [x]   | token-queue                                                       | Row-locked session counter, hidden capacity appointment, monotonic tokens, expected-current CAS, atomic source/target reschedule, close/mode-change blockers.                                                                                                          | S07, TOKEN       |
| [x]   | patients                                                          | Clinic+E.164 uniqueness, contacts/history, active/deleted checks, no EMR. Same phone in two clinics means separate patient identities.                                                                                                                                 | S03/S05, SEC     |
| [x]   | patient-portal                                                    | Fragment grant exchange, hashed opaque secure session, Origin+CSRF, HMAC OTP/cooldown/attempt limit, step-up, single-use intents and digest-bound replay. Patient entitlements have deliberate downgrade safety exceptions.                                            | S12, PORT        |
| [x]   | whatsapp/connection, credentials, meta                            | Embedded Signup state replay/expiry, credential encryption/key version, WABA subscription, phone registration/PIN before CONNECTED; provider abstraction and centralized Graph version.                                                                                | S08, WEB/SEC     |
| [x]   | whatsapp/webhooks, processing, automation                         | Raw-body HMAC before parse, global provider/event uniqueness, stored phone mapping, durable event→BullMQ, deterministic state/interactive payload validation, retry ledger. HTTP ingress is not booking workflow.                                                      | S09, WEB         |
| [x]   | conversations, live-events                                        | Persist inbound/manual staff message history, HUMAN suppression, unread/assignment/read state; Redis pub/sub behind tenant-filtered SSE. Replace with sanitized projections only after Rules revocation tests.                                                         | S09/S15, UI/SEC  |
| [x]   | whatsapp/outbound, read-receipts, templates                       | Durable NOT_STARTED→SENDING→ACKNOWLEDGED/FAILED/UNCERTAIN; lease and uncertain abstention, correlated IDs, monotonic statuses, centralized window/template policy. Replace queue adapter, not send rules.                                                              | S10, MSG/TASK    |
| [x]   | reminders, patient-portal/_notification_                          | Transactional staging; 24h/2h policy, token session start, cancel/reschedule generation, grant rotation after delivery; startup/30s reconciler and bounded scans. Cloud Tasks 30-day horizon needs ledger/sweeper.                                                     | S11, REM         |
| [x]   | operations, observability, audit, analytics, reports              | Operational failure/replay permissions, secret-redacted correlation, metrics/health, scoped aggregations and pagination, retained audits. Functions cannot rely on process timers or in-memory streams.                                                                | S13/S16, OPS     |
| [x]   | record-deletion                                                   | Removal/restore, retained global identities, Platform Owner current-password purge, dependency fences, SERIALIZABLE purge, tombstones and audits. SQL atomic cascades cannot become blind Firestore recursive deletion.                                                | S14, DEL         |
| [x]   | apps/admin/app, components, lib                                   | React/MUI client shell, dynamic workspace imports, TanStack fetch, in-memory access token, cookie refresh, hash portal link; preserve existing UI/contracts and all error/loading/empty states.                                                                        | S15, UI          |
| [x]   | infra/deployment, .github/workflows/ci.yml                        | Four processes (Admin/API/worker/migrate), non-root containers, nginx/TLS, secrets/env, Prisma migration chain, PostgreSQL/Redis and backups. Keep rollback artifact and legacy CI lane.                                                                               | S02/S16–18, OPS  |

## Roles and authorization findings

`tenancy/permissions.ts` is authoritative: OWNER has all clinic permissions; legacy
ADMIN omits team/permission/WhatsApp administration; RECEPTIONIST has appointments,
token queue, patients, conversation operations and read-only catalog; DOCTOR has
clinic read plus own-resource routes through DoctorContextGuard. Grantable overrides
can extend clinic-wide access, but never bypass plan dependencies. Platform Owner
uses its own guard. Do not translate this to a simple five-role token claim.

Entitlements explicitly grandfather existing `LEGACY_FULL_ACCESS` clinics. New
`RESTRICTED` clinics without a subscription fail closed. ACTIVE/PAYMENT_DUE/GRACE
must also satisfy temporal bounds. Manual staff messages, committed confirmations
and existing patient portal grants have carefully defined safety exceptions.
Do not erase these by putting one subscription check ahead of every handler.

## Documentation/source inconsistencies and missing acceptance

1. CUSTOMER_PRODUCT_FLOW section 19 says no Doctor identity, but Doctor-linked
   login and own workspace now exist. Earlier role prose and master UI stack are
   historical; current permissions/contracts/MUI source win.
2. Migration plan originally prefers App Hosting; static export is now an executed
   alternative. Classic Hosting has 10 GB/month transfer, not a backend allowance.
3. The migration baseline predates the Admin public-asset Docker correction on the
   previous branch. The static proof copies public assets; no unrelated Docker
   change was pulled into this sprint.
4. Current ingress stores each event independently and returns 503 if enqueue
   fails after persistence. The prototype's atomic envelope ledger and recoverable
   post-commit tasks require an explicitly reviewed response/adapter decision.
5. Shared Zod sources provide richer contracts than inferred Swagger output. The
   generated source inventory is deliberately not sold as runtime API equivalence.
6. Historical verification totals are not this run's totals. Current results and
   failed-first-run evidence are in [the test report](FIREBASE_POC_TEST_RESULTS.md).
7. No real identity patterns, clinic traffic, VPS invoice or cloud billing account
   was accessed. Those cannot be inferred from sanitized repository fixtures.

## Test coverage and gaps

Legacy suites cover scheduling/timezones, actual SQL concurrency, token API,
tenant isolation, RBAC/plan permission boundaries, human handoff, duplicate Meta
events, provider retries/statuses, portal mutation security, payments and deletion.
The inventory records concrete files; the test report records fresh executions.
Firebase currently tests only the small spike schema. Full role/entitlement matrix,
doctor-self, provider parser/status/menu parity, real task IAM, OTP/CSRF security,
schedule/timezone parity, deletion sagas and backup/restore remain unimplemented.
No legacy test is retired, skipped or reclassified as Firebase acceptance.

S00 source audit is available for review. G0 signoff/hosted exact-head CI and G1
architecture acceptance remain outstanding; local source mapping is not a signed
production migration approval.
