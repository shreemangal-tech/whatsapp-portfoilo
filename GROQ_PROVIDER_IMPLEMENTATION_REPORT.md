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

## Focused combined-branch review — 29 November 2026

Reviewed only endpoint/authentication/model selection, V1/V2 provider routing,
strict schemas/reasoning tokens, privacy/accounting/rate limits, and Compose/env.
Starting combined source: 2732b7034d24cdc14923ab0cd55075ab616425db.
The separate-branch/base statements above describe the historical implementation
checkpoint, not the current merged branch or fresh acceptance evidence.

Confirmed defect: portfolio-day-organizer.ts retained OpenRouter key/model
lookup while the shared transport selected Groq. With both keys configured it
could send the wrong provider credential to Groq; Groq-only configuration skipped
AI. Replaced those two lookups with the existing provider setting helper. Added
three focused cases: Groq with/without OpenRouter settings and unavailable Groq
privacy with OpenRouter credentials present. No provider fallback is allowed.
Initial execution reproduced two failures out of five before the fix.

Other inspected production AI paths (V1 planner/reply/preview, intent compilation,
lead extraction and V2 analysis/authorization/composition/verification/recovery)
use the configured provider. Named OpenRouter shadow ports deliberately retain
explicit OpenRouter selection; they are isolated evaluation ports.

Groq endpoint/Bearer authentication and configured GPT-OSS model names match the
official API. Strict nullable-required field adaptation preserves local domain
validators. max_completion_tokens and low reasoning effort match GPT-OSS request
parameters; response truncation is rejected, not treated as successful JSON.
Existing reservations and independent verification remain unchanged. No live
model claim is inferred from local schema normalization.

Privacy attestations remain mandatory; they do not independently prove account
ZDR/free-tier configuration. OpenRouter request privacy parameters are preserved.
Actual prompt/completion usage is recorded; missing provider cost is not invented
as zero and existing cost gates may block subsequent attempts. Local cooldowns
respect the implemented Retry-After handling without provider switching; they
are not distributed quota enforcement. No new accounting architecture was added.

Executed: 19/19 provider/day-organizer/OpenRouter-shadow unit cases, 5/5 runtime
configuration cases, changed-file strict ESLint and API typecheck all PASS.
Production Compose was resolved with synthetic Groq settings and asserted to
forward all eight provider fields to API and worker; no containers started.
An initial generic TLS fixture value was rejected as an undefined volume;
using an absolute fixture bind path corrected the check without Compose edits.
No complete test suite, paid/live AI call, deployment or Round 2 audit was run.
Round 2 implementation and OpenRouter support are preserved.

Remaining acceptance: actual Groq schema/model responses (including reasoning
completion headroom), ZDR/account tier and quota verification, live quality/cost,
and combined full regression/hosted CI. The existing unmetered owner-organizer
path predates this integration and was not redesigned. Production remains BLOCKED.
This review makes no new claim that broader Round 2 acceptance is complete.

Reviewed primary references:

- https://console.groq.com/docs/api-reference
- https://console.groq.com/docs/structured-outputs
- https://console.groq.com/docs/your-data
- https://console.groq.com/docs/rate-limits

## Bounded combined regression — 29 November 2026

Starting source d1e576a82c1d84ee4c8aa7e4ce8b52fe1aeff3bb. One focused initial
campaign and one corrective rerun only. Previously passed 24 provider/day/
shadow/runtime tests were excluded and are not added to these counts.

Initial units: 244/248 passed across ten selected files: OpenRouter reply,
assistant preview, V1 planner service/behaviour, AI budget, lead intelligence,
intent catalogue/indexer, reply verification and recovery policy.
Four preview tests failed reproducibly because the full budget-module mock
omitted the new activeVerificationCompletionLimit export used by the combined
service. The test now partially mocks only reserve/finish persistence, retaining
actual provider-aware limits and other real exports. No assertions or production
budget, verification, provider or recovery code changed.

Initial integration: 173/174 passed across the complete booking-actions,
memory-erasure, turn-store/metering and leads files. This includes signed V1/V2
original conversation traces, booking/memory recovery, independent verification,
usage accounting and actual lead/intent machinery. Providers/Meta are fixtures;
PostgreSQL and Redis use only the existing isolated audit services. Conversation
fixtures in this run use OpenRouter selection; prior Groq transport contract
coverage is retained, not re-counted as new Groq conversation execution.

The single integration failure was fresh-future in trusted field-erasure
chronology: MEMORY_REDISCLOSURE_POLICY_REQUIRED instead of ACTIVE. That case
makes no AI calls and its production/test logic was not changed by the merge.
An integration-specific root cause is not established. No timestamp/privacy
guard or expected ACTIVE assertion was relaxed and no speculative fix was made.

Single corrective rerun: assistant preview 20/20 passed; exact unchanged
fresh-future chronology case 1/1 passed, 27 excluded by filter. Therefore all
248 selected unit cases and all 174 selected integration cases have a passing
execution, but the original chronology failure remains an unresolved intermittent
risk. This is not a wholly green original campaign or a 443-distinct-case total.
No additional rerun or continuous repair loop was performed.

Evidence: audit-groq-regression-{units,integration,corrective-units,
corrective-integration}.log. Changed-test lint/format and whitespace checks passed
before committing. No browser, full workspace suite, 266-case corpus, live/paid
AI call, architecture change or expanded audit was run. Live Groq semantics,
account policy/quotas and broader mandatory CI acceptance remain blockers;
production remains BLOCKED.
