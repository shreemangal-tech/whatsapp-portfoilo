# Engineering bug report — Round 2 closure

29 November 2026. Source `400ce15`; production **BLOCKED**. Actual isolated
PostgreSQL/Redis execution supports these fixes; no paid semantic result or
original production incident root cause is inferred.

| Commit        | Actual root cause                                                                                                | Correction / execution evidence                                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `99cd573` J05 | Memory survived a crash but pending booking could not safely resume; missing results could permit fresh planning | Durable scoped argument references, fresh independent authorization, dependency/source checks and committed-cursor guard. Already committed stages never replay.           |
| `dcbdc18` J06 | Recovered natural confirmation left its utility fallback eligible: three sends instead of two                    | Existing delivery reconciler coordinates both dispatch paths from exact actual evidence. Nine focused delivery cases and 274/274 affected integration passed.              |
| `b07835f` P02 | All-operation rejection returned before composition; unsupported fields threw before strict validation           | Preserve strict rejection, compose/verify rendering-only questions for eligible current sources. Eight signed clarification cases and 199/199 affected integration passed. |
| `befa118` P03 | Pending authorization denial discarded useful committed memory evidence                                          | Retain genuine results, remove every unperformed operation from rendering, clarify without partial execution or repeated memory. Pending-stage matrix 33/33 passed.        |
| `400ce15` M03 | Correction/update/conflict/objective crash cases lacked execution evidence                                       | Nine new actual commit/crash/reclaim cases; complete memory file 28/28. Test-only change; no new memory runtime feature.                                                   |

Production changes are principally `apps/api/src/portfolio/turns/`:
`turn-action-journal.ts`, `turn-action-recovery.ts`, `analysis-contract.ts`,
`portfolio-turn-model.service.ts`, `turn-delivery-reconciliation.ts`, plus existing
notification/outbound services. Regression tests use existing booking,
memory-erasure and metering integration files and focused contract units.

## All four metering failures

Initial clarification integration failed 4/199: overly broad source hints included
omitted current fragments and foreign proposals. Eligibility now intersects
proposal hints with trusted current privacy-visible sources, granting rendering
only. Original ordinary/foreign/omitted-source accounting assertions remain.
Denied REQUEST_OWNER now supplies the required composer and rejecting independent
verifier: all four calls are metered, no candidate or owner notification occurs,
and a new assertion verifies zero actual owner tasks.

`audit-r2-denied-recovery-metering.log`: **4 passed**, 30 excluded by filter.
All cases also pass in full **511/511 API integration**. No token reservation,
deadline, verification, scope, accounting or authorization assertion was weakened.

## Memory crash cases

Initial execution passed 7/9. Two inquiry updates correctly returned
AMBIGUOUS_OBJECTIVE: floored provider observations preceded the prior inquiry
update by 103 ms and 7 ms. Recovery fixtures now explicitly represent a later
provider second and assert ordering; production chronology is untouched.
The full 28/28 file covers correction/update/conflict, superseded or erased
results, objective isolation, objective-only erasure and cross-objective tampering.
Whole rows/counters stay unchanged across recovery and signed duplicate delivery;
stale/erased/forged results cause zero AI calls/replies. Conflict questions remain
OPEN and never assert a settled value.

Earlier AUD-001–012 and R2-J01/J02/J03/J04/P01/M01/F01/M02/G01 improvements remain
preserved: language gates, parser/lint, same-second history, exact visible slots,
expiry/effective identity, journal/result/read recovery, compound dependencies,
partial obligations, trusted erasure chronology and concurrency diagnostics.
Their exact roots, files and red/green evidence remain in the persistent report.

## Unresolved observed failures

- Inherited Chromium passed 104 with 24 intentional Portfolio-only skips.
- Edge/Firefox/WebKit selected journeys passed 14/15. WebKit 390px deletion
  timed out at sign-in stability before deletion (`record-deletion.spec.ts:52`).
  The unchanged isolated case passed 1/1 in 11.9s; root cause is unproven.
- Portfolio Chromium passed 26/27. The owner-resolution WCAG assertion measured
  white on `#28847c`, contrast 4.48 versus required 4.5, on “Confirm answered”
  (`portfolio-platform.spec.ts:734`). The unchanged isolated case passed 1/1
  in 9.1s. Transition timing is a hypothesis, not an established root cause.
- Historical loaded runs exposed unchanged 20-second V1 timeouts, P2028 and
  TURN_GROUP_INPUT_INVALID. The final quiet 511-case run passed; this does not
  prove those intermittent roots fixed.

Original traces/logs are retained. No timeout, contrast assertion or click was
bypassed. These are engineering verification risks, not external blockers.
[Readiness](FINAL_PRODUCTION_READINESS_REPORT.md) inventories remaining work;
[the persistent report](docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md)
preserves all failed runs. No claim that every check passed is made.
