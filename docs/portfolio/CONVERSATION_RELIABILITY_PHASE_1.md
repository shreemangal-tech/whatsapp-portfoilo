# Conversation reliability Phase 1 — cleanup and incident diagnosis

Date: 2026-11-28. Base: main 45fa686c21b06755524c269d8d6ef1576730b2ad. Branch: codex/conversation-reliability-simplification; draft PR #15. This is the new reliability roadmap Phase 1, not the previous architecture P1 acceptance certification.

## Observed symptom and scope

The reported WhatsApp exchange showed delivered generic fallback replies to an assistant identity question, a misspelled service requirement and a follow-up meeting request. The correctly spelled service requirement received a meaningful answer. These are observed customer outcomes, not evidence of which engine or exact internal rejection produced them. No production database, deployed configuration or incident log was available.

## Findings and implementation

| Component                  | Decision and rationale                                                                                                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 identity recognition    | Correct punctuation normalization mismatch (apostrophe becomes a space). Reuse existing assistant greeting, not new business-specific copy. Compound requests remain outside the narrow identity exception.                                                                                                   |
| V1 contextual planner      | Avoid planning when the latest persisted inbound already has the same source ID, or an input is strictly older than the state-driving inbound. Keep equal timestamps eligible; final transaction ordering/deduplication stays authoritative.                                                                  |
| Planner history read       | Move recent dialogue query behind successful budget reservation; on quota denial no history fetch or provider call. Keep reservation closure in finally. If a database error follows reservation, accounting remains conservative.                                                                            |
| AI quota policy            | Replace opaque combined denial predicate with reason-coded early exits. Identical authorization rules, quotas, plan restrictions, and provider metering. Customer-reply denial is warning-level; background/planning denials are debug-level. No secrets, chat content, or phone numbers in added log events. |
| Production configuration   | Propagate PORTFOLIO_ANALYZER_MODEL and PORTFOLIO_VERIFIER_MODEL through shared production API/worker Compose environment; add examples, no model selected or tenant activated.                                                                                                                                |
| V2 ownership               | Existing routing already skips V1 planner for pinned V2. Preserve durable admission and no automatic fallback into V1.                                                                                                                                                                                        |
| V2 earlier PR improvements | Assistant identity evidence, bounded informational partial re-verification and model diagnostics remain in the draft; no blanket verifier bypass.                                                                                                                                                             |

No database migration, provider API contract, webhook signature, queue, message retry rule, booking mutation, tenant isolation, privacy restrictions, plan limits, or owner takeover behavior is intentionally removed.

## Deferred removals and why

- Do not delete V1 planner, intent index, JSON memory or old booking flow while unpinned tenants still depend on V1. Inventory active tenants and verify new runtime before migration.
- Do not bypass deterministic signed workflow validation or independent verification of factual/action claims.
- V1 may consume separate planning and reply attempts. Do not raise caps silently or disable planning globally: free-text and multi-intent behavior depends on it. Future unified orchestration must replace this dependency before retirement.
- Do not hardcode business intents, spelling dictionaries, replies, prices or appointment data. Generic identity and workflow controls are distinct from business-specific facts.
- Full booking continuation and semantic typo accuracy require real model evaluation; prompts alone do not prove a fix.

## Read-only incident runbook (authorized operator only)

Use the deployed build SHA and a single confirmed tenant/conversation UUID. Use a read-only PostgreSQL role on the correct environment; do not export chat content, credentials, customer phone numbers, raw webhook payload or secrets. SQL below uses psql variables clinic_id, conversation_id, from_ts, to_ts, set by the operator; timestamps must include timezone. Run in a read-only transaction. If a table is absent, record deployed migration state rather than creating it.

```sql
BEGIN READ ONLY;

SELECT COALESCE(r.engine_version, 1) AS engine_version,
       r.phase, r.revision, r.updated_at
FROM clinics c
LEFT JOIN portfolio_automation_runtimes r ON r.clinic_id = c.id
WHERE c.id = :'clinic_id'::uuid;

SELECT id, created_at, direction, sender_type, status,
       failure_code, outbound_send_state
FROM messages
WHERE clinic_id = :'clinic_id'::uuid
  AND conversation_id = :'conversation_id'::uuid
  AND created_at >= :'from_ts'::timestamptz
  AND created_at < :'to_ts'::timestamptz
ORDER BY created_at, id;

SELECT created_at, finished_at, provider_calls, metered_calls,
       reserved_completion_tokens, completion_tokens,
       generation_outcome, verification_outcome, reply_outcome
FROM portfolio_ai_reply_attempts
WHERE clinic_id = :'clinic_id'::uuid
  AND conversation_id = :'conversation_id'::uuid
  AND created_at >= :'from_ts'::timestamptz
  AND created_at < :'to_ts'::timestamptz
ORDER BY created_at;

SELECT created_at, action, after_json->>'reason' AS reason
FROM audit_logs
WHERE clinic_id = :'clinic_id'::uuid
  AND entity_type = 'CONVERSATION'
  AND entity_id = :'conversation_id'::uuid
  AND action = 'BUSINESS_AI_OWNER_FOLLOWUP_SAVED'
  AND created_at >= :'from_ts'::timestamptz
  AND created_at < :'to_ts'::timestamptz
ORDER BY created_at;

SELECT created_at, engine_version, state, reason, turn_id
FROM portfolio_turn_admissions
WHERE clinic_id = :'clinic_id'::uuid
  AND conversation_id = :'conversation_id'::uuid
  AND created_at >= :'from_ts'::timestamptz
  AND created_at < :'to_ts'::timestamptz
ORDER BY created_at;

SELECT created_at, id, status, terminal_reason, replan_count
FROM conversation_turns
WHERE clinic_id = :'clinic_id'::uuid
  AND conversation_id = :'conversation_id'::uuid
  AND created_at >= :'from_ts'::timestamptz
  AND created_at < :'to_ts'::timestamptz
ORDER BY created_at;

ROLLBACK;
```

Worker logs: search PORTFOLIO_AI_RESERVATION_DENIED, PORTFOLIO_TURN_PLAN_SKIPPED, BUSINESS_AI_PROVIDER_FAILURE, BUSINESS_AI_VALIDATION_REJECTED, PORTFOLIO_V2_MODEL_UNAVAILABLE, PORTFOLIO_TURN_PLAN_UNAVAILABLE. Correlate tenant/turn/attempt identifiers and timestamps. For V2 check whether both model variables are nonempty in the actual worker (do not print API key). Check subscription quotas without changing them. First-contact planning can use a synthetic budget bucket, so the conversation-scoped attempt query may omit its initial plan; do not infer zero provider calls solely from that query.

## Verification performed and remaining gates

- Source-level audit of current main and branch, review of changed guards and production environment wiring.
- Focused JavaScript harness applied the fetched identity matcher and equivalent normalization to 10 identity/negative/compound examples: 10/10 passed. This is not a Vitest run.
- Extracted previous and revised post-count quota gate expressions compared using a modeled shared headroom helper over 322,560 combinations of purposes, limits, usage and thresholds: zero authorization differences. This is not a PostgreSQL integration test.
- Added 4 planner behavior regressions, 6 quota denial cases, and additional identity punctuation cases; prior PR also has V2 partial verification regressions. These repository tests are not yet executed.
- GitHub Actions run 46166014481 (b5ebfa0cef6c3bce15f284ae2ca34e213e8a9f18): validate and admin-browser failed with zero steps. Previous run 46165937812 same outcome. Current cause not verified. Local execution environment has Node 22, not repository-required Node 24; pnpm, Docker and psql unavailable. Full formatting, lint, typecheck, unit/integration, browser, Compose and live Meta/OpenRouter tests are not certified.

Before merge, run pnpm install --frozen-lockfile, pnpm db:generate, pnpm format:check, pnpm lint, pnpm typecheck, pnpm test, pnpm db:deploy (disposable test DB only), pnpm --filter @clinic/database --filter @clinic/api test:integration, pnpm --filter @clinic/api test:e2e, pnpm build and relevant CI/browser checks. Replay the four reported messages with real configured model on a test tenant and assert no false owner handoff, no invented booking and retained obligations. Record actual provider outcome, latency and cost. Require reviewed cutover/rollback before any runtime activation or V1 deletion.

**Status: initial Phase 1 code changes and source audit committed; runtime incident diagnosis and release acceptance remain incomplete.** Main and deployment untouched.
