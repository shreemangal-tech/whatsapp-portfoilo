# Performance and cost — measured evidence and open gates

Status: INCOMPLETE. No production performance, provider-cost or rollout target is certified.

## Executed measurements

| Workload                              | Sample and method                                                                                                          | Actual result                                                                                                                            | Limit                                                                                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Existing synthetic retrieval baseline | Native `node infra/scripts/p3/retrieval-baseline.mjs`, 200 labeled synthetic queries against 20 English evidence documents | recall@10 70.5%; English 94/105 (89.52%), Hindi 0/40 (0%), Hinglish 47/55 (85.45%)                                                       | Substring lexical evaluator, not production SQL or independently labeled anonymized history. Does not meet the 85% aggregate target. Labels and corpus were not changed. |
| Existing offline evaluation policies  | Native `node --test infra/scripts/p3/*.test.mjs`                                                                           | 32 passed, zero skipped                                                                                                                  | Policy/fixture tests, not a real-model quality or cost comparison.                                                                                                       |
| Calendar collision                    | Actual `PortfolioMeetingsService` and disposable PostgreSQL, 50 simultaneous same-slot requests                            | One confirmed meeting and one confirmation notice; 49 rejected requests; approval collision and failed-reschedule preservation also pass | Deterministic service acceptance, not Meta delivery or an end-to-end throughput benchmark.                                                                               |
| Baseline API container                | Node 24 Docker image, production mode, synthetic configuration, test database/Redis, workers disabled                      | `/health/ready` returned 200; process UID 100                                                                                            | One smoke check; no latency percentile or load result inferred. Image predates the later recovery change.                                                                |

Evidence: `.codex-completion-retrieval-baseline.log`, `.codex-completion-p3-verified.log`, `.codex-completion-staging-verified.log`, `.codex-completion-container-build.log`, `.codex-completion-container-smoke.log`. Baseline log hashes are recorded in `docs/portfolio/completion-baseline-evidence.json`.

## Targets still requiring measurement

Durable webhook ACK p95 <150 ms; eligible exact/interactive provider acceptance p95 <1.5 seconds excluding intentional pacing; grounded AI provider acceptance p95 <7 seconds; inclusive customer latency reported separately; unexplained silence <0.2%; false rejection <5%; independently labeled retrieval recall@10 >=85%; zero unaccounted requests, unsupported high-impact claims, tenant leaks, erased-memory resurrection or confirmed overlaps in release evaluation.

Actual SQL retrieval, context token accounting with configured model tokenizers, multilingual answer coverage/verification, legitimate negative queries, ambiguity, multiple relevant sources, deletion compliance, and representative concurrent-contact contention have not yet been benchmarked. The synthetic Hindi failure demonstrates a cross-script lexical limitation on this corpus; it does not measure the live model's Hindi capability. Embeddings and private-context caching remain unenabled pending evidence and privacy review.

## Models and paid evaluation

No live model comparison has been executed in this integration work. No model winner is selected or hardcoded. Actual model/provider IDs, availability, structured-output support, latency, tokens, retention and cost remain unverified. The user has not supplied an explicit paid benchmark cap; paid runs remain pending under section 11.2 of the attached execution prompt. No additional budget question is required for ordinary implementation and deterministic testing.

## Cost completeness

Provider-reported model cost, Meta charges, infrastructure, database/storage, tax and other charges are **unknown**, not zero. No invoice reconciliation or cost-per-resolved-request result exists. Prior reports' simulated monthly prices and latency projections are not bills or measured production behavior. Future comparisons must use identical held-out workloads, include failed/retried calls and all mandatory categories, record missing data, enforce provider-side account limits and an explicit total cap, and retain independent human quality review.
