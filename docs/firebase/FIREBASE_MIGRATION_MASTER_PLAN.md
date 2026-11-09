# Firebase-Native Migration — Master Development Plan

**Status:** S00 local audit and S01 isolated spike implemented; G1 remains closed — not approved to replace the current implementation.

**Working branch:** `feature/firebase-native-migration` (never develop or deploy from `main`)  
**Baseline:** `main` at `978c639e819104d965853d7752803509dcc9edeb` (2026-10-11)  
**Review date:** 2026-10-13  
**Goal:** Evaluate, implement, and rigorously verify a fully managed, low-operations Firebase/Google Cloud version of the existing multi-tenant Clinic WhatsApp Receptionist without removing existing user-visible capabilities, weakening safety properties, or jeopardizing the current baseline.

**Active scope update:** The user has now authorized a full fresh Firebase backend
alongside PostgreSQL. ADR025 supersedes the earlier S01-only scope; local code may
proceed through the full module backlog. No paid deployment or production cutover
is authorized. See [current implementation](NATIVE_BACKEND_IMPLEMENTATION.md).
The conditional-commit experiment now passes 28/28 locally; real-cloud acceptance
and full product parity remain outstanding. Earlier no-go results are historical.

> **Non-negotiable:** Do not assume “Firebase rewrite = equivalent behavior” or “testing stage = safe to lose data.” All 41 Prisma models, 33 migration-directory entries (including lock file), endpoints, permission pathways, doctor modes, and WhatsApp state transitions must be inventoried and dispositioned. Main remains deployable. This branch is planning-only until the architecture gates below pass. No claim of zero bugs is possible; use verifiable fail-closed gates and retained rollback paths.

## 0. Decision statement (do not skip)

**Candidate A — genuinely Firebase-native (target to prove):**

- Existing Next.js admin/patient portal hosted on **Firebase App Hosting** (supported pnpm/Turborepo monorepo configuration must be deployment-tested).
- **Firebase Authentication** for identity, with server-authoritative clinic memberships, roles, entitlements and session revocation; preserve legacy loginId and invitation behavior via an explicit migration design.
- **Cloud Firestore Standard edition** as the authoritative operational database; use Firebase Admin SDK via controlled backend for ALL business-state writes.
- **Cloud Functions for Firebase (2nd gen)** with modular TypeScript HTTP and scheduled handlers for REST API, signed WhatsApp webhooks, internal tasks and periodic recovery.
- **Google Cloud Tasks** for durable asynchronous task delivery, plus **Cloud Scheduler** for reminder windows and periodic reconciliation; each job backed by an authoritative Firestore state record.
- **Firestore listeners** only for **sanitized, tenant-scoped read projections** supporting the live inbox; never expose Meta credentials or mutate appointment state from browser listeners.
- **Cloud Storage** only for approved assets; **Secret Manager**, **Cloud Logging/Monitoring** for operations; keep official **Meta WhatsApp Cloud API** and existing provider abstraction.

**Candidate B — managed-cloud safety fallback:** Firebase App Hosting + Cloud Run/Functions + **managed PostgreSQL using existing Prisma schema** + managed Redis or equivalent task migration. Avoids the risky relational rewrite, but carries Cloud SQL provisioning costs. **Firebase SQL Connect** is a separate PostgreSQL/GraphQL service, NOT a drop-in replacement for Prisma. It must be benchmarked independently; do not mix ownership of schema/migrations.

**Architecture gate:** Do not authorize full migration until a Firebase-native proof of concept passes: overlapping TIME_SLOT booking, sequential TOKEN_QUEUE allocation, concurrent idempotent webhook ingestion, uncertain outbound send recovery, correct role isolation, and patient-portal mutation replay. Compare correctness, latency, free-tier and recurring costs with Candidate B. If any non-negotiable invariants cannot be met affordably and repeatably, choose Candidate B rather than weaken behavior. No “hybrid dual-master” state.

## 1. Audited repository snapshot (source-grounded)

- Monorepo: Node 24, pnpm 11, Turborepo; `apps/admin` Next.js 16 / React 19 / MUI; `apps/api` NestJS 11 (separate HTTP and worker entrypoints); `packages/contracts` (shared validated contracts), `packages/database` (Prisma PostgreSQL), `packages/ui`, `packages/config`, tests and infrastructure.
- Data: 41 models in `packages/database/prisma/schema.prisma`; highly relational unique constraints and composite clinic-scoped keys. 33 directory entries under Prisma migrations including migration lock file. Existing PostgreSQL is source of truth, Redis + BullMQ handles jobs and pub/sub, REST + SSE powers admin.
- Four deployment process types today: admin, API, worker, one-shot migration; see `docs/deployment/production.md`.
- Important current behaviors: TIME_SLOT and TOKEN_QUEUE doctors; doctor/day PostgreSQL advisory locks; row-locked token session counters; WhatsApp Embedded Signup / phone registration; signed webhooks with raw request body; webhook dedupe; deterministic bot flows; inbound events; outbound SENDING/UNCERTAIN handling; retries/reconciliation; patient portal grants, OTP, CSRF, step-up and replay; roles/feature entitlements/subscriptions/payments; doctor-self; human handoff; audited record soft-delete/restore/permanent purge.
- Code evidence: `apps/api/src/appointments/appointment-transaction.service.ts`, `token-queue/token-queue.service.ts`, `whatsapp/webhooks/webhook-ingestion.service.ts`, `whatsapp/outbound/outbound-message-processor.service.ts`, `reminders/reminder-reconciler.service.ts`, `patient-portal/portal-mutation.service.ts`, `record-deletion/record-deletion.service.ts`, `live-events/conversation-live-events.service.ts`.
- Tests: 43 identified files across API integration/E2E and database integration directories, separate admin Playwright suites, and CI using PostgreSQL/Redis. Current implementation-status record cites 483 unit/component, 252 integration and 6 API E2E passing in a prior verification — historical evidence only, not a fresh run and not a Firebase success claim.
- Repository inventory and semantics are further detailed in `docs/firebase/FIREBASE_PARITY_MATRIX.md` and `docs/firebase/FIREBASE_SECURITY_ACCEPTANCE.md`. No code migrations are committed with this plan.

## 2. Exact boundaries, invariant owners, and non-goals

**Non-negotiable preserved product scope:** Platform Owner, Clinic Owner, Clinic Admin, Receptionist, Doctor, patient portal, full menu/bot flows, doctor/service catalog, opening hours, breaks, leave, slot/queue modes, fees, reservations, reschedule, cancel, completion/no-show, auditable event history, appointments, patients, subscriptions/plans/payments, feature and staff permissions, staff Inbox, handoff, reminders, templates, Meta account onboarding, delivery statuses, failure/replay controls, analytics and reports, owner activation, recovery and deletion.

**System invariants:**

1. Every clinic-owned object always has an immutable authoritative clinicId, and every server query includes authorized clinic scope. No client-supplied clinic ID confers permission.
2. User identities and memberships may span clinics; role and entitlement checks are always performed from current server state. A revoked role or suspended clinic cannot retain privileged access merely via stale custom claims.
3. Booking success is atomic: availability validated against latest doctor schedule/leave, overlapping intervals and clinic/doctor status, and saved along with its event/audit/outbox effects. A single doctor cannot have overlapping active TIME_SLOT reservations, including differing service durations; never assume a one-slot-ID uniqueness constraint suffices.
4. Token queues have a clinic+doctor+local-day session and monotonic nextTokenNumber. A committed token is never reused; two simultaneous allocations cannot share a number; current patient/queue action has expected-version compare-and-set.
5. TIME_SLOT ↔ TOKEN_QUEUE doctor mode changes blocked with future active bookings as in existing behavior.
6. Webhook signature checked over exact raw bytes. Idempotency scope is provider + providerEventId, not merely request payload hash; secure connection/phone ownership mapping is preserved.
7. Every inbound event and outbound message has durable, replayable state and bounded retries. A remote Meta send with unknown outcome becomes **UNCERTAIN**; do not blindly retry it or duplicate messages.
8. A cancelled/rescheduled appointment cannot receive stale reminders or a stale portal link. Every task checks current appointment status, generation and entitlement **immediately before external send**.
9. HUMAN mode suppresses all bot replies; staff replies and read states remain scoped; two-clinic separation survives same WhatsApp contact number.
10. No privileged or irreversible side effects may occur inside Firestore retryable transaction callbacks. Validate → transaction commit → outbox/task/recovery → provider API.
11. Permanent deletion needs authenticated Platform Owner and recent password re-auth, a fresh graph/dependency check, failure-safe purge workflow and durable audit evidence, not recursive blind document deletion.
12. All date/time calculations are timezone-aware: UTC instants + IANA clinic timezone + clinic-local date/time; DST boundaries and day crossing are covered. Money uses integer minor currency units or validated decimal-string policy, never unbounded JS float rounding.
13. Never introduce diagnoses, prescriptions or patient clinical notes in V1. Minimize PII, restrict test fixtures, never log tokens, OTP or full patient numbers.

**Non-goals:** No new diagnosis bot, marketing broadcasts, AI clinic advice, whole front-end redesign, forced use of client Firestore writes, new subscription payment gateway, or feature cuts under cover of migration.

## 3. Cloud/Firebase constraints verified; design consequences

- **Blaze billing is required** for App Hosting and Cloud Functions. Pay-as-you-go includes allowances, but it does NOT guarantee a zero bill. Cloud Tasks, Scheduler, logs, network, secret versions, builds, and WhatsApp may cost separately.
- Firestore free tier applies to **only one eligible database per project**; quota currently includes 1 GiB stored, 50k reads/day, 20k writes/day, 20k deletes/day and 10 GiB egress/month for standard Firestore. **TTL deletions, PITR, backups, restores** are billable; do not assume free backup.
- Firestore server SDK/Admin bypasses Firestore Security Rules; enforce IAM, independent server membership/entitlement checks, clinic-scoped repositories and audit tests. Rules are NOT a filtering engine.
- Firestore serializable transactions can retry or abort on contention; all reads precede writes; transaction closures must be pure of external calls. Server SDK transactional behavior, timeouts and query indexes must be tested with real concurrent requests.
- Cloud Tasks is at-least-once; task scheduling cannot exceed **30 days ahead**, and its task-name dedupe does NOT provide permanent business-level idempotency. Persist job/outbox generation and schedule horizon in Firestore.
- Cloud Functions are stateless; no in-memory queues, timers, listener registries or process-local locks are authoritative across scaled instances. Replace every 30-second worker interval with a scheduled sweeper.
- Firebase App Hosting supports pnpm/Turborepo but must be verified against **apps/admin** workspace root, Node/pnpm versions, locked builds, MUI SSR, required env variables, security headers, and Firebase App Hosting supported regions. Avoid old Next.js frameworks-on-Hosting experiment.
- Firestore indexing, listener reads, fan-out, 1-MiB document limit, write hot spots, query limits and backup pricing require explicit budget/load tests.
- Firebase Auth custom claims have 1000-byte payload limits and propagation delay. Do not serialize full clinic membership and permission matrix in custom claims.
- Google Cloud billing budgets are not universally hard spending caps; check project/service eligibility for spend cap enforcement, use alerts regardless, enforce max instances where appropriate.

**References checked 2026-10-13:**

- https://firebase.google.com/docs/app-hosting/frameworks-tooling
- https://firebase.google.com/docs/app-hosting/monorepos
- https://firebase.google.com/docs/app-hosting/costs
- https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- https://firebase.google.com/docs/firestore/pricing
- https://firebase.google.com/docs/firestore/transaction-data-contention
- https://firebase.google.com/docs/firestore/manage-data/transactions
- https://firebase.google.com/docs/firestore/best-practices
- https://firebase.google.com/docs/firestore/security/rules-query
- https://firebase.google.com/docs/auth/admin/custom-claims
- https://firebase.google.com/docs/functions/tips
- https://firebase.google.com/docs/functions/schedule-functions
- https://docs.cloud.google.com/tasks/docs/quotas
- https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks
- https://firebase.google.com/docs/sql-connect

## 4. Proposed repository layout (additive; do not delete legacy implementation early)

```text
apps/
  admin/                     retained Next.js; introduce auth/API adapters
  api/                       retained legacy NestJS source for parity/rollback
  firebase-functions/        NEW: modular 2nd-gen HTTP, scheduled and task handlers
packages/
  contracts/                 shared Zod request/response contracts, errors
  domain/                    NEW: provider-neutral scheduling/state transitions
  firestore/                 NEW: clinic-scoped repositories, converters, indexes
  firebase-auth/             NEW: auth identity/membership adapters (server + client)
  firebase-tasks/            NEW: outbox and deterministic task scheduling
  database/                  retained Prisma for baseline and exports
infra/firebase/
  firebase.json              Emulator and deployment resources
  firestore.rules            default-deny; restricted live projections
  firestore.indexes.json     reviewed composite indexes
  storage.rules              default-deny / narrow allowlist
  apphosting.yaml            root placement following supported conventions
  deployment/                IAM/service accounts, CI, documented GCP setup
docs/firebase/
  FIREBASE_MIGRATION_MASTER_PLAN.md
  FIREBASE_PARITY_MATRIX.md
  FIREBASE_SECURITY_ACCEPTANCE.md
```

Actual location of `firebase.json` and App Hosting config must follow current Firebase CLI requirements; the above is a logical target, not an asserted deploy-ready tree. Keep monorepo pnpm lockfile and pinned runtime. No credentials/production tokens in git, build args or NEXT_PUBLIC variables.

## 5. Data design and consistency model

**Do NOT automatically convert every SQL row into a top-level global Firestore collection.** Group authoritative records by clinic, apply deterministic entity IDs and server-only write paths, and use minimal projections to avoid expensive listeners.

**Proposed collections, subject to query/transaction POC:**

- `users/{uid}` and `identityLookup/{hash}`; `platform/{...}` for plan catalog, platform admins, blueprint catalogs, audit.
- `clinics/{clinicId}` → `members/{uid}`, `permissions/{membershipId}`, `subscriptions/current`, `payments/{id}`, `doctors/{id}`, `services/{id}`, `doctorServices/{id}`, `scheduleRules/{id}`, `scheduleExceptions/{id}`, `patients/{id}`, `appointments/{id}`, `appointmentEvents/{id}`, `doctorDays/{doctorId_date}`, `tokenSessions/{id}`, `tokenEntries/{id}`.
- `clinics/{clinicId}/conversations/{id}` and `messages/{id}`; optionally a minimal `inboxProjections` subset with secure browser listeners. Test pagination, unread counts, conversation ordering, deletion and document growth.
- `clinics/{clinicId}/webhookEvents/{key}`, `outbox/{id}`, `reminders/{id}`, `notifications/{id}`, `whatsappConnections/{id}`, `templates/{id}`, `auditLogs/{id}`, `portalGrants/{id}`, `portalSessions/{id}`, `portalChallenges/{id}`, `portalIntents/{id}`, `idempotency/{id}`, `purgedMessageReferences/{id}`, `deletionJobs/{id}`.
- Global `providerPhoneLookups/{hash}` and `uniqueKeys/{hash}` contain only minimal stable ownership pointers; never public-read these.

**Model disposition:** all 41 exact Prisma model names, migration target and unique constraints are in the parity matrix; preserve relational cardinality and referential deletion behavior through transaction checks and asynchronous audited cleanup.

**Atomicity:**

- Write a dedicated **doctor-day gate** document per doctor + local date. Every appointment create/cancel/reschedule, capacity-affecting change, doctor mode switch and queue allocator MUST read and update the relevant gate as part of an authoritative server transaction. Re-check overlap (including service duration, breaks, timezone and statuses) within the same transaction; for a reschedule affecting two days, lock/read both gate docs in canonical sorted order. No unsynchronized bypass route.
- Gate documents hold revision and small metadata, not growing arrays of appointments. Use indexed appointment queries / occupancy bucket strategy validated under real Firestore concurrency. If query-vs-gate isolation or throughput cannot be proven, stop and use SQL fallback.
- Token allocation must atomically read and increment a session counter, allocate an appointment + queue entry + audit/outbox identity. Include expected-current-entry version in call/advance actions. No token number reused after cancellation. Handle retry exhaustion as a conflict/retryable error, not success.
- Every uniqueness constraint gets a dedicated deterministic unique-key claim doc with canonical key serialization + SHA256 namespacing. Create/update claims in the same transaction and release only with the correct owner. This covers clinic slug, email/loginId identity, clinic-patient phone, provider phone ID, plan code, booking reference, message provider ID, payment idempotency key, conversation tuple, and others.
- PostgreSQL FK ON DELETE CASCADE/RESTRICT behaviors do not exist automatically in Firestore; implement explicit blocked soft-delete, deletion intents, resumable page-limited cleanup, tombstones and independent audits. Never report purge success before completed verification.
- Firestore has no relational joins. Implement explicit projection strategy with a documented staleness budget and backfill/rebuild jobs, plus reference validation within authoritative transactions. Never use projection values to grant permissions or reserve appointments.
- Time: use UTC Firestore Timestamp for instants, `YYYY-MM-DD` localDate, `HH:mm` civil times, IANA timezone; serialize APIs through current Zod contracts and preserve error/status codes. Money: integer minor unit with documented currency scale, preserving current fee semantics.

## 6. API/identity migration contract

Preserve existing `/api/v1` shape and DTO validation initially through an HTTP Functions/NestJS adapter. Do not rewrite frontend and backend simultaneously. Preserve exact error codes, status mapping, pagination, filters, optimistic mutations, doctor mode flags, account activation, password reset and portal surface.

**Firebase Auth decision gate:** prototype email+password, legacy `loginId` (not necessarily an email), platform-provisioned owner/staff invitations, forced password change, email verification, password reset, doctor linked identity, cross-clinic membership, disabled users and Platform Owner permanent-delete re-auth. Options:

- **Preferred if parity passes:** Firebase Auth for session issuance, with server-controlled `users/{uid}` profile and membership registry, low-cardinality custom claims (identity/platform only), current-membership reads for high-risk routes, token revocation plus revocation-version guard for strong immediate restrictions.
- **Transition:** preserve existing identity flow behind a verified server adapter while Firestore backend migration is tested. Must remain entirely server-side; do not expose auth credential hashes. This is a staged migration, not duplicate sources of truth.
- If loginId sign-in cannot be mapped safely without account enumeration or privilege confusion, do not enable Firebase Auth replacement. Never create synthetic email addresses or use phone numbers as passwords.

Do not put patient portal access in generic staff Firebase accounts. Keep scoped, opaque expiring grant/session tokens, hashed at rest; CSRF, Origin checks, OTP rate limit, WhatsApp-approved authentication template, OTP HMAC pepper, step-up window, action intents, one-use tokens and idempotent result replay must be equivalent.

## 7. WhatsApp webhook and messaging design

1. Meta calls stable **HTTPS function** `GET /webhooks/whatsapp` for challenge; preserve platform-level + connection verification semantics (see source).
2. `POST` reads the **unaltered raw Buffer**, verifies `X-Hub-Signature-256` using app secret constant-time comparison, validates parsed payload, resolves registered phoneNumberId → clinic connection, checks allowed payload size, and persists normalized per-event durable records with deterministic provider keys.
3. Acknowledge only after durable record is committed. Task enqueue can happen after commit; a scheduled reconciler scans unqueued persisted records and submits tasks. Avoid acking an event that cannot be recovered; avoid duplicate enqueues becoming duplicate processing.
4. Authenticated Cloud Task handler conditionally claims work through Firestore transaction + lease/fencing token; processes inbound state machine exactly once _logically_ under provider event ID. Atomic conversation/appointment/message staging; no Meta network calls within Firestore transactions.
5. Outbound outbox states `QUEUED/NOT_STARTED → SENDING → ACKNOWLEDGED`, `FAILED` or `UNCERTAIN`. If provider outcome was ambiguous after request, do not automatically resend. Only correlated status callbacks or explicitly audited manual reconciliation may settle uncertainty. Preserve provider message ID and current customer service window/template policy.
6. Retries use task backoff, bounded attempts, dead-letter-like failure ledger, scheduled replay scan, throttling and dispatch rate controls. Cloud Tasks task-name dedupe is only a secondary safeguard.
7. Preserve Embedded Signup, WABA subscription, credential validation, secure six-digit registration PIN, phone register before CONNECTED, key-versioned envelope encryption + rotation, disconnect tombstones, app review testing, and per-clinic phone ownership. Tokens remain encrypted at rest in server-only documents, or scoped Secret Manager references if reviewed.
8. HUMAN/BOT handoff, staff replies, read receipts, delivery-status out-of-order events, stale interactive payloads, provider rate limits, retries and template approval all receive parity tests.

## 8. Durable reminders and background tasks

- Appointment creation/update transaction records reminder intents and generation; no scheduling network call inside transaction. Worker/task dispatcher enqueues from committed outbox.
- For schedule dates ≤30 days, Cloud Tasks may schedule direct delivery; for appointments beyond 30 days, a periodic scanner enqueues only when inside the task horizon. All reminders stored in authoritative Firestore; never rely on Cloud Tasks as the sole ledger.
- Generation-based revalidation before every reminder task: clinic still active, appointment still same date/doctor/status, template approved, reminder not superseded, patient allowed, subscription policy still permits, correct timezone, and no existing send outcome. Cancel superseded task opportunistically; correctness depends on validation, not task deletion.
- Replace BullMQ repeat jobs / dispatcher 30-second process-local timers with scheduled functions. Choose sweep cadence based on required SLA and Cloud Scheduler costs; initial acceptance default ≤5 minutes recovery, adjustable and load-tested. Monitor lag, duplicate tasks and stuck state.
- Task request authenticated by OIDC/IAM; reject public clients and spoofed task headers. Persist immutable job identity, attempts, lease expiry, generation, error class, and terminal status. Ensure dedupe/recovery after function crash at every boundary.
- Pub/sub-like Redis live events become Firestore read projections; publish after commit. Never broadcast credential fields, OTP, outbound auth headers, or patient info outside an authorized clinic. Measure billed initial reads, updates, reconnects and idle listener cost.

## 9. Security/compliance/operations

- Distinct Firebase projects for `dev`, `staging`, `production`; use local emulator project IDs such as `demo-clinic-firebase`. Separate billing, Meta test accounts, storage, domains, service accounts, secrets and staff permissions. Never point emulators accidentally at production.
- Default deny Firestore and Storage Security Rules. Prefer all authoritative CRUD via Functions; expose only minimal read projections to authenticated staff. Require active server-authorized clinic member on every read via rules or server ACL. Rule test every role, suspended clinic, disabled member, downgrade, stale token and sibling clinic access.
- Firebase Admin SDK bypasses Security Rules. Enforce the same clinic scope/permissions/plan entitlements in EVERY server module; no “service account makes it safe” shortcuts. IAM least privilege between public webhook, staff API, task sender and task handler; App Check is defense-in-depth, not identity/authorization.
- Require data-minimization and retention catalog for messages, event payloads, OTP, patient contacts, failed jobs, audit, deleted and purged references. Evaluate India data handling and vendor agreements before real patient data; do not assert certifications/compliance automatically.
- Encrypt Meta credentials with versioned keys; separate signing secrets and OTP pepper; rotate safely; secret access controls/audit. Mask phone numbers, never log payloads or secrets in structured request logs.
- Cloud Monitoring: signed webhook rejection, queue age, task retries, send-uncertain gauge, reminder lateness, listener errors, auth denials, backup health, Firestore operations, per-clinic usage and cost, and Cloud Functions error/latency rates.
- Backups/export + periodic tested restoration for Firestore and Auth metadata; test after purge; account for chargeable backups/PITR and document index restoration. Recovery plan includes frozen writes, collection/identity import order, index/rules rollout, replay of pending outbox without double sending, and checksum comparison.
- Cost budget per scenario: internal testing, 10 clinics, 50 clinics, 100 clinics and peak WhatsApp traffic; model Firestore reads/writes/listeners, Functions CPU/requests, App Hosting build/egress, tasks, scheduled functions, secrets, logs, storage and Meta fees. Record hard monthly alerts and eligible spend caps, task/instance quotas, abuse limiters. Cost savings are an experiment outcome, not assumption.

## 10. Sprint-by-sprint execution (dependency and go/no-go gates)

| Sprint                                | Work packages                                                                                                                                                                                                                               | Required exit artifacts                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **S00 — Baseline freeze**             | Pin main SHA, inventory all 41 models + 32 migration.sql files and the migration lock file, API route/status/error inventory, test fixtures, live deployments/secrets map (without values), known test failures, Git branch guardrails.     | Signed parity inventory and green baseline CI evidence; blockers logged.                                 |
| **S01 — Architecture/cost spike**     | Benchmark Firestore transaction contention, doctor-day gate, overlapping variable-duration slots, 100-way token allocations, webhook dedupe + crash, task unknown-send, SQL fallback + Firebase SQL Connect cost. Region/billing selection. | Written A-vs-B decision, monthly cost scenarios and security threat model. **No-go if parity unproven.** |
| **S02 — Firebase foundations**        | Emulator, dev/staging projects, IAM, Secret Manager, structured logging, Functions 2nd-gen minimal route, App Hosting monorepo build, branch-only CI.                                                                                       | No real credentials in repo; all environments isolated; repeatable deploy and rollback.                  |
| **S03 — Data contracts/repositories** | Schema converters, runtime validation, 41-model mapping, all unique claims/indexes, Firestore indexes, idempotency records, snapshot export/import fixtures, delete/restrict policy.                                                        | Full model/unique parity tests; no accidental cross-clinic queries.                                      |
| **S04 — Identity and permissions**    | Firebase Auth candidate or transition adapter, owner activation, passwords, memberships, clinic guard, role matrix, plans, entitlements, suspended states, doctor-self.                                                                     | Security rule and API tests across every role/status/clinic; revoked rights take effect.                 |
| **S05 — Clinic catalog**              | Clinic settings/timezones/open hours, doctors, services, associations, breaks, exceptions, schedule inheritance, fee formatting, validated availability API.                                                                                | Slot calculations match baseline across boundary dates.                                                  |
| **S06 — TIME_SLOT booking**           | Doctor-day gate, transactional overlap checks, appointment event/audit/outbox, manual/WhatsApp booking, confirm/cancel/reschedule, idempotency.                                                                                             | 100-way race tests; no overlap or orphan side effects; parity fixtures.                                  |
| **S07 — TOKEN_QUEUE**                 | Session derivation, monotonic token counter, expected-current CAS, call/complete/no-show/close, token reschedule and mode switch blocks.                                                                                                    | 100-way allocation, never-reused tokens, no skipped current patient.                                     |
| **S08 — WhatsApp connection**         | Meta provider adapter, signup, encrypted credentials, WABA subscription, phone registration, template/blueprint setup, disconnect/rotation.                                                                                                 | End-to-end Meta test phone onboarding including failure/retry paths.                                     |
| **S09 — Webhook/bot**                 | Raw-body signature, durable event store/dedupe, conversation state, booking flows, interactive responses, two-clinic mapping, human handoff.                                                                                                | Duplicate/out-of-order events and 2-clinic simulation parity.                                            |
| **S10 — Outbox and messaging**        | Cloud Tasks, staging, claim leases, retry/failure ledger, uncertain send, provider statuses, read receipts, 30-day horizon constraints.                                                                                                     | Fault injection at each crash point without duplicate message sends.                                     |
| **S11 — Reminders/notifications**     | Scheduler/sweeper, generation/reconciliation, token-session reminders, notification templates, portal link rotation.                                                                                                                        | No obsolete reminders/links; downtime catchup and timezone tests.                                        |
| **S12 — Patient portal**              | Grant/session/OTP CSRF, step-up, action intents, replay digest, cancellation/reschedule, token appointments, template-auth failures.                                                                                                        | Full portal abuse, replay, expiration and concurrency suites.                                            |
| **S13 — SaaS commercial & reporting** | Clinic provisioning, plans/versioning, features, subscriptions, payments/idempotency, reports, dashboard aggregations, audit queries.                                                                                                       | Exact plan gates, stable financial totals and tenant isolation.                                          |
| **S14 — Deletion and privacy**        | Archive/restore, password-confirmed Platform Owner purge, FK-equivalent blocker graph, resumable deletion workflows, tombstones and exports.                                                                                                | Referential integrity and privacy tests; interrupted purges recover.                                     |
| **S15 — Frontend/live updates**       | API adapter with preserved DTOs, login/roles, Firestore read-projection listeners, dashboard/inbox and portal UX, no UI regressions.                                                                                                        | All retained cross-browser Playwright / visual / accessibility suites.                                   |
| **S16 — Reliability & cost**          | Saturation tests, CI fault matrix, index audit, load + billing metrics, backup/restore drill, monitoring, security pen-test and abuse tests.                                                                                                | Written SLO/security/cost acceptance, unresolved P0/P1 = zero.                                           |
| **S17 — Staging rehearsal**           | Snapshot migration from testing database, deterministic mapping, count/hash reconciliation, dry-run cutover/rollback, Meta staging validation.                                                                                              | No data discrepancy; rollback tested in isolated environment.                                            |
| **S18 — Controlled opt-in**           | Deploy isolated preview/staging; pilot designated fake-data clinics, then authorized real test clinics; only after signoff change domain/webhook and track alerts.                                                                          | Explicit go/no-go record; rollback window + baseline retained.                                           |

**Sprint ordering:** S00 → S01 is a mandatory investment decision. S02 → S04 foundation. S05 → S07 booking core. S08–S11 messaging. S12–S14 operational modules. S15–S18 verification and rollout. Do not start cloud production cutover merely because frontend renders. Individual task tracking must derive from the detailed acceptance matrix.

## 11. Branch safety and test-first development protocol

1. Branch is created from immutable baseline; keep `main` unchanged. New code only on `feature/firebase-native-migration` or smaller branches from it. Never force-push main.
2. Before any module rewrite, add the **same black-box contract fixture** to both the PostgreSQL baseline and the new Firestore implementation. Expected request→response, DB effects, event effects, error codes and webhook sends must be identical except documented safe adapter differences.
3. Add Firebase Emulator Suite tests but **do not assume emulator behavior matches production** on transaction contention, Tasks retries, credentials, latency or quota. Run controlled real staging tests with fake data as a mandatory gate.
4. Retain and adapt all relevant unit/integration/E2E suites, not just smoke tests. CI must run two lanes: legacy reference lane + Firebase candidate lane. Legacy lane can be retired only after signoff, not during rewrite.
5. Every PR requires format/lint/typecheck/build, API parity, cross-tenant, concurrency and idempotency tests, Firestore Rules tests, task failure injection, secrets scan and dependency audit relevant to files changed.
6. Release stages are branch preview → dev emulator → staging project → optional canary → explicit production. Never share production Meta secrets with preview environments.
7. Require a human-reviewed, versioned model mapping ledger and irreversible change checklist before any import, deletion, credential rotation, domain update or WhatsApp webhook switch.
8. Keep deterministic conversion/export scripts, rollback manifests and count+checksum verification; no dual-live writers and no rollback that creates duplicate sends or loses post-cutover data.

## 12. Go/no-go acceptance: zero unreviewed blockers

- All 41 models mapped, with uniqueness, scope, query, indexes and delete semantics; no orphaned/referenced records after operations.
- API parity: all protected routes have explicit auth/permission/plan guards; expected codes/DTOs preserved.
- Concurrency: **zero** double-booked doctor intervals, duplicate token numbers, skipped current patients, duplicate paid amounts or double-sent uncertain Meta messages in reproducible load/failure tests.
- Full webhook scenarios: invalid signature rejected; known signature accepted and durably ingested; retries, duplicates, statuses, connection mapping, provider failures and replays tested.
- Patient portal: CSRF, origin, OTP, cooldown/attempts, step-up, expiry, replay, same key/different payload conflict, reschedules across day and booking mode safe.
- Multi-tenancy: active/suspended/missing membership, plan downgrade, disabled member, doctor-self and Platform Owner; all off-tenant requests fail closed in Functions AND listener Rules.
- Security: no production patient data in testing, zero embedded secrets, credential encryption/rotation, audits survive purges, storage default deny.
- Operational: recover from 1-hour worker/task outage; backup and restore tested; preview domains and Meta callback separately verified; observability/alerts configured.
- Business/UI: acceptance for appointment list, doctors/services, schedules, payments, plans, settings, inbox, patient portal, Platform Owner and all supported browsers.
- Cost: measured usage in staging, projected 10/50/100 clinic cost with a clearly stated traffic model, compared against managed PostgreSQL option. Firebase solution must not degrade safety for a lower bill.
- **Final acceptance authority:** human signoff on model parity, Meta migration and irreversible data changes. Docs and green unit tests alone are insufficient.

## 13. Known hard problems / unresolved decisions

1. Firestore doctor-day gate may become a hot document; benchmark peak concurrency and retries before committing.
2. Accurate overlapping variable-duration reservations cannot rely on precomputed start-time-only document IDs.
3. Large cascade/restrict deletions and audit retention require workflow redesign; staged multi-step purge has partially completed failure modes.
4. Firebase Auth does not automatically preserve current custom `loginId`, force-password-change and password-confirmed deletion UX.
5. Cloud Functions stateless model does not have equivalent BullMQ long-running workers/publish-subscribe out of the box.
6. Cloud Tasks at-least-once and 30-day schedule limit require reconciliation + durable ledger and uncertain-send protection.
7. Firestore listener read amplification and high-cardinality queries may defeat low-cost goal; measure on real admin/inbox patterns.
8. Legacy PostgreSQL transaction semantics (FOR UPDATE, SHARE, SERIALIZABLE, advisory locks, foreign keys) need an explicitly reviewed Firestore consistency proof.
9. Firebase App Hosting region, Node/pnpm support, Next.js build behavior and Meta callback stable domain require staging verification.
10. Operational compliance, retention, Firestore backup and cloud budget are decisions, not implied by “serverless.”

**Decision checkpoint template:** For each blocker, record owner, reproduction, alternatives, measured cost/latency, security impact, outcome, test ID and signoff. An unresolved P0/P1 blocks cutover.

## 14. Work tracking / follow-on documents

- [Model and feature parity matrix](./FIREBASE_PARITY_MATRIX.md) — every Prisma model, cross-feature dependency, current source path and mapping/verification.
- [Security, reliability and acceptance test catalog](./FIREBASE_SECURITY_ACCEPTANCE.md) — adversarial tests, exact scenario coverage and staged deployment/rollback.
- [Baseline repository](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/tree/main) and [migration planning branch](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/tree/feature/firebase-native-migration).

**Next implementer action:** Review the executed S00/S01 artifacts below. Do not delete `packages/database`, BullMQ, Redis, or the legacy API; do not merge to main; do not create a Firebase production project with patient data before architecture gate approval.

## 15. Executed S00/S01 findings — 2026-10-13

The user authorized additive local implementation of S00/S01. Planning-only
statements earlier in this document describe the original baseline, not the new
isolated spike. No existing architecture was replaced.

- [Repository audit](S00_REPOSITORY_AUDIT.md), [API/model register](S00_API_MODEL_REGISTER.md),
  machine inventory, shared contract/error snapshots and runtime Swagger export
  map all 41 models, 32 SQL migrations and 153 HTTP/SSE operations.
- [S01 decision](S01_ARCHITECTURE_DECISION.md): retain PostgreSQL; full Firestore
  rewrite blocked by non-repeatable 100-way token/task/processor liveness.
- [Hosting feasibility](FIREBASE_HOSTING_FEASIBILITY.md): executed static export
  supports the existing client UI; default web.app plus unrelated API is unsafe
  for existing Strict cookie refresh. Same-site custom-domain staging is required.
- [Capability review](FIREBASE_CAPABILITY_REVIEW.md): Google Cloud runtime support
  and Firebase CLI support Node24 gen2 despite older Firebase manage-functions
  prose; use Node24 and verify its deployed build. App Hosting lacks listed India region; Classic CDN
  is a lower-cost frontend candidate. Storage requires Blaze; Auth Argon2/loginId
  parity needs a verified bridge rather than invented email identities.
- [Costs](FIREBASE_COST_COMPARISON.md) include reproducible workload assumptions,
  storage/backup/listener/write amplification and independent Meta charges.
- [Executed results](FIREBASE_POC_TEST_RESULTS.md) retain initial failures/reruns,
  emulator limits and outstanding real-cloud gates. The spike is not full parity.
- [Execution backlog](MIGRATION_EXECUTION_BACKLOG.md) and ADR024 separate local
  work from paid staging and production cutover. Next recommended package is
  managed PostgreSQL/compatible backend staging comparison; do not start S03
  relational rewrite until reviewed G1 acceptance.
