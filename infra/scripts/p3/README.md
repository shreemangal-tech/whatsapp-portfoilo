# P3 offline measurement tools

No production routing, migrations, customer data access, caching or rollout is enabled by this directory.

## Run offline (Node 24+ for repository support)

From repository root:

```sh
node --test infra/scripts/p3/p3-evaluation.test.mjs
node infra/scripts/p3/retrieval-baseline.mjs
```

The 200-query fixture is synthetic and has a tiny, English-only evidence corpus. It is an engineering smoke benchmark, not the roadmap's independently labeled anonymized customer workload. Its labels are manually authored synthetic examples. Do not tune a candidate against it and then report the same fixture as a held-out quality improvement. Prepare a privacy-approved independently labeled corpus and evaluate the actual PostgreSQL retrieval and any alternative on identical candidates. Record per-language, query-type and objective scopes; include multiple relevant sources, ambiguous references, negative/no-answer queries (separate precision suite), deletion and tenant adversaries. The present recall function requires at least one relevant label per query.

## Optional paid provider benchmark

Build the API using the repository's supported toolchain. Use a separate restricted benchmark account/key and enforce a provider-side spending cap. Set the following explicitly in the local environment, never in source or logs:

- P3_ALLOW_PAID_SYNTHETIC_BENCHMARK=true
- P3_BENCHMARK_MODELS: JSON array of configured, verified model IDs
- P3_MAX_CALLS: positive integer, at least models × 200, maximum 2000
- P3_MAX_REPORTED_CREDITS: positive spend threshold, reported provider units
- P3_TIMEOUT_MS: 1000–30000
- P3_MAX_COMPLETION_TOKENS: 1–1024
- OPENROUTER_API_KEY: restricted secret

```sh
node infra/scripts/p3/model-benchmark.mjs
```

The script reuses requestStructuredAnswer in the compiled API. No raw provider responses, credentials, prompts or customer messages are written by this runner. The underlying application transport has its own diagnostic logger; verify output before enabling real use. It requires explicit metering and stops future calls if usage is missing or the reported spend threshold is reached. In-flight charges may exceed the threshold, so this is not an invoice cap. Only the bundled synthetic workload is loaded by the CLI. Model IDs and prices are not fixed. The result measures ranked evidence IDs, structure, provider latency and reported usage; it is not an end-to-end answer accuracy, action or WhatsApp delivery benchmark. Verify account/provider availability, structured outputs, privacy and invoice separately. Do not use real customer data in this command.

## Release assessment

promotion-gate.mjs is an offline function for authenticated evidence reviewed by an engineer. It never invokes deployment. Use strict original roadmap thresholds, complete evidence from earlier phases, real integration tests and actual fault runs. A synthetic or hand-edited report is not an accepted release attestation. The additional proposed minimum of 200 logical turns and complete eligible-path acceptance counts are conservative release checks, not measured current service performance.

Context packing requires a calibrated model tokenizer, mandatory/optional classification and an explicit budget. It returns REQUIRES_CHUNKING rather than discarding required context. No chunk execution is supplied. Caching remains off; static approved tenant content only, and only after measured noninferiority, cost and privacy checks. No embeddings or summaries are enabled.

## Independent answer quality and release evidence

The paired conversation review corpus contains 266 cases: 36 preserved original
seeds and 230 additional multi-turn/state/fault workloads in audit-scenarios.mjs.
See FINAL_250_SCENARIO_TEST_REPORT.md for category counts and execution limits.
Corpus integrity and gate unit tests do not execute or certify model outcomes.
All cases require real trace and independent review evidence before a complete
paired bundle can qualify even for further review. No paid calls are authorized
by running the offline tests, and the gate never authorizes deployment.

Run all offline tests with `node --test infra/scripts/p3/*.test.mjs` (also added to existing CI). The fixture-only answer runner uses the existing compiled selectBusinessAnswer path. With a separately approved restricted key and provider-side cap, set P3_ALLOW_PAID_ANSWER_BENCHMARK=true, OPENROUTER_MODEL, OPENROUTER_API_KEY, P3_MAX_CALLS, P3_MAX_REPORTED_CREDITS and P3_ANSWER_OUTPUT (a new private file). Run `node infra/scripts/p3/answer-benchmark.mjs`. The runner cannot prove V2 quality, never sends WhatsApp messages, and captures synthetic outputs for independent review. No self-grading. Unmetered calls stop further requests. Repeat for separately configured models on the identical workload. The ten fixtures are smoke examples only.

`node infra/scripts/p3/release-evidence.mjs bundle.json policy.json` evaluates sanitized label/ranking pairs, reviewed answer outcomes, complete logical turn traces, explicit cost components and exact-SHA attestation references. See the release-evidence.test.mjs fixture for the data shape. The fixture is not evidence and must never be used as a real release bundle. Evidence must be authenticated externally; the tool cannot validate an invoice, a reviewer's identity or an external CI artifact. This command never deploys. The additional proposed language gate requires an explicit requiredLanguages array (e.g. en, hi, hinglish), minLanguageQueries >=10 and minLanguageRecall >=0.85, and independently reviewed answer accuracy >= minAnswerAccuracy (minimum 0.90) per required language, plus ambiguous and unanswerable examples. These are conservative added checks. No language group can be hidden by the overall average.

Each required language also needs at least `minLanguageQueries` answerable
reviews and a measured false-rejection rate strictly below
`maxFalseRejection`. Ambiguous and unanswerable reviews count toward accuracy,
but cannot substitute for the answerable rejection denominator. A missing
denominator or a rate equal to the limit blocks further promotion advice.
