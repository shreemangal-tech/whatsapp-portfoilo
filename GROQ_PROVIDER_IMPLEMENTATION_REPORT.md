# Groq provider integration — implementation checkpoint

Base: 99cd573 (deployed main checkpoint). Separate branch; active reliability
branch untouched. **Not a release authorization.**

## Implemented

- Opt-in AI_PROVIDER=groq with fixed Groq Chat Completions URL. OpenRouter remains
  default and retains its request privacy parameters. No cross-provider fallback.
- Provider selection for existing V1 planner, business reply and preview, intent
  compilation, lead extraction, and V2 analyzer/authorizer/composer/verifier/recovery.
  Isolated OpenRouter shadow fixtures remain explicitly OpenRouter.
- Groq strict schema transport adapts optional fields to nullable required fields,
  restores omission before unchanged domain validators, handles the current
  capability-discriminated union, and rejects unsupported open objects/references.
- Usage reporting retains actual token counts, and suppressed requests are not
  counted as dispatched provider calls. Absent provider cost is not
  fabricated as zero. Existing subscription cost thresholds may therefore block
  Groq attempts if actual cost is unavailable; do not bypass those gates.
- Groq low reasoning, explicit extra verification/lead completion reservation,
  existing plan limits remain authoritative. V2 reservations are unchanged.
- Process-local cooldown on 401/402/403, 429 Retry-After and 5xx. This is not a
  distributed quota reservation system. The provider remains authoritative for
  organization-wide limits. Existing background capacity gates remain in force.
- Groq organization ZDR and Free tier must be confirmed by the operator.
  Inference cannot prove these account settings; the flags are attestations only.
- API/worker runtime validation and Compose environment, both env examples.

## Configuration (isolated test environment first)

In the Groq console confirm organization/project Free tier and enable ZDR at
https://console.groq.com/settings/data-controls. Do not send customer data
until privacy, account tier and compatibility gates are verified.

```dotenv
AI_PROVIDER=groq
GROQ_API_KEY=<secret, set in existing protected environment file>
GROQ_MODEL=openai/gpt-oss-120b
GROQ_ANALYZER_MODEL=openai/gpt-oss-120b
GROQ_VERIFIER_MODEL=openai/gpt-oss-20b
GROQ_LEAD_MODEL=openai/gpt-oss-20b
GROQ_ZDR_CONFIRMED=true
GROQ_FREE_TIER_CONFIRMED=true
```

Do not commit secrets. No tenant runtime pin is changed. Rebuild the API/worker
image after merging the verified integration; do not change the deployed main
or run a live pilot until acceptance is authorized. Rollback: restore previous
image/release and protected env or select AI_PROVIDER=openrouter with the original
credentials. There are no schema changes/migrations in this branch.

## Evidence and release blockers

The user's synthetic, direct Groq calls returned HTTP 200 on both GPT-OSS models
(120B 4979 ms, 20B 751 ms); they were not full application schema or privacy tests.

Added provider contract, schema normalization, V2 schema, cooldown and runtime
configuration tests. Executed a standalone Node 22 test harness against the exact
provider-helper Git blob 110f5d01d1bf8687a490da855b1d9fb53ae49fb3 (verified by
`git hash-object`): **6/6 passed** for provider selection, attestations, nullable
schema conversion, nested discriminated actions, unsupported schemas and cooldowns.
Standalone TypeScript 5.8 strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes
check of that helper passed. These are not the repository Vitest or integration
suite. Full TypeScript/lint/unit/integration/build/browser execution,
actual Groq schema compatibility, account ZDR, free-tier quotas, measured quality,
and coexistence with the latest Round 2 branch remain required. No live API calls,
production changes, V2 activation, main merge, deployment or paid inference were
performed. Do not interpret implementation or test source as passing evidence.

References:
- https://console.groq.com/docs/structured-outputs
- https://console.groq.com/docs/your-data
- https://console.groq.com/docs/rate-limits
- https://console.groq.com/docs/api-reference
