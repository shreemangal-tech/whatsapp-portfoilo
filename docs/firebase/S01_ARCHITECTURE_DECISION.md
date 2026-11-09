# S01 architecture decision — 2026-10-13

Status: local spike implemented; **full Firestore rewrite not authorized**.
See [executed results](FIREBASE_POC_TEST_RESULTS.md) and
[backlog](MIGRATION_EXECUTION_BACKLOG.md). This decision supersedes neither the
legacy operational ADRs nor PostgreSQL's current authority.

## Decision

Preserve PostgreSQL/Prisma and the NestJS modular monolith. Prefer Classic Firebase
Hosting for the web frontend if its static/browser/security gates pass. Evaluate a
managed PostgreSQL deployment before accepting the risk and engineering cost of a
41-model Firestore rewrite. Cloud Run is the compatible managed backend candidate;
the existing BullMQ worker and Redis still require a supported worker lifecycle
until durable task-adapter parity is accepted. No dual authoritative database.

`packages/firebase-poc` is a private emulator-only package. It cannot initialize
against ADC or a real project. Its fixture handlers are never registered in the
existing API, worker, Admin, OpenAPI or patient portal. No cloud deployment config
for paid Functions is included. Production APIs/contracts are unchanged.

## Spike design and boundaries

- Minute occupancy documents plus doctor/local-day revision gate protect bounded,
  minute-aligned variable-duration intervals. Shared membership/clinic/user and
  doctor/patient state is read transactionally. Appointment/event/outbox writes
  commit together. Cancellation releases buckets and increments generation;
  reschedule acquires new occupancy before committing old release. Cross-day and
  > 180-minute intervals deliberately fail closed as unproven. This is not the
  > full inherited-schedule/fees/lead-time engine.
- Session counter plus appointment/entry/event commits token allocation together;
  replay returns the original token. Current-entry/version transactions choose
  the lowest waiting token and reject stale advance. No automatic token reuse.
  Cross-session token reschedule and all lifecycle blockers still require parity.
- Raw-byte HMAC and a strict inbound-only mock Meta envelope normalize stable
  provider IDs into global dedupe records, with stored phone ownership and a
  clinic job ledger atomically. Processor failure rolls back inbound/outbox;
  bounded recovery consumes persisted jobs. Full legacy parser/status/sign-up and
  bot state machine are retained, not reimplemented in this spike.
- Reminder task harness authenticates through an injected verifier, claims work,
  checks generation/state/due time, rechecks after claim, sends outside the
  transaction, and persists provider ID. Known rejection retries are bounded;
  ambiguous send or expired SENDING becomes UNCERTAIN and is never auto-resent.
  The fake verifier is not Google OIDC verification. Cloud Tasks creation,
  Scheduler catchup and genuine IAM are staging gates.
- Auth emulator proves email/password ID token verification and disabled identity
  rejection. Server state, not stale custom claims, grants clinic access. Rules
  expose only read-only synthetic inbox projections with live membership/user/
  clinic checks; sensitive collections remain denied. Full legacy role overrides
  and entitlements are not represented by the reduced spike permissions.
- Portal test isolates atomic one-use intent and digest replay. Existing grant,
  OTP, CSRF, step-up, expiry and actual appointment mutation remain authoritative.

## Important findings

The first 100-way emulator run exposed lock/contention exhaustion, failed token
liveness and a listener-revocation timeout. Increasing retry time is not evidence
of affordable throughput. Capture final observed results and real-cloud p50/p95,
retry/write/read counts before accepting this design. A no-double-booking result
does not by itself demonstrate token liveness, fairness or operational usability.

Minute occupancy costs scale with duration: a 30-minute appointment creates at
least 30 occupancy writes plus gate/event/outbox/entity writes. A 180-minute
reschedule may touch up to 360 occupancy documents plus metadata. This bounded
experiment is deliberately not an automatic production schema choice.

No database can atomically commit an external Meta send. Cancellation immediately
after the final database check may race a network send; the test proves
cancellation during the claim/pre-send phase, not impossibility after dispatch.
Define the send/cancel linearization contract and audit UI before migration.
Unknown provider outcomes require reconciliation rather than exactly-once claims.

## Firebase Auth parity decision

The current password format is Argon2id, while Firebase's documented import
algorithms do not advertise Argon2. Firebase Auth also has no native arbitrary
loginId password flow matching our staff identities. Do not invent email aliases,
silently replace passwords, or expose lookup/enumeration paths. Candidate bridge:
retain server Argon2/loginId verification and current session controls, issue
Firebase custom identity tokens only after authorized authentication, and use
current server membership/revocation state. Alternative: authorized progressive
password migration/reset for deliverable-email identities. Both need invitation,
forced change, password-confirmed purge and multi-clinic tests before switching.
[Official import documentation](https://firebase.google.com/docs/auth/admin/import-users).

## Staging gate (synthetic data; billing approval required)

Select an isolated project and compatible backend/database region. Run 100-way
same-slot and variable-duration races, 100 token allocations and stale queue
advances across multiple function instances; measure conflicts, latency and cost.
Deploy a private task handler and real least-privilege service account OIDC; test
wrong audience/identity, dispatch replay, crashes before/after remote acceptance,
30-day horizon and recovery after 1h outage. Validate rule dependency revocation
on live listeners, all roles/plan changes, token revocation and cache teardown.
Execute portal OTP/CSRF/step-up and unchanged contract fixtures against both stores.
Complete backup/restore and cutback rehearsal. No project or paid resource was
created during this sprint; unresolved gates keep SQL as source of truth.
