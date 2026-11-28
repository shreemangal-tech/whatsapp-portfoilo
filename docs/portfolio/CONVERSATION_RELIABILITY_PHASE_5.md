# Conversation reliability Phase 5 — risk-based reply verification

Date: 2026-11-28. Branch: codex/conversation-reliability-simplification. Draft PR #15. Builds on reliability Phase 4 commit 97f8f3be7a0b2375e537e6e7d640c712d7950a62.

## Implemented

- Reuse the existing standalone greeting/assistant identity recognizer and existing assistantWelcome renderer with the current published business name. No new business-specific canned response, keyword dictionary, service, price, customer data or provider model added. The deterministic path is deliberately limited to the existing greeting/identity exception, not arbitrary generated courtesy or clarification text.
- Server greeting eligibility requires an active V2 pin, exactly one original non-redacted span, no committed actions, no active workflow, outstanding objectives/offered slots, memory conflict warnings, custom behavioral instructions or unresolved earlier obligations. Own planned obligations are allowed for frozen dispatch. The greeting consumes no model calls or paid AI reservation. Normal free-form model output never bypasses independent semantic verification.
- Persist SERVER_GREETING mode in frozen reply provenance. At dispatch regenerate the exact server-owned greeting using the current scoped context and require exact text, source and evidence agreement, no tool results or approved recovery, and the unchanged existing revision/relational fences.
- Move deterministic checks for unit IDs, source coverage, known and correctly scoped tool evidence, duplicate coverage and supported literal tokens ahead of final semantic verification. Structurally invalid units are excluded before provider verification. If nothing remains, no final verifier call occurs. The exact candidate envelope includes omitted span IDs so independent valid units can be verified while unresolved requests stay in the ledger.
- Derive conversational, grounded-information and tool-result verification categories from evidence and committed results, not model-provided risk labels. All generated units still receive an independent semantic verdict; factual claims, numeric roles, appointment status, memory and owner actions retain strict checks.
- Require an exact one-to-one verifier verdict over the submitted units, rejecting duplicate, missing or unknown decision IDs. Bounded informational partial repair still re-verifies the exact smaller envelope; it carries explicit omitted-span IDs and size guard. No extra model call was introduced. Existing budget, deadline, transaction authorization, outbox and safety rules remain.
- No database migration, model selection, runtime pin change, production deployment or V1 deletion.

## Verification

- Source-extracted JavaScript harness using the committed greeting matcher, existing renderer, deterministic eligibility, evidence risk and verdict functions: 35/35 checks passed. Includes standalone questions, compound/negative routing examples, inactive runtime, workflow, earlier and current obligations, custom owner rules, redaction, name controls and exact decision cardinality. This is not a TypeScript/Vitest/database test run.
- Added formal routing/verdict unit fixtures and mocked-provider PostgreSQL/WhatsApp ingress integration fixtures for zero-call standalone identity and pre-verification filtering of an unsupported literal claim while retaining a valid answer. These repository tests remain unexecuted.
- GitHub Actions run 46168928316 (aecdb9773d0cadb95b4c07ec88da6b02ee0ec757) reports both validate and admin-browser failed with zero executed steps. Cause not established. Full typecheck, formatting, lint, build, Vitest, database, real provider and end-to-end checks remain pending.

## Limitations and rollout gates

- Greeting optimization is deliberately narrow and uses existing product greeting, not arbitrary owner-defined or AI-generated text. Contextual conversations, pending workflows, mixed intents and custom behavioral rules take the usual AI route.
- Evidence risk is a routing signal, not proof of safety or meaning. Independent semantic verification remains mandatory for all generated text. Ordinary free-form conversation usually remains two calls; tool reads three; mutations up to four. No measured latency/cost savings beyond the structural zero-call/early-exit design.
- Rejected or omitted spans remain unresolved, not automatically answered. Multiple mutations in a single indivisible span and more natural recovery of unsupported requests remain future work.
- Before merge verify all earlier release gates, exact frozen greeting dispatch and stale business profile changes, unresolved obligation retention, mixed-intent coverage, malformed verifier responses, recovery, owner takeover, real multilingual prompts and model latency/cost. Do not activate V2 solely because of focused source-level checks.
- Phase 6 advanced memory, Phase 7 recovery, Phase 8 cost/latency and Phase 9 full testing remain separate work.

Status: Phase 5 initial V2 implementation and regression coverage committed; full acceptance pending. Main and production unchanged.
