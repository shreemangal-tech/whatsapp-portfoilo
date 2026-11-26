# Integration execution report

Status: IN PROGRESS. P0–P3 are not acceptance-complete or production-ready.

## Baseline recorded on 24 November 2026

- Original checkout: `main`, `fdc061a52c79d6a37a907c3a84a21e0188df8155`.
- Integration base: P3 `141ff465915368a675ed9b142283e1b07a7e1480`.
- Working branch: `codex/portfolio-full-architecture-completion`.
- Fetch succeeded. Git `merge-base --is-ancestor` returned 0 for P0→P1, P1→P2, P2→P3. `rev-list --left-right --count origin/main...P3` returned `0 59`. No duplicate merges, main changes or deployment.
- Existing untracked `SYSTEM_ARCHITECTURE_AUDIT.md`, `infra/scripts/evaluate-portfolio-pipeline.mjs` and `infra/scripts/evaluate-portfolio-verifier.mjs` belong to the original workspace and are preserved.
- Architecture source found at `C:/Users/LENOVO/Downloads/WhatsApp_Portfolio_Final_Architecture_Package.zip`: 19 entries, CRC check passed. Core modular specification, contracts, all 126 test scenarios, historical blueprint/principal/memory/unified reports and four embedded reference diagrams inspected. Historical source claims, model prices and simulated measurements are not treated as verified production facts. Repository source review is ongoing.
- Node v26.7.0, pnpm 11.16.0, Docker 29.6.2, Compose v5.3.1. Node satisfies repository >=24 constraint; CI targets 24. GitHub CLI is unavailable; connected GitHub tools support read-only investigation.

## Executed baseline checks

Logs are local ignored `.codex-completion-*.log` files. Summaries below do not certify the original acceptance matrix.

| Command                                   | Actual result                                                         | Evidence                            |
| ----------------------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| `pnpm install --frozen-lockfile`          | PASS                                                                  | `.codex-completion-install.log`     |
| `pnpm db:generate`                        | PASS, Prisma 7.9.1                                                    | `.codex-completion-generate.log`    |
| `pnpm typecheck`                          | PASS, 18 Turbo tasks, 12 cached                                       | `.codex-completion-typecheck.log`   |
| `pnpm test`                               | PASS, 14 Turbo tasks, 11 cached; API 858 and admin 234 tests executed | `.codex-completion-unit.log`        |
| `node --test infra/scripts/p3/*.test.mjs` | PASS, 32/32 native tests                                              | `.codex-completion-p3.log`          |
| `pnpm format:check`                       | FAIL, 68 files including one pre-existing untracked audit             | `.codex-completion-format.log`      |
| `pnpm lint`                               | RUNNING                                                               | `.codex-completion-lint.log`        |
| `pnpm db:deploy`                          | PASS, all 61 migrations on new disposable database                    | `.codex-completion-migrations.log`  |
| Database/API integration                  | RUNNING; database package 16/16 passed                                | `.codex-completion-integration.log` |

Disposable database: `portfolio_completion_test` on local PostgreSQL. Redis tests select database 14. No existing application database migration, reset, flush, preview container restart or live provider call was authorized or performed by this integration work.

## Confirmed integration gaps

Production webhook processing still invokes the existing planner/automation/outbound path. `DurableTurnStore` and `ContextBuilder` are staging classes with no production caller. `ObjectiveHistorySearch` is not connected to the ContextBuilder. Rehearsal seals explicitly deny delivery and must retain that property. Transaction-local tenant configuration does not establish RLS: no RLS security certification follows from that wrapper's tests.

See `MASTER_ISSUE_REGISTER.csv` for evolving findings. Final architecture, security, hardcoding, acceptance, performance/cost and rollout deliverables remain open. No production readiness, paid benchmark result, pilot, performance target or complete architecture integration is claimed.

## Historical CI investigation

Connected GitHub API reconfirmed run `45415177485` at `d270a2de2be7805877339baffca7ef2d9927d871`: both validate and admin-browser failed without steps/log URL. Check-run output reports one annotation per job; root-cause investigation is still open. The connector rejected the annotation subresource as an unsupported endpoint. This is an access limitation, not evidence of an application or billing defect. No tests were weakened or removed.

## Baseline restoration checkpoint (in progress)

- Portfolio Chromium browser journeys: **14/14 PASS**, `.codex-completion-browser.log`. These use deterministic browser fixtures and do not establish a live Meta pilot.
- PostgreSQL integration: **316 API + 16 database tests PASS**, including the existing P1/P2 staging suites and actual 50-way calendar gate. The staging tests do not establish production turn routing.
- Formatting corrected in 67 tracked files. The pre-existing untracked audit is preserved and remains outside this checkpoint. No formatter/lint rule or test was disabled.
- High-severity `effect` dependency advisory GHSA-7589-6fvf-x4pw corrected with scoped `effect@<=3.22.0` override to 3.22.1, affecting Prisma configuration and the hookform peer dependency. Lockfile changes are limited to that override and its resolutions. `pnpm audit --prod --audit-level high` now exits 0: two low and three moderate findings remain for assessment. Source: https://github.com/advisories/GHSA-7589-6fvf-x4pw . Compatibility checks after upgrade are running.
- Runtime rehearsal verification now accepts `unknown` persisted data and rejects malformed values without relying on TypeScript literal types; promotion/tampering rejection remains. Six malformed-input regressions added. Other lint repairs preserve runtime guards and existing assertions.
- `FINAL_ACCEPTANCE_MATRIX.csv` contains every original scenario; candidate test mappings are explicitly provisional and no baseline pass is promoted to full scenario acceptance.

## Confirmed hosted-CI blocker

Read-only GitHub REST annotation inspection via the existing local Git credential helper identified the reason both jobs in run 45415177485 never started: **recent account payments failed or the spending limit needs to be increased**. Both job annotations give the same reason. No credentials were printed or persisted. No billing settings were changed and no runner was restarted. GitHub account administration is an external release blocker; local executable validation continues.

## Verified baseline restoration results

- `pnpm lint`: PASS (16 tasks, 12 cached); `.codex-completion-lint-verified.log`.
- `pnpm typecheck`: PASS (18 tasks, 13 cached, API/admin builds included); `.codex-completion-types-verified.log`. An intermediate tuple typing error introduced during lint cleanup was corrected with an explicit pair return type and rechecked; it is not hidden as a baseline defect.
- `pnpm test`: PASS (API 864/864, admin 234/234; other package results in log); `.codex-completion-unit-verified.log`.
- `pnpm install --frozen-lockfile`: PASS after dependency override; `.codex-completion-frozen-verified.log`.
- API E2E: PASS 6/6; `.codex-completion-api-e2e.log`.
- Re-executed P1/P2/tenant-context PostgreSQL suites after lint/dependency fixes: PASS 15/15, verbose evidence `.codex-completion-staging-verified.log`. Database integration rerun: PASS 16/16, `.codex-completion-database-verified.log`.
- Development Compose validation: PASS. Container build is running; container smoke, production Compose/Nginx and full multi-browser acceptance are not yet certified.
- Full `pnpm format:check` now reports only the pre-existing untracked `SYSTEM_ARCHITECTURE_AUDIT.md`. All tracked files pass. That unrelated user file is preserved; this local workspace result is disclosed, not called a clean whole-directory formatting pass.
- Next.js browser-generated `next-env.d.ts` references restored after browser execution.
- A new real-DB regression reproduced INT-009: deleting the queue record while a stale `SENDING` message remains causes `dispatcher.reconcile()` to leave it stranded. `.codex-completion-stranded-red.log` fails at the missing recovered job. Fix and follow-up evidence belong to the next checkpoint; this test is intentionally excluded from the baseline restoration commit.

This checkpoint restores executable tooling and exposes integration work; it does not enable V2 or certify P0–P3 acceptance.

## Current official Meta contract research

Meta's [business-scoped user ID documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids) was retrieved directly on 24 November 2026. It documents portfolio-scoped IDs, phone-number omission, identifier regeneration, authentication-template restrictions and identity changes on the existing messages subscription. This resolves the prior documentation-access gap; actual account/API-version compatibility is still unverified. The separate system-reference/throughput requests were throttled, so they provide no fresh rate-limit verification. No parser, recipient path, phone requirement, webhook URL or BSUID activation was changed.

## Outbound recovery checkpoint — 24 November 2026

The production dispatcher previously scanned only `NOT_STARTED` messages. A lost Redis job could leave a persisted `SENDING` attempt without a worker to classify its outcome. A real PostgreSQL regression reproduced that failure before the fix.

- The existing dispatcher now scans stale unresolved attempts through the existing processor. It marks them `UNCERTAIN` without enqueuing another send or calling Meta. Conditional writes preserve a concurrent receipt or renewed claim. An additive partial index supports this scan.
- Immediately before provider I/O, the processor renews only its exact attempt and checks the original automation revision, conversation mode, active tenant and undeleted customer for bot messages. A recovery scan or owner takeover during preparation prevents that attempt from sending. Provider calls already in flight remain an unavoidable boundary.
- A database exception before provider I/O resets only the same unsent attempt for safe retry. A newer attempt, reconciled receipt or uncertain outcome cannot be reset by that worker.
- The owner inbox displays **Delivery uncertain** with a paused-resend explanation instead of indefinitely displaying **Sending…**. This owner diagnostic adds no customer-facing recovery wording and offers no blind resend.

Actual affected integration result: **72/72 PASS** across outbound and appointment notification suites, `.codex-completion-final-outbound-verified.log`. New regressions cover a lost queue record, delayed/duplicate monotonic receipts, recovery during slow preparation, a pre-send database exception followed by exactly one provider call, and owner takeover after preparation. These are deterministic provider/model fault simulations over real PostgreSQL, not process-kill, network-partition or live-provider chaos certification. Focused Portfolio Chromium journeys, including uncertain delivery at desktop/mobile sizes, passed **3/3**, `.codex-completion-uncertain-browser-green.log`.

The migration image ran as UID 100 and successfully executed `pnpm db:deploy` against the disposable database: **62 migrations, none pending**, `.codex-completion-migration-container-execution.log`. API and migration images built successfully. The API image predates the last owner-takeover predicate; its earlier readiness smoke is not final-source container certification. The normal index build still requires deployment-size/locking review before production approval.

Current-source full integration, lint/typecheck and complete browser results are being collected separately. Earlier successful broad suites are retained as earlier evidence, not silently relabeled as current-source results. Full architecture integration, privacy erasure, RLS, approved copy, real pilot and release acceptance remain open. Paid comparisons remain pending because no spending limit has been authorized; no paid calls have been made.

## Verification scheduling and additional infrastructure checks

Current-source workspace lint passed (16 tasks, 14 cached), `.codex-completion-recovery-current-lint.log`. Production Compose configuration validation passed using an explicit synthetic environment file, without starting the stack. Production Nginx syntax validation passed using a one-day synthetic certificate; the existing `listen ... http2` directive emits deprecation warnings. Evidence: `.codex-completion-production-compose.log`, `.codex-completion-nginx-validation.log`.

The complete Chromium stage passed 104 tests with 15 existing workspace-mode skips. The following cross-browser stage passed 11 and failed four Firefox scenarios while the host had approximately 0.55 GB free physical memory. The first layout trace has no completed browser evaluation response; deletion timed out while loading. This suggests resource contention but does not prove every failure environmental. Full command result remains FAIL. Artifacts and `.codex-completion-browser-full.log` are retained. Firefox is being rerun alone with the same assertions and timeouts.

A concurrently started current-source full integration run hit test timeouts, and typecheck was building Next.js at the same time. Both were explicitly stopped to serialize heavy checks on this 8 GB host; neither aborted run counts as a pass. Logs: `.codex-completion-recovery-current-integration.log`, `.codex-completion-recovery-current-types.log`. No unrelated processes, preview servers or existing containers were stopped.

The unchanged Firefox suite then passed **5/5** in 57.2 seconds when run alone, `.codex-completion-browser-firefox-serial.log`. No source, test timeout or assertion was changed between failed and successful runs. Combined with the initial stage's Edge/WebKit success, all selected cross-browser scenarios have successful evidence, but the original all-at-once command still retains its failed result. Generated `next-env.d.ts` was restored after both browser runs. Remaining heavy checks are now running sequentially.

## Sequential verification follow-up

For recovery commit `5bf49c1f782afce20b679684776f907ef39260fd`, workspace typecheck passed (18 tasks, 15 cached) and unit tests passed (API 864; admin 234 replayed from cache; 14 tasks, 13 cached). Logs: `.codex-completion-recovery-serial-types.log`, `.codex-completion-recovery-serial-unit.log`. The reused disposable database contained a platform-owner fixture created during the interrupted run, before this sequential run started. The provisioning bootstrap therefore returned 409, causing its dependent tests to fail. This result is retained; no application regression or clean full-suite pass is inferred from it. A new disposable `portfolio_receipt_recovery_test` database was created and all 62 migrations applied without resetting the previous database.

A metadata-only check found no configured Meta application credentials, direct provider token or OpenRouter key in this checkout's `.env`; Graph API is explicitly v23.0. This does not establish credential availability in other stores or production. No live account interrogation or paid call followed. Meta's [platform overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform) was retrieved; the dedicated throughput page still returned 429. Account-specific compatibility and pacing acceptance remain open.

## Unmatched receipt and correlation checkpoint — in progress

The new PostgreSQL regression first failed because the existing recovery scan never replayed a FAILED unmatched receipt after its queue job was removed and the provider ID later became durable (`.codex-completion-receipt-red.log`). Additional signed-webhook regressions reproduced three correlation defects: wrong recipient, wrong sending channel and replacement of an already-bound provider ID. The cross-tenant case already rejected correctly (`.codex-completion-receipt-scope-red.log`: three failures, one pass).

The existing recovery timer/guard now also pages through stale unmatched Meta status events. It revalidates the stored event key, connection tenant and phone-number ID, and queues a replay only when an outbound message or purge reference in that tenant can now be correlated. Unknown/malformed receipts remain persisted and are not repeatedly enqueued. Its independent cursor prevents an uncorrelatable first page from starving later receipts. Queue failures remain retryable without changing message delivery state or calling Meta. Receipt recovery can operate when the sending connection is offline.

The live processor and recovery scan share `findOutboundReceiptMessage`. Known provider IDs retain precedence and remain usable after a contact number change. Opaque callback IDs may bind only an unbound outbound message for the same tenant, channel and recipient. After locking the message, the processor repeats correlation before mutation, so a competing callback cannot replace a provider binding.

Focused PostgreSQL recovery/scope regressions passed five tests before the final offline/queue-outage and purge-reference additions (`.codex-completion-receipt-green.log`). All 17 inbound/receipt recovery unit tests passed (`.codex-completion-receipt-unit.log`). Full affected suites and compatibility checks are running; these focused commands intentionally select cases and do not certify the full integration suite. Migration `20261124213000_unmatched_receipt_recovery` adds an index only and was applied to `portfolio_receipt_recovery_test` (63 migrations total). Production index-build locking still requires review.

The earlier broad run against the contaminated disposable database was stopped after the confirmed bootstrap failure, rather than finishing dependent invalid fixture checks. Its failed/aborted result is retained. A complete run against the fresh database is still required. No tests were removed, disabled or weakened; no production data or existing application containers were changed.

The affected webhook/outbound/appointment suites subsequently passed **97/97**, `.codex-completion-receipt-affected-verified.log`. The preceding run passed 95/96: its valid opaque-callback fixture selected an arbitrary conversation, which could belong to a different recipient. The fixture now explicitly selects the callback recipient; all assertions remain unchanged, and independent wrong-recipient/channel/rebinding rejection cases remain. The verified run also covers recovery while the connection is ERROR, a deterministic queue outage followed by retry, scoped purge-reference recovery without message recreation, and a late known-provider-ID receipt after a number change. A further two-callback concurrency case has been added and awaits execution. Lint/typecheck and the full fresh-database suite remain pending.

Acceptance correction: T103 has been changed from PASS to NOT_RUN after inspecting its actual test. It proves `app.clinic_id` configuration reset across commit/rollback and pooled reuse, but does not test row visibility with a restricted RLS role. That component success is insufficient for full tenant-isolation scenario acceptance. No test result was changed or weakened.

Final scoped checkpoint checks: all **26 webhook integration tests passed**, including the actual two-transaction callback race (`.codex-completion-receipt-webhook-verified.log`). Exactly one competing callback binds; the other remains an accountable failure. Changed-file lint and complete API typecheck passed (`.codex-completion-receipt-changed-lint.log`, `.codex-completion-receipt-types.log`). An intermediate full API lint run found two issues (optional-chain style and an unsafe mock return); both were corrected without disabling rules. A complete sequential unit/integration/API-E2E/build/lint run is now active against `portfolio_receipt_recovery_test`. Its final results are not yet claimed. Source/log hashes are recorded in `docs/portfolio/completion-recovery-evidence.json`.

## Completed broad verification for receipt checkpoint

The sequential run against fresh `portfolio_receipt_recovery_test` completed successfully for source commit `39fd8bc`:

- `pnpm test`: PASS, 14 tasks (10 cached); API 875 tests and admin 234 tests executed.
- PostgreSQL integration: PASS, API **328/328 across 41 files**, database **16/16 across four files**. All 63 migrations are applied to this disposable database.
- API E2E: PASS **6/6**.
- `pnpm build`: PASS, nine tasks (seven cached).
- `pnpm lint`: PASS, 16 tasks (13 cached).
- Complete API typecheck and changed-file formatting passed separately before this broad run.

Evidence: `.codex-completion-receipt-full-unit.log`, `.codex-completion-receipt-full-integration.log`, `.codex-completion-receipt-full-e2e.log`, `.codex-completion-receipt-full-build.log`, `.codex-completion-receipt-full-lint.log`. Earlier interrupted/failed runs remain disclosed; this successful fresh-database result supersedes their pending verification status for this checkpoint only. Whole-directory formatting still reports the original unrelated untracked audit. Hosted CI, live provider/pilot, production images for this source, RLS, full memory erasure and integrated V2 remain incomplete. No deployment or main merge occurred.

## Atomic admission preparation — 25 November 2026

`DurableTurnStore.stageReadyGroup` now delegates to a transaction-taking operation, allowing ingress ownership and grouped membership to share one commit. The existing scoped locks, candidate validation and grouping behavior remain in that operation. A new real PostgreSQL test deliberately fails the enclosing transaction after grouping: neither turn nor input membership survives, and a retry creates exactly one group. All seven turn-store integration tests pass (`.codex-completion-admission-atomic-integration.log`). API typecheck and changed-file lint passed (`.codex-completion-admission-atomic-types.log`, `.codex-completion-admission-atomic-lint.log`). This refactor is preparation only: no production ingress caller or V2 activation is claimed yet.

## Persisted V2 admission and grouping — implementation in progress

The additive runtime/admission migration and Prisma mappings are now present and applied only to `portfolio_receipt_recovery_test` (64 migrations). No existing tenant is switched. Ingress reads the persisted routing pin before V1 planning and rechecks it under the ingress transaction. V2-owned inputs receive an admission row in the same transaction as projection and never fall back to V1, including while paused. Blocked/owner-controlled inputs retain explicit reasons. Active admissions can be atomically grouped; the registered PostgreSQL grouping sweeper recovers elapsed debounce without Redis wakeups and pages pending admissions independently.

Two focused signed-webhook cases passed with duplicate ingestion and processor replay. The active case recovers one turn/input membership on repeated scans; paused input remains pending; neither produces V1 outbound work (`.codex-completion-grouping-recovery-integration.log`). The initial API typecheck required rebuilding the generated database package; a cursor optional-property typing issue was corrected. Full webhook/store integration, API typecheck and lint are running. Full V2 analysis, actions, frozen-plan authorization, receipts/obligations and owner UI are still unfinished. This checkpoint is uncommitted and is not activation-ready.

The connected grouping worker now invokes an admitted-only lease claim and ContextBuilder. Until production answer verification/commit is implemented, it atomically defers every source span into an OPEN obligation, releases the lease and sends nothing. Two signed-webhook active/paused cases pass through this connected path. The recovery scan also includes ASSIGNED turns still PENDING/CLAIMED, covering a crash after membership assignment. Nine turn-store tests pass, including production-claim exclusion of older unadmitted staging turns, paused claims, real two-worker contention and tenant purge. Published booking policy/types/timezone are now part of the context snapshot; they are not represented as live availability or committed bookings. Current unit/integration/type/lint verification is running. This is accountable recovery wiring, not a completed AI architecture or release candidate.

Current admission/context verification passed API unit **875/875** and the complete webhook/turn-store integration suites **37/37**. The connected signed-webhook path now proves durable deferral obligations and lease release in addition to one-time grouping, paused ownership and no V1 reply. Logs: `.codex-completion-admission-api-unit.log`, `.codex-completion-admission-context-full-integration.log`. Typecheck/lint are still being collected. These tests do not prove verified answering, booking actions, complete memory privacy or V2 activation readiness.

## Connected frozen-reply vertical slice — uncommitted, under broad verification

The current worktree now connects signed ingress, persisted V2 admission, debounce/group recovery, admitted lease/fence, ContextBuilder, metered analyzer and independent verifier, atomic obligations/outbox/envelope/frozen plan, final transactional revision/provenance check, existing Meta adapter and receipt reconciliation. Model proposals remain non-authorizing; only the server commit writes committed plan provenance. Exact composed text is independently evaluated, and numbers/URLs must appear in the specific cited published evidence. All source spans receive obligations; unanswered spans stay OPEN. Provider acceptance does not resolve them. DELIVERED/READ resolves a linked obligation only after all its envelopes are delivered, and completes a fully resolved turn. Local terminal failures mark linked obligations for recovery.

The deterministic signed-webhook vertical test passed valid delivery plus text tampering, published-knowledge change, takeover and staged-memory retraction cases (five tests, `.codex-completion-frozen-races-integration.log`). The valid case uses the actual outbound processor with a deterministic Meta HTTP adapter; it sends once, runs the model stage once, retains unresolved state at acceptance, resolves on delivery/read and preserves resolution after duplicate/late failure receipts. The initial focused success fixture was disconnected and correctly deferred; the connected-channel prerequisite was made explicit without changing assertions. Full model adapter tests passed 11 PostgreSQL cases using synthetic fetch fixtures; no paid model calls occurred.

The connected default is no longer unconditional deferral: configured verified informational candidates can reach a frozen commit. Missing configuration/blocked or rejected context retains durable obligations. No real tenant was activated; routing pins in these tests are synthetic fixtures only. Typed business actions, complete memory extraction/correction/erasure, historical/quoted retrieval, partial repair, owner obligation UI, approved operational copy, restricted-role RLS, preview parity, measured multilingual/live acceptance and safe rollout remain incomplete. Broad integration/type/lint for the worktree is running. Earlier statements that all V2 input always defers describe the earlier preparation checkpoint, not current behavior. No product-completion claim follows from this vertical slice.

SQL history is now read inside the validated ContextBuilder transaction and revision vector, without keyword routing or a nested lock-taking transaction. A new regression proves scoped prior inbound/delivered evidence, exclusion of failed drafts and other-tenant records, contact redaction and revision invalidation after retrieved history changes. Both turn/history suites passed 17 tests (`.codex-completion-runtime-history-integration.log`). The multiple-envelope ledger test initially violated lease metadata consistency in its manual fixture; clearing leaseClaimedAt along with leaseOwner/expiry corrected setup without changing the constraint, and all 12 tests passed (`.codex-completion-multi-envelope-verified.log`).

The two-turn carried-request regression passes: an earlier OPEN obligation is selected with the later input, linked to the new envelope and resolved only on delivery; both source turns then complete. Requests already PLANNED/DISPATCHED are excluded from automatic proposal replay. Six frozen-reply cases passed (`.codex-completion-carried-e2e.log`). Projection-specific tests passed all 13 turn/model/history cases (`.codex-completion-model-projection-integration.log`). The first broad V2 run passed 875 API unit tests, 342 API PostgreSQL tests and 16 database PostgreSQL tests, then stopped on a redundant-condition lint finding in receipt reconciliation. That condition was corrected without changing the early delivery-status guard. Current type/lint/build rerun is active; the old broad run is not relabeled as a pass for later source changes.

Current checkpoint checks finished: root typecheck 18/18 tasks, lint 16/16 and build 9/9 passed (16, 15 and 9 cached respectively). Repository formatting reports only the preserved pre-existing untracked SYSTEM_ARCHITECTURE_AUDIT.md. Earlier broad tests and later scoped regressions remain separately recorded; full product acceptance remains incomplete.

The post-checkpoint full run passed 344 API integration tests (41 files), 16 database integration tests and 6 API E2E tests; logs are .codex-completion-533d2b8-api-integration.log, .codex-completion-533d2b8-db-integration.log and .codex-completion-533d2b8-api-e2e.log. This run preceded the replacement-delivery reconciliation change. That change groups obligation envelope links by source turn: every fragment of one reply attempt must be delivered, while historical failed attempts remain auditable and do not prevent a fully delivered replacement from resolving the request. The focused turn-store suite passed 15 tests (.codex-completion-replacement-delivery-verified.log), including incomplete replacement protection. An initial fixture omitted its required terminal reason and was corrected without weakening the database constraint. Full release acceptance remains incomplete.

Replacement-delivery API typecheck, lint and build passed. The evidence matcher was expressed without an unsafe assignment after lint identified the original matcher property; no production guard was relaxed.

Owner request visibility checkpoint (26 November): the authenticated conversation API now exposes a bounded, owner-only, tenant-scoped response-obligation ledger using shared strict Zod request/response contracts. The Portfolio inbox consumes it with source-message excerpts, owner-timezone timestamps, delivery states, refresh, pagination and loading/error/empty handling. This is read-only visibility; owner resolution and recovery authorization remain incomplete. Ten HTTP integration tests passed, including real deferred requests and pagination (.codex-completion-obligation-http-pagination.log). The initial owner fixture required email verification; production auth was unchanged. One Chromium desktop/mobile error-to-failed-to-empty fixture journey passed before final presentation changes (.codex-completion-obligation-browser.log). Workspace lint passed; the subsequent typecheck/build caught a nonexistent browser fixture helper, corrected to the existing json helper. Current full checks and browser presentation verification are pending. No product or phase acceptance is claimed.

Final request-visibility presentation Chromium passed (.codex-completion-obligation-browser-current.log), including 390px width assertion and inspected mobile screenshot. The earlier broad admin unit run failed two existing asynchronous UI tests (232 passed); both files passed unchanged with one worker (9/9, .codex-completion-obligation-admin-failures-isolated.log). This does not relabel the broad run as passing. Full sequential admin/API runs are active. Migration 66 adds a conversation/createdAt/id pagination index and was applied only to portfolio_receipt_recovery_test (.codex-completion-obligation-pagination-migration.log); no production migration or activation occurred.

Sequential current unit verification passed all 234 admin tests and 875 API tests with one worker, with unchanged assertions/timeouts. Workspace build passed nine tasks (six cached). Final lint, PostgreSQL integration and API E2E are running against migration 66. These local checks do not establish full P0-P3 or live acceptance.

Owner visibility checkpoint verification completed: 346 API PostgreSQL integration tests, 16 database integration tests and six API E2E tests passed on the staged source with migration 66. API/admin units (875/234), current build, lint, scoped formatting and focused Chromium request-ledger journey passed as recorded in completion-owner-visibility-evidence.json. The earlier failed parallel admin run remains preserved. This accepts the local read-only ledger checkpoint only; owner resolution/recovery controls and full P0-P3/live acceptance remain incomplete.

## Owner resolution checkpoint — 26 November 2026 (worktree; broad verification pending)

The existing authenticated conversation API now accepts explicit owner resolution against a delivered/read manual reply written by that owner in the same tenant/conversation, after the source request. Staff, read-only support, inbound/bot replies, undelivered replies, older replies and other-conversation evidence are rejected. The owner confirms semantic coverage; a model cannot authorize this mutation. Request state, resolution evidence, audit and completion of fully resolved turns commit together under lane/obligation locks. Replays retain the first resolution evidence/audit. The UI requires a delivered-reply selection and explicit checkbox and supports errors/retry. Resolution sends no message.

Twenty-five affected PostgreSQL integration tests passed, including concurrent duplicate submissions and completing a turn only after all source requests resolve (.codex-completion-owner-resolution-adversarial.log). Seven frozen-reply cases passed, including owner resolution invalidating an already queued automatic envelope with zero provider calls and preserving RESOLVED after dispatch suppression (.codex-completion-resolution-frozen-gate.log; other tests excluded by the focused filter were not reported as passes). Two Chromium ledger/resolution journeys passed (.codex-completion-owner-resolution-browser.log). Initial API/admin typecheck and lint passed before the final lock-order refinement. Full current verification is running. Automatic recovery authorization, owner capture/task linkage and full P0-P3/live acceptance remain incomplete.

Owner resolution mobile verification: screenshot review found vertically clipped selector text despite the initial passing accessibility check. Scoped layout now gives the select a usable height and shows the full selected reply before confirmation. The revised Chromium journey passed, including control-height assertion, zero scoped WCAG 2 A/AA axe violations, failed-submission retry and final resolution (.codex-completion-resolution-accessibility-fixed.log); the resulting screenshot was inspected. Workspace typecheck passed 18 tasks (12 cached). Broader current-source verification is pending.

Owner resolution broad package checks passed: admin 234/234, API 875/875, contracts 158/158 unit tests; workspace build nine tasks (seven cached); final API test typecheck and changed-file formatting. Current PostgreSQL integration/E2E and final lint remain active. No production activation, live model use or release acceptance follows from these local results.

Owner delivered-reply resolution checkpoint verified: current full PostgreSQL API integration 347/347 (41 files), database integration 16/16 and API E2E 6/6 passed. Together with 875 API, 234 admin and 158 contracts unit tests, build, lint, typecheck, scoped formatting and browser/accessibility evidence, this supports the local resolution checkpoint. Automatic recovery, owner task capture, full memory/erasure, typed V2 booking actions, RLS, live benchmarks/pilot and complete P0-P3 release acceptance remain open. No production migration, tenant activation, model spend or deployment occurred.
