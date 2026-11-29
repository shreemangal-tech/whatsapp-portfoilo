# Final scenario acceptance report

29 November 2026. **INCOMPLETE; production BLOCKED.**

The review workload now contains **266 distinct IDs**: the original 36 seeds
plus 230 new multi-turn cases in `infra/scripts/p3/audit-scenarios.mjs`.
The requested category minimums sum to 230, not 250; preserving the original
seeds exceeds the total and each category minimum without counting translations
of a single case as operational-fault coverage.

| New category                                      | Prepared | Executed with actual models | Independently reviewed outcomes |
| ------------------------------------------------- | -------: | --------------------------: | ------------------------------: |
| Natural conversation and human behaviour          |       35 |                           0 |                               0 |
| English, Hindi, Hinglish, spelling/code switching |       30 |                           0 |                               0 |
| Multi-intent and continuity                       |       30 |                           0 |                               0 |
| Memory and multiple objectives                    |       35 |                           0 |                               0 |
| Business knowledge and grounding                  |       25 |                           0 |                               0 |
| Booking/calendar                                  |       30 |                           0 |                               0 |
| Provider failure/recovery                         |       20 |                           0 |                               0 |
| Delivery/concurrency                              |       15 |                           0 |                               0 |
| Performance/regression                            |       10 |                           0 |                               0 |
| Preserved original seeds                          |       36 |                           0 |                               0 |
| Total                                             |      266 |                           0 |                               0 |

Matrix axes represent distinct relevant states: fresh/project/booking/owner
takeover; sequential/same-second/burst/interrupted/two objectives; live/expired/
conflicting/erased/foreign memory; published/missing/revoked/contradictory/foreign
knowledge; instant/approval/request-only/disabled/raced calendars; timeout/429/
malformed/exhausted/rejected providers; duplicate/uncertain/takeover/window/queue
loss delivery; long input/history/obligations/concurrency/deadline. Every new case
has at least two customer messages, explicit setup, behavioral expectations and
requirements for an isolated tenant, actual trace and independent review.
These are test-only workloads, not production intents, reply dictionaries,
automatic semantic grades or completed tenant executions.

`reliability-regression.mjs` includes all 266 cases in its fixture digest and
paired review gate. The old 36-review bundle is now rejected as incomplete.
Missing/duplicate/foreign reviews, wrong digests/releases, missing trace/review,
failed/unsafe/fallback outcomes and same-release comparisons remain rejected.
No gate authorizes deployment; evidence authentication remains external.

Executed: `node --test infra/scripts/p3/*.test.mjs` passed **55/55** policy and
corpus-integrity tests (`audit-m07-offline.log`). This count is NOT 55 assistant
conversation outcomes and NOT 266 passed scenarios. Unit tests use explicit
synthetic review records solely to test gate behavior. No completed review bundle
was generated or submitted as release evidence.

Actual application fixtures are separately recorded in
`docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md`: M03 original four-message
replays in V1/V2 and three language forms; M04 visible-slot/adversarial dispatch;
M05 memory expiry and erasure; M06 admitted post-commit crash recovery. Those
deterministic-provider integration checks are not substituted for corpus-wide
model evaluation or live WhatsApp acceptance.

Round 2 adds separately executed identity, compound partial-progress, recovery
and trusted-ingress privacy regressions. Their unit/integration counts overlap
earlier suites and do not add corpus IDs or completed paired outcomes. The 266
review IDs and mandatory evidence gate are preserved. The reusable corpus replay
driver, complete deterministic mapping and final cumulative acceptance remain
unfinished; no fixture verdict is labelled real-model intelligence evidence.

Paid calls are explicitly unauthorized. No real-model or live Meta corpus run
was attempted. A future authorized run needs concrete tenant setup, fault
injection at the specified stage, exact release/model/config provenance, complete
traces and separate human outcome review for baseline and candidate. The corpus
is not a general-purpose runnable application/fault driver. Full 250-scenario
execution acceptance remains unmet; semantic accuracy and fallback rates are
unmeasured, not zero. Full recovery and privacy blockers remain open.
