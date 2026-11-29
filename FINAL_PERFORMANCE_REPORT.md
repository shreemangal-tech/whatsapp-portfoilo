# Performance and cost — acceptance incomplete

29 November 2026. Source `400ce15`; production **BLOCKED**. No paid calls were
made. Real-model cost/tokens, p50/p95 customer latency, throughput and paired
baseline/candidate performance remain unmeasured. Synthetic usage is not actual
spend; test duration is not customer response latency.

Existing reservation 6500 tokens and turn deadline 25 seconds remain unchanged.
No-result clarification composition is bounded to 1000 tokens; independent reply
verification retains 1500. Four metering regressions pass with unchanged safety
and accounting assertions, plus zero actual owner tasks for rejected REQUEST_OWNER.
No cheaper model, omitted essential context or disabled verifier/authorizer was used.

Valid committed-result recovery now uses metered composition and independent
verification; pending booking also needs fresh action authorization. Committed
mutations never repeat. Invalid/stale/erased evidence fails before model calls.
Earlier universal zero-additional-model-call recovery descriptions are superseded.

| Final workload                                     | Result                                   | Duration |
| -------------------------------------------------- | ---------------------------------------- | -------- |
| Forced serial workspace lint/typecheck/units/build | 34/34 tasks, zero cache hits; 1518 units | 5m3.012s |
| API integration without competing builds           | 511/511, 43 files                        | 366.08s  |
| Database integration                               | 16/16, four files                        | 2.53s    |
| API E2E                                            | 6/6                                      | 7.55s    |
| Offline P3/evidence checks                         | 57/57, zero skips                        | 0.29s    |
| Inherited Chromium                                 | 104 pass / 24 intentional skips          | 6.9m     |
| Edge/Firefox/WebKit selected cases                 | 14 pass / one failure                    | 2.1m     |
| Portfolio Chromium                                 | 26 pass / one failure                    | 2.3m     |

Focused recovery/memory counts overlap the full suite. Browser failures and
unchanged isolated passes remain recorded. Historical loaded runs had unchanged
20-second timeouts, P2028 and grouping rejection; the quiet final suite passes
without proving those intermittent roots fixed. No speedup/reliability percentage
or paired-model noninferiority is supported.

The reusable 266-case driver remains unfinished; actual outcomes/reviews are
0/266. Serialized context limits are not a calibrated tokenizer guarantee.
Real provider performance, full worker chaos, rollback/drain and identical paired
quality/cost/latency acceptance remain open. See
[readiness](FINAL_PRODUCTION_READINESS_REPORT.md) and
[the persistent report](docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md).
