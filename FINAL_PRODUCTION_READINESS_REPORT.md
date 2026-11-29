# Production readiness: BLOCKED

29 November 2026. **Do not merge, deploy, activate a runtime or broaden a cohort.**
All work stays on `codex/conversation-reliability-simplification` in the isolated
audit worktree and draft PR #15. Production access and paid model calls were not
used. This report is an evidence checkpoint, not release authorization.

## Implemented and locally verified checkpoints

| Milestone | Result                                                                                 | Remaining acceptance                                                        |
| --------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| M01       | Per-language answerable/false-rejection gate regression fixed                          | Independent actual language-quality evidence                                |
| M02       | Parser, formatting, lint and real fixture provenance repaired; workspace matrix passed | Hosted CI and broader release journeys                                      |
| M03       | Same-second history fixed; exact four-message V1/V2 fixture traces                     | Actual deployed engine/incident trace and real-model semantics              |
| M04       | Exact visible-slot authority and tamper protection verified                            | Compound actions, older-envelope drain/rollback, live schema acceptance     |
| M05       | Expired singleton renewal and identity resurrection fixed                              | Full erasure/retention and trusted ingress chronology                       |
| M06       | Admitted post-commit crash accountability verified; precise recovery reason            | Complete safe natural-response reconstruction                               |
| M07       | 266-case mandatory paired corpus/gate, offline checks pass                             | Actual scenario driver/execution and independent outcome review             |
| M08       | Final local matrix and eight reports verified                                          | Paid quality/performance, live Meta pilot, CI and full release requirements |

Detailed root causes, paths, red/green runs and risks are in FINAL_BUG_REPORT.md
and docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md. Checkpoint commits are
16b338c, e197f39, b9535b1, a0a5938, f2ed44d and a06c489, preserving prior fixes.
No business response catalog, production phrase workaround, weaker model,
permission bypass, destructive migration or false successful evaluation was added.

Round 2 checkpoints add an atomic scoped journal, independently verified
result-only reply reconstruction, fresh read recovery and compatible shared-span
planning. Follow-ups fix expired/conflicted booking identity, preserve incomplete
requests after delivered questions, and constrain privacy sources by their first
signed receipt. Their actual red/green evidence is in the persistent report.
These checkpoints preserve earlier fixes and do not complete Round 2, corpus
replay, full cumulative acceptance or the external release requirements below.

## Release blockers

1. Original deployed tenant engine, SHA, provider outcome and complete incident
   trace are unknown. Deterministic six-case replay is not real semantic acceptance.
2. Real-model and live Meta acceptance are not executed. Paid calls were explicitly
   declined. All 266 corpus model outcomes and independent reviews remain absent;
   accuracy and unnecessary fallback have no measured denominators.
3. Journaled committed results now support composition/verification without
   mutation replay, and compatible compound actions execute with resource checks.
   Pending mutation resumption between phases, unsupported conditional operations,
   legacy/invalid journals and the complete recovery matrix remain incomplete.
4. Contact-memory erasure is not complete physical erasure across raw records,
   ordinary journals, webhook payloads, audits, providers or backups. Trusted
   first-receipt checks now protect the erasure boundary, but wider chronology,
   internal/imported legacy data and privacy retention/replay acceptance remain open.
5. Hosted CI at a06c489 failed run **46183769294**, both jobs with no steps.
   Validate job **141098977334** explicitly returned an empty step list;
   admin-browser job **141098977090** also failed. Cause remains unverified.
   No CI gate was disabled or billing/account root cause invented.
6. Exact visible-offer metadata changes require legacy-envelope drain/rollback
   evidence. Subsecond causal ordering and V1 timestamp/UUID ties remain risks.
7. Full inherited/cross-browser journeys, admin container/chaos, real template
   consent/window tests, pilot and rollback acceptance require their actual evidence.
   Existing 19 Portfolio Chromium journeys from M02 do not certify these.
8. Identical baseline/candidate real-model latency/cost/quality comparison is
   unexecuted. Synthetic provider usage is not metering evidence. Dependency
   audit has 3 moderate and 2 low advisories despite no high/critical findings.

## Evidence interpretation

Root workspace units passed 14 Turbo tasks (13 cached; API 993 executed),
typecheck 18 tasks (16 cached), lint 16 tasks (15 cached), and build 9 tasks
(8 cached) in the final local run. API E2E passed 6/6; high-threshold production
dependency audit exited 0. API/worker and migration images built. API readiness
passed against isolated PostgreSQL/Redis; both API and migration containers ran
as non-root UID 100. Migration execution found 67 migrations and none pending.
The smoke API was stopped after verification. No production service was touched.

The first final broad PostgreSQL run passed database 16/16 but failed API 3/415:
two V1 four-message replay timeouts at the unchanged 20-second limit and one
TURN_GROUP_INPUT_INVALID error in the complete same-span FAQ/calendar-read case.
The full booking file then passed 31/31 on the separate focused audit database
without edits. Broad verification overlapped heavy build/lint/typecheck/unit
work; contention is a hypothesis, not a proven root cause. The full sequential
rerun passed API **415/415 across 43 files** and database **16/16 across 4 files**,
exit 0, with API duration 283.96 s. No timeout or assertion was relaxed.
Intermittent failures remain a stability risk even if a later execution passes.

Earlier verified affected suites: M04 106/106; M05 37/37; M06 65/65 and focused
15/15 recovery/authorization units. These overlap, so totals are not summed.
M07 55/55 offline policy/corpus tests do not count as conversation outcomes.
The eight requested final reports now exist with scoped evidence and explicit
limitations; their existence does not satisfy missing release acceptance.
