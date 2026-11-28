# Conversation reliability Phase 8 — accuracy-first speed and cost optimization

Date: 2026-11-28. Branch: codex/conversation-reliability-simplification. Draft PR #15. Base: Phase 7 commit fe9f9c18cd0190606df763e9eb3224c04066fd5d.

## Implemented

- Keep the existing analyzer/verifier models, instructions, 6,500 completion-token reservation, stage completion limits, 25-second shared deadline, provider privacy settings, subscription budgets, grouping settings and action authorization. No new business-specific hardcoded content, intent or response. No automatic selection of a cheaper or weaker model.
- Fit the complete payload at analysis, mutation authorization, post-action context refresh, composition, independent final verification and bounded informational repair. Previously additional stage data could push a context that fit the initial cap above the cap and cause an avoidable rejection. Use the same existing 128,000-byte bound and remove only the smallest necessary suffix of the ranked optional lexical history. Current inputs, recent dialogue, business facts, customer facts, conflicts, obligations, objectives, workflow, evidence, tool results and exact candidate envelope remain intact. No history is removed when a stage fits. If mandatory data alone exceeds the bound, fail closed rather than silently truncate it.
- Context fitting is immutable; later stages retain the initial ranked context rather than inheriting destructive array mutation. Use a binary search over exact JSON UTF-8 byte sizes to retain the maximal ranked prefix. This is a byte limit, not a guarantee of fitting every provider tokenizer/context window.
- Remove the identical accepted-segment copy previously included in draft.analysis for final and partial verification. validatedAnalysis remains the authoritative plan, draft.units and composedText remain exact. No independent verification or semantic requirements removed.
- Replace repeated linear scans for duplicate unit IDs and accepted verifier decisions with indexed Map/Set lookups. Preserve exact decision cardinality, evidence matching, literal checks, partial repair and action-result coverage.
- Reuse the already-acquired lane lock result inside ContextBuilder's claimed and committed snapshot reads in the same PostgreSQL transaction. Remove one redundant lockTurnLane invocation per snapshot (three lock queries and one lane lookup in that invocation). Retain lease assertion, tenant isolation, runtime checks, privacy watermarks and final revision comparisons. No cross-request cache or stale snapshot reuse.
- Preserve all earlier phases' recovery and no-replay rules. No schema migration, runtime activation, deployment, V1 retirement or additional provider calls introduced.

## Verification

- Executed the extracted committed fitting function with TypeScript syntax removed and UTF-8 byte length reproduced in JavaScript. 486/486 assertions passed across 0–10 history matches, exact byte boundaries, one-byte-under/over boundaries, Hindi and emoji input, mandatory overflow, blocked history and immutable original payload. Compared each result to the existing linear trimming semantics applied to a fresh copy. This is not a full TypeScript, Vitest or database test.
- Extended existing PostgreSQL context integration fixture with actual Buffer byte measurement, Unicode stage payloads, exact prefix bounds and unchanged original context. Repository tests remain unexecuted.
- Synthetic verification payload fragment with six intents: 1,771 bytes before, 941 after, 830 duplicate bytes removed. This excludes the shared context and is not a measured token/cost percentage or production latency benchmark.
- GitHub Actions run 46171087746 (commit 730c8aa39e69826cef97fa581c5f7ec29152381d) reports validate and admin-browser failed with zero executed steps. Exact cause unverified. Full formatting, TypeScript, Vitest, PostgreSQL, build, real OpenRouter and live WhatsApp tests remain pending.

## Release gates and limitations

- This is conservative overhead reduction, not reduced reasoning. Typical informational turns still use two calls, availability three, mutation turns up to four; eligible standalone greetings remain zero. The existing one bounded retry may incur another metered attempt. No claimed provider cost or speed percentage.
- Under oversized payloads the verifier may receive fewer optional historical matches than the analyzer; it must reject unsupported claims rather than infer missing context. Essential overflow, provider outage, rate limit, quota denial or actual lack of information may still require safe deferral. No promise of zero fallback.
- Validate the updated verifier wire shape with actual configured models, English/Hindi/Hinglish, mixed requests, long contexts near the byte cap, owner rules, old obligations, correction/erasure and post-action refreshed evidence. Compare identical replay scenarios before/after, measuring verified answer rate, clarification quality, fallback/defer rate, action correctness, prompt/completion tokens, total costs and p50/p95 latency. Do not promote if quality worsens. Test transaction locking and frozen dispatch under concurrency.
- Do not activate or merge on the basis of the focused harness alone. Phase 9 must run the full cumulative acceptance suite and resolve existing CI blockers, including previous-phase limitations. Worker concurrency, model routing and global token budgeting remain unchanged pending profiling.

Status: initial Phase 8 implementation and regression coverage committed. Main branch and production unchanged.
