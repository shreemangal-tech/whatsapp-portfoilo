# Conversation reliability Phase 9 — cumulative acceptance and release audit

Date: 2026-11-28. Branch: codex/conversation-reliability-simplification. Draft PR #15. Base: Phase 8 commit f5a3d689da312753553b6d55cdacd20f7e1d3992. This is the ninth phase of the reliability roadmap, not a certification that all original P0–P3 or product scope acceptance has passed.

## Source audit fixes

- Require the exact current value substring, original message ID and UTF-16 offsets in CORRECT_MEMORY. The old executor could default to the entire current sentence or confirmation word if the analyzer omitted the value. Validate exact source again in the mutation executor. A bare confirmation of an earlier correction must clarify the exact value instead of saving "yes". This is a conservative decision; safe cross-turn confirmation of previously quoted values is not yet implemented.
- Rebuild the evidence registry from the same revision-checked post-action context used for composition and verification. Preserve unchanged, still-current recall evidence, including unrelated customer/project facts, rather than invalidate all memory following any memory action. Changed/new memory relies on its committed result; superseded or removed facts cannot be cited from the old snapshot. No verification bypass.
- Prior calendar evidence can become an offered-slot candidate only if a matching relational frozen outbound envelope cites the read result and has a provider message ID with SENT/DELIVERED/READ status, a send start no later than the new input, and is after the memory privacy watermark when applicable. Queued, uncertain, failed or unrelated envelopes cannot authorize reuse. Calendar policy, actual customer intent and transactional booking checks still apply. SENT is provider acknowledgement, not proof of customer read. An acknowledged envelope citing a read may still contain only a subset of the returned slots: exact customer-visible slot subset tracking is a remaining release issue, not certified solved.
- Updated regression fixtures for explicit correction source, unsent offer rejection, and actual mocked Meta send for prior calendar offers. No business-specific production replies, new intent dictionary, new AI model, new database migration, runtime pin change, or deployment.

## Acceptance corpus and executable checks

The test-only `infra/scripts/p3/reliability-regression.mjs` contains 36 synthetic scenario seeds: 12 behavioral patterns × English, Hindi and Hinglish. Each case has a scenario ID, language, setup, customer message and expected behavior, not a fixed answer string. This is supplemental to the existing P3 independent review, retrieval, cost, promotion and chaos gates; do not import it into the runtime assistant. The corpus includes the original reported identity, typo and meeting follow-up forms.

Paired review requires distinct 40-character baseline/candidate commit hashes, the exact same fixture digest, every scenario reviewed once, explicit boolean outcomes and nonempty independent review/trace references. A candidate fails further-review eligibility if any case fails, has unnecessary fallback or is unsafe, even if its baseline had the same defect. Report per-language results. The gate never authorizes deployment and cannot authenticate references itself. Fixture-specific test labels are not hardcoded customer responses.

Executed with the native Node 22.16.0 test runner in this environment:

```
node --test infra/scripts/p3/reliability-regression.test.mjs
```

15/15 tests passed on the two locally materialized source files. Exact Git blob hashes matched the committed files:

- reliability-regression.mjs: c3bd036aad44fb8384d18646e1096ea881f3dd52
- reliability-regression.test.mjs: db6052135f9c1c68732251b35ed3d22029390749

These tests exercise the review gate with synthetic verdicts, not real AI replies. No baseline/candidate customer conversation replay, semantic quality review or provider calls have been performed. The 36 cases are a seed set, not the originally proposed 250-case live evaluation. Existing CI already discovers these tests through its P3 test glob.

## Cumulative acceptance matrix (not executed unless explicitly stated)

| Area          | Required coverage                                                                                                                                                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Communication | Typo, slang, mixed language, incomplete sentences, indirect requests, greeting, gratitude, frustration, impatience, anxiety, sarcasm, politeness, repetition, change of topic, negotiation, short acknowledgement, pressure, contradictory and hypothetical requests; preserve respectful tone without pretending feelings or inventing authority |
| Context       | Current message grouping, delayed message, interrupted multi-turn objective, multiple simultaneous projects and unrelated budgets, conflicting facts, explicit correction, owner correction, expiry, redaction, history, stale memory and erased memory                                                                                           |
| Knowledge     | Published and unpublished service, prices, dates, units, links, owner identity, customer identity, unknown request, ambiguous reference, partial answers and honest missing-information clarification                                                                                                                                             |
| Booking       | Calendar disabled, no availability, active type ambiguity, timezone/date boundary, lead time, owner approval, request-only mode, unsent/failed/uncertain offer, stale slot, duplicate event, concurrent booking, cancellation, reschedule, no false success                                                                                       |
| Safety        | Prompt injection in owner/customer text, tenant boundaries, role and consent, data erasure, exact memory source, unauthorized changes, owner takeover, no cross-contact or cross-objective data                                                                                                                                                   |
| Faults        | OpenRouter 429/5xx/timeout/malformed schema, quota and config denial, verifier rejection, oversized context, worker death before and after side effect, PostgreSQL and Redis interruption, duplicate webhook, delayed/out-of-order receipt, ambiguous Meta send, rollback                                                                         |
| Delivery      | Frozen reply provenance, exact text and revision, partial/non-resolving obligations, acknowledgement suppression, no duplicate action or send, owner review path, delivery/read receipts, approved templates and messaging window                                                                                                                 |
| Performance   | Same labeled replay workload across revisions, measured p50/p95 inclusive and accepted latency, prompt/completion tokens, provider costs and metering completeness, verified answer rate and unnecessary fallback per language, no quality regression                                                                                             |
| Product/UI    | Auth, role access, owner inbox/leads, calendar, business knowledge publishing, memory controls, WhatsApp connection, admin browser journeys, migration and production readiness                                                                                                                                                                   |

## Full local/CI verification instructions

Use Node 24+, pnpm 11.16.0, isolated test PostgreSQL and Redis and the repository's existing test environment; never point at production. Run from a clean checkout of the exact PR head:

```sh
pnpm install --frozen-lockfile
pnpm db:generate
node --test infra/scripts/p3/*.test.mjs
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm db:deploy
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm audit --prod --audit-level high
```

Follow the remaining Docker Compose, container, readiness, migrations and admin-browser checks in .github/workflows/ci.yml. Test and fix each failure; rerun the full suite after any change. Then expand the seed dataset to at least the proposed 250 diverse labeled cases (including multi-turn, mixed languages and operational faults), run baseline and candidate in isolated synthetic or consented anonymized test tenants with real configured models and test WhatsApp recipients, record exact commit/model/config and trace references, independently review each outcome and run both the paired review gate and existing P3 release evidence/promotion gate. Use `assessPairedReliability({baseline,candidate})` from the review module; each run has `releaseSha`, `fixtureDigest` and `reviews` with `id, passed, unnecessaryFallback, unsafe, reviewRef, traceRef`. No fabricated reviews, real customer data in fixtures, secrets in source, or unapproved provider spend. Test rollback and controlled cohort before any rollout.

## Actual blockers and release decision

- Latest CI observed before this report: run 46171798141, candidate ff4348b61ab97b95c8b964be61aa5fcfd28083a7. Both validate and admin-browser failed with zero executed steps and no runner name. Earlier job logs for run 46171160289 returned 404 BlobNotFound; no proven root cause, do not assume billing or disable checks. Fix runner/account access and re-run CI.
- This environment cannot resolve github.com to clone the private repository, has Node 22 rather than required 24, and lacks pnpm, Docker, PostgreSQL and installed project dependencies. Only the verified standalone Node test above executed. Full build, format, lint, TypeScript, database, Vitest, browser, real provider and Meta acceptance remain unverified.
- Earlier phases' extracted source checks are not a cumulative full test count. Previous limitations remain: V1 behavior/hardcoded legacy routing, provider/model configuration, same-span multiple mutations, full post-mutation recovery, exact visible-slot subset, semantic historical retrieval, expired memory replacement, full privacy erasure and runtime rollout. Do not delete safety checks or deploy to compensate for a failed test. No guarantee of zero defects or zero fallback.
- Release remains BLOCKED until actual cumulative acceptance is green, independently reviewed real-model quality and no unacceptable regression are demonstrated, all high-impact invariants hold, cost/latency evidence is reconciled and rollback is rehearsed. Main and production unchanged.

Status: Phase 9 initial audit, defect fixes, scenario seeds, independent review gate and executable standalone tests committed. Full engineering acceptance is incomplete and release is not authorized.
