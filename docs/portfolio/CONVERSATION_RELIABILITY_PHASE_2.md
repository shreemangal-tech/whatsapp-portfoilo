# Conversation reliability Phase 2 — model context

Date: 2026-11-28. Builds on the Phase 1 draft, PR #15. This is the new reliability roadmap Phase 2, not the original architecture P2 acceptance.

## Implemented

- A single V2 model-context projection in `turn-model-context.ts` separates the internal transactional snapshot from model-facing data. Analyzer, composer and verifier use that projection. The frozen dispatcher and analyzer share the same context evidence registry.
- Existing product identity is reused. Business profile, published FAQs, active meeting types, customer identity, stored customer facts, memory conflicts, open objectives, obligations, current inputs, recent delivered dialogue and historical matches come from the scoped snapshot. No new business-specific answers, intent dictionaries, prices, sample customers or service-specific routes are introduced.
- Current server clock and business calendar timezone are explicit; inbound timestamps remain attached to original input IDs, and their digest is fenced in the revision snapshot. Relative dates are interpreted against the relevant message timestamp. Availability still requires actual calendar results.
- V2 workflow projection only exposes validated server-owned SELECT_DATE fields referencing an active meeting type; legacy arbitrary JSON and private intake values are not forwarded. This is intentionally limited to the currently implemented V2 workflow state. Additional workflow capabilities require an explicit schema extension.
- Scoped active CUSTOMER_STATED facts can support customer-attributed recall with versioned evidence IDs. Missing, conflicting, retracted, expired, foreign and contact-redacted data are not eligible via this registry. The contact display name is withheld when structured name memory contradicts it. Business claims still require business evidence; the independent verifier remains mandatory. Customer recall evidence is not action authority.
- On turns with memory/action results the old recall evidence is removed from candidate authorization, conservatively avoiding stale memory citations. Full post-mutation model context reconstruction remains future work.
- Business profile evidence includes the published owner name and category in addition to existing published fields. Prior bot messages are not authority for business claims.
- Recent and historical duplicate message IDs are deduplicated in the projection; when the existing byte limit is exceeded, optional ranked history is dropped before failing closed. Required input, published facts, active memory and obligations are never silently truncated. This is a byte guard, not a model-specific token budget; composition retains its existing separate size guard.
- Privacy: redaction is evaluated on the whole obligation source before projecting excerpts; pre-erasure obligation text and pre-erasure objective subjects are masked while references remain. Memory action values and subjects are contact-redacted before being passed to the model. This is conservative and can require clarification. It is not a claim of complete historical privacy erasure.
- No database migration, runtime pin change, V1 retirement, webhook rewrite or booking authorization change. Existing V1 path is retained, not unified with V2 in this phase.

## Verification

- Focused harness extracted the new byte-fitting logic and local clock expressions from committed source (TypeScript annotations removed, UTF-8 byte count modeled): 7/7 checks passed, including Kolkata, New York, UTC and Kathmandu and essential-context retention/fail-closed behavior. Not a Vitest or integration run.
- Added integration regression cases for allowlisted workflow, recall references, version changes, conflicting names, private contact values, timezone and inbound time, deduplicated history, optional-history trimming and independent model-verifier acceptance/rejection.
- Full test stack has not run. GitHub Actions run 46166692787 (commit e01425b11f317d88d8adb8ca9626f618f0527a5c) reported both validate and admin-browser failed with zero executed steps. Local environment has Node 22 and TypeScript but no project dependencies, pnpm, Docker or psql; repository requires Node 24. Actual CI failure cause not confirmed. Run all Phase 1 release gates before merge.

## Deployment and remaining acceptance

- Do not activate V2 solely on the basis of these changes. Actual tenant runtime and incident logs are still unverified.
- The added inboundTiming revision key deliberately invalidates old frozen V2 plans that lack it. Drain/reconcile old pending V2 turns before deployment, and test rollback and queued-envelope recovery. Do not bypass revision comparison.
- Validate real model behavior for conversational follow-ups, English/Hindi/Hinglish, spelling variation, date ambiguity, memory recall, prompt injection and multi-intent messages. The evidence registry and verification instructions are not proof of model semantic accuracy.
- Test post-erasure/mutation context rebuilding and redaction across all consumers; the pre-action analyzer snapshot is still used for composition/verification. Do not certify full erasure or production readiness.
- Phase 3 dynamic intent orchestration and later tool, recovery, performance and migration phases remain separate work.

Status: Phase 2 initial V2 implementation and regression coverage committed; full CI, live-model and production acceptance pending. Main and deployment unchanged.
