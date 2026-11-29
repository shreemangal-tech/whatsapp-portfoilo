# Performance and cost audit

29 November 2026. **Performance acceptance INCOMPLETE.**

No paid AI calls were authorized or made. Real-model cost, token usage, p50/p95
customer latency, throughput and paired baseline/candidate performance are
unmeasured. Fixture provider usage/cost fields are synthetic and must never be
reported as actual cost. Local test duration is not product response latency.
No cheaper model, missing context, disabled verifier or authorization shortcut
was introduced to create apparent performance gains.

Round 2's shared booking-identity helper and result-derived obligation classifier
add no DB/provider calls. Erasure-aware context adds one tenant-scoped receipt
batch only when a privacy watermark exists; recent/retrieved history uses indexed
receipt existence checks before limits. Mutation checks use the scoped source
receipt. Five focused chronology cases assert zero external calls. These source
and fixture observations are not a measured production latency/throughput claim.
Round 2 suite counts/timings are recorded separately in the persistent report;
no speedup or paired-model performance acceptance is inferred from them.

R2-G01 adds actual signed-ingress/worker timing capture and two repeated local
multi-tenant duplicate/concurrency rounds, plus a future-arrival rollback/retry
fault. The test provider supplies clarification/verification decisions; it does
not measure model intelligence or provider latency. Production grouping and
20-second integration timeouts remain unchanged. Original intermittent timeout
and clock-rejection causes remain unproven; passing stress cannot erase them.

Source-inspected execution retains configured analyzer/verifier models,
tenant AI reservations, the common turn deadline, bounded pre-analysis retries
and durable post-commit no-replay. `turns/turn-model-context.ts` bounds the
serialized context and trims optional historical matches; oversized essential
context refuses planning. This is not a calibrated model-tokenizer guarantee
and complete long-input/chunk acceptance remains open.

M06 crash execution verifies **zero additional model calls** after the booking
commit, one booking and one durable notice across two processor recovery attempts.
That prevents duplicate spend/action but leaves natural response reconstruction
incomplete; it is not a successful full conversational recovery benchmark.
Root test timing varies with concurrent local verification and cache reuse.

Measured audit test runs (offline providers, disposable PostgreSQL):

| Workload                                    | Actual result                     | Recorded wall time |
| ------------------------------------------- | --------------------------------- | ------------------ |
| M05 memory/turn-store complete integration  | 37/37                             | 30.31 s            |
| M05 API units                               | 993/993                           | 41.52 s            |
| M06 booking/turn-store complete integration | 65/65                             | 60.71 s            |
| M06 focused authorization/recovery units    | 15/15                             | 0.761 s            |
| M07 offline policy/corpus checks            | 55/55                             | 0.202 s            |
| M08 root units, 14 Turbo tasks              | PASS; 13 cached, API 993 executed | 84.344 s           |
| M08 API full sequential integration         | 415/415 across 43 files           | 283.96 s           |

These are separately scoped runs with overlapping cases. They are not an
identical paired baseline/candidate benchmark. Earlier M02/M03/M04 timings are
not compared as regressions because workload, cache and concurrent load differ.
No percentage speedup or noninferiority is supported by this evidence.

The 266-case workload includes performance cases for long current input,
long history, many obligations, worker contention and late providers. Actual
model execution and independent performance/quality review remain 0/266.
Release requires identical fixture digest, baseline/candidate SHAs, configured
models, actual metering, complete trace/call counts, latency distributions,
separate human quality review and unchanged safety/accuracy gates. Caching,
model switching or context deletion were not used as substitutes.
