# S00/S01 executed test results — 2026-10-13

Source baseline: `eb4f04d9d062515a1e49e9c8c34a3bbfd1d72389`; underlying product
`978c639e819104d965853d7752803509dcc9edeb`. Branch exclusively
`feature/firebase-native-migration`. This report accompanies the sprint commit;
no hosted CI URL, cloud release or production-readiness result exists.

Environment: Windows, Node 26.7.0, pnpm 11.16.0, Firebase CLI 15.33.0, Firebase
Admin 14.5.0, client SDK 13.0.0, Rules testing 6.0.0, portable Temurin Java 21,
Firestore emulator 1.22.0. Firebase project `demo-clinic-firebase-poc`, loopback
Firestore 8180/Auth 9199. Hosting uses `demo-clinic-firebase-hosting` on 5108.
Only synthetic fixtures were used; no production credentials or clinic data.

## Legacy reference verification (actually executed)

| Command                                                                                                                       | Result                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm install / frozen lock verification                                                                                       | Passed after explicitly disabling optional Firebase util/protobuf/re2 build scripts; no production package version changed, optional peer resolution changed in lockfile                                                                                    |
| pnpm lint                                                                                                                     | Pass after fixing new-package lint findings                                                                                                                                                                                                                 |
| pnpm typecheck                                                                                                                | Pass, strict workspace checks                                                                                                                                                                                                                               |
| pnpm build                                                                                                                    | Pass, all affected workspace apps/packages; normal Admin standalone preserved                                                                                                                                                                               |
| pnpm test                                                                                                                     | First run failed 2/213 Admin tests under concurrent host load; other package suites passed. Full Admin rerun passes 213/213; combined legacy totals 483 tests (154 API, 213 Admin, 83 contracts, 22 database, 10 config, 1 UI), plus 4 new spike unit tests |
| pnpm --filter @clinic/admin exec vitest run components/login-panel.spec.tsx components/token-queue/token-queue-panel.spec.tsx | 7/7 pass in focused rerun; initial failures retained below                                                                                                                                                                                                  |
| pnpm db:deploy                                                                                                                | All 32 migrations applied to fresh disposable clinic_firebase_s00_test                                                                                                                                                                                      |
| pnpm --filter @clinic/api test:integration                                                                                    | 239/239 pass, 35 files                                                                                                                                                                                                                                      |
| pnpm --filter @clinic/database test:integration                                                                               | 13/13 pass, 3 files                                                                                                                                                                                                                                         |
| pnpm --filter @clinic/api test:e2e                                                                                            | 6/6 pass                                                                                                                                                                                                                                                    |
| S00 OpenAPI metadata export                                                                                                   | 132 paths / 153 operations; AST route list matches after colon→OpenAPI parameter normalization, including SSE and unprefixed health/Meta/metrics                                                                                                            |

Persistence/E2E used independent temporary Docker containers
`clinic-firebase-s00-postgres` (127.0.0.1:55432) and
`clinic-firebase-s00-redis` (127.0.0.1:56379), not the existing clinic database or
Redis. The read-only OpenAPI exporter also refuses any other database. Its first
tsx source run could not emit Nest decorator metadata; exporting from the built
API succeeds without changing domain code.

Initial Admin failures: login-panel expected “No clinics yet” before the UI
settled, and token-queue-panel exceeded its 5s timeout under concurrent checks.
No test expectation/timeout was weakened. Both focused rerun and subsequent
complete Admin run pass. This is rerun evidence, not a claim the initial failure
never happened. The full monorepo unit run itself was not retroactively marked
green; counts combine observed passing package runs.

## Firebase emulator proof

Command (with emulator env set):
`pnpm --filter @clinic/firebase-poc exec vitest run --config
vitest.integration.config.ts --reporter=verbose`.

**Final full run: 22 passed, 3 failed, 25 total, 58.70s. No tests skipped.**
All concurrent requests are drained with allSettled before fixture resets.
Unit command `pnpm --filter @clinic/firebase-poc test`: 4/4 passed.

| Scenario / acceptance IDs                          | Observed result                                                                                                                                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| BOOK-001/012/013, 100 same-interval requests       | Pass: exactly one appointment/event/outbox commit, ~8.65s batch. Losers may return SLOT_UNAVAILABLE or stable POC_CONTENTION_EXHAUSTED; result proves safety, not low latency                                                              |
| BOOK-002 variable-duration overlap                 | Pass: 45-minute 08:00 vs 30-minute 08:30 cannot both commit                                                                                                                                                                                |
| BOOK-004/005/006 adjacent/cancel/reschedule        | Pass: adjacent reservations succeed, cancellation frees capacity; losing reschedule keeps original occupancy; reschedule vs new booking has one winner and matching generation                                                             |
| TOKEN-002/003 rollback and cancelled token         | Pass separately: rollback creates no entry/counter increment; cancelled number not reused; idempotent allocation returns original token                                                                                                    |
| TOKEN-004 stale concurrent advance                 | Pass: one advance per expected version, lowest waiting token selected, third patient remains waiting                                                                                                                                       |
| TOKEN-001 100 concurrent allocations               | **FAIL:** 100/100 requests exhausted the bounded transaction retry budget in final run. No token-liveness proof; queue admission architecture not accepted                                                                                 |
| SEC-001/005/006/011/012                            | Pass for reduced spike schema: sibling-clinic mutation denied, live permission/feature change denies next operation, protected browser reads/writes denied, own projection read allowed                                                    |
| SEC-016 listener revocation                        | Pass after membership disable plus projection update. First test waited for dependency-only invalidation and timed out; final proof explicitly forces a subsequent projection update. Immediate idle-listener revocation is still unproven |
| Firebase Auth                                      | Pass: email/password emulator sign-in and verification; forged token and disabled identity rejected. Arbitrary loginId/Argon2/invitation/full session parity not claimed                                                                   |
| WEB-002/003/004/009/010/011                        | Pass: raw HMAC rejection, unknown phone no writes, individual normalized events/job ledger, injected function rollback, lost-task recovery and HUMAN suppression                                                                           |
| WEB-007 100 duplicate processor invocations        | **FAIL:** ingestion completed but processor replay fan-out exhausted transaction retries. A prior run passed; not repeatable acceptance                                                                                                    |
| TASK-001/003 local verifier/due/generation         | Pass for fake verifier only: forged identity/stale/early task denied. Real Google IAM/OIDC is not emulated                                                                                                                                 |
| TASK-002/MSG-003 100 duplicate reminder executions | **FAIL:** 100/100 executions exhausted transaction retries; does not prove useful dispatch liveness under bursts                                                                                                                           |
| REM-001/002 claim-time cancellation                | Pass: cancellation/generation change between claim and final check suppresses send. Cancellation after actual network dispatch is explicitly not covered                                                                                   |
| MSG-005/006/009 unknown/stale SENDING              | Pass: timeout after possible acceptance becomes UNCERTAIN; subsequent replay/expired SENDING never auto-sends again                                                                                                                        |
| MSG-002 bounded known rejection                    | Pass: three attempts then visible FAILED; no infinite retries                                                                                                                                                                              |
| Function failure/recovery                          | Pass: thrown processor transaction persists no partial message/outbox; claimed pre-send crash resumes after lease without duplicate send                                                                                                   |
| PORT-007/008/009 reduced intent replay             | Pass final run: 100 replays, one event/result; changed digest, new key after use and wrong session rejected. Previous run had retry exhaustion; full OTP/CSRF/session/appointment commit parity remains pending                            |
| TASK-005 horizon unit                              | Pass: >30-day intent remains outside task horizon until later; actual Scheduler scan/Cloud Tasks scheduling not deployed                                                                                                                   |

Earlier complete runs produced 7/23, then 6/24 and 3/24 failures. Their findings
led to bounded retry classification, explicit concurrent-request draining,
separate rollback tests and an honest revocation boundary. The final three
contention failures remain active assertions; CI fails on them. No source test is
skipped or changed to “pass” by serializing the 100 requests.

## Hosting and browser evidence

Static build succeeded with the original app, a constant robots route marked
static only in the disposable copy, and every required asset verified. Production
standalone build also passes. Initial browser run passed 22/24; subsequent
four-browser run passed 66/96, with 24 Firefox launch failures and two fixture/
header failures per functioning browser. No Firefox browser page was created:
`browserType.launch: spawn UNKNOWN` is a host runtime blocker.

The disabled design preview was fixed by rebuilding with its existing test-only
flag. Header investigation found Firebase CLI's Superstatic glob-slasher turns
URL paths into Windows backslashes, causing glob header match failures. The POC
now emits official RE2-compatible header regexes that match both slash forms;
dependencies were not patched. Actual HTTP CSP/no-store/no-referrer and asset
assertions pass in Chromium, Edge and WebKit. Final three-browser full run:
**71/72 passed**, with one WebKit empty-availability/discard journey failure;
focused rerun outcome is recorded below. Earlier failed runs remain evidence,
not silently reclassified. Firefox's 24 launch failures remain an environment gap.

Focused rerun of the WebKit case passed **1/1 in 8.0s** with unchanged test and
app code. The full-run failure was the sign-in button click waiting for stability,
before availability behavior was reached. Thus all 72 selected Chromium/Edge/
WebKit cases have passing execution evidence, while the complete final sweep
itself remains 71/72 rather than retroactively green. No Firefox pass is claimed.
Changed-file Prettier, explicit infrastructure/config/export-script ESLint,
workspace lint/strict typecheck, frozen install and `git diff --check` pass.

Browser fixture tests intercept API requests; they verify exported routing,
hydration/MUI/accessibility/workflows, **not** live cloud/API/cookie integration.
Real same-site custom-domain HTTPS acceptance still needs an isolated project.

## Gate decision and external dependencies

G0 local audit/reference evidence is produced; human inventory signoff and hosted
CI still pending. **G1 fails local contention/liveness acceptance; full Firestore
rewrite remains closed.** Recommended next: managed PostgreSQL/Cloud Run staging
cost and worker-lifecycle proof, plus Firestore contention investigation if still
desired. Preserve VPS/legacy rollback until reviewed architecture acceptance.

External requirements, after local work: explicitly approved isolated Firebase/
Google Cloud project and billing; least-privilege IAM/service accounts; approved
region and budget; same-site staging DNS/TLS; genuine Tasks OIDC/Scheduler; Meta
test number/template access for later messaging acceptance. No real external
service was invoked. Emulator does not prove production locking/latency/indexes,
regional runtime support, durability, billing, IAM or phone delivery.

## Reproduce and retained evidence

Use packages/firebase-poc/README.md; emulator CLI sets env automatically with
`pnpm --filter @clinic/firebase-poc emulators:test`. Hosting commands are in the
feasibility report. The CI candidate lane repeats the same assertions and has no
deployment/credentials. Raw local logs are ignored under `.firebase-hosting-poc`
and package debug outputs; this report records only synthetic sanitized totals.
