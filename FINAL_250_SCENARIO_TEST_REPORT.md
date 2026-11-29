# Scenario acceptance — incomplete

29 November 2026. Source `400ce15`; production **BLOCKED**. There are **266 prepared
IDs**, preserving 36 original seeds plus 230 multi-turn cases in
`infra/scripts/p3/audit-scenarios.mjs`. Category minima sum to 230.

| Category                                       | Prepared | Real-model outcomes | Independent reviews |
| ---------------------------------------------- | -------: | ------------------: | ------------------: |
| Natural conversation/human behaviour           |       35 |                   0 |                   0 |
| English/Hindi/Hinglish/spelling/code switching |       30 |                   0 |                   0 |
| Multi-intent/continuity                        |       30 |                   0 |                   0 |
| Memory/multiple objectives                     |       35 |                   0 |                   0 |
| Knowledge/grounding                            |       25 |                   0 |                   0 |
| Booking/calendar                               |       30 |                   0 |                   0 |
| Provider failure/recovery                      |       20 |                   0 |                   0 |
| Delivery/concurrency                           |       15 |                   0 |                   0 |
| Performance/regression                         |       10 |                   0 |                   0 |
| Original seeds                                 |       36 |                   0 |                   0 |
| Total                                          |      266 |                   0 |                   0 |

Cases specify isolated setup, input, expected behaviour, fault stage, provenance
and human review. The existing digest/paired gate includes all 266; incomplete,
foreign/duplicate, wrong-release or unsafe evidence remains rejected. Per-language
answerable denominators and false-rejection thresholds are preserved.

Final offline command:
`node --test infra/scripts/p3/*.test.mjs infra/scripts/evaluate-portfolio-evidence.test.mjs`
passed **57/57**, zero skips: 55 P3 policy/integrity checks and two evidence checks.
These are not assistant outcomes or 266 passed conversations. Synthetic review
records test the gate; no fabricated release review bundle was submitted.

The reusable application/fault replay driver and complete deterministic mapping
remain **unfinished engineering work**, not solely blocked by a paid key. The
latest instruction narrowed closure to existing recovery/clarification fixes,
remaining memory crashes and cumulative verification. No new driver architecture
was started. No corpus-wide deterministic success count is available.

Separately, 511 actual API integration cases passed, including signed V1/V2
original conversation traces, calendar/compound actions, metering and crashes.
They are not substitutes for corpus IDs or semantic grades. Paid calls and live
Meta were unauthorized: real-model outcomes and independent reviews remain
**0/266**. Accuracy, naturalness and unnecessary fallback rates are unmeasured.
See [readiness](FINAL_PRODUCTION_READINESS_REPORT.md) and
[the persistent report](docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md).
