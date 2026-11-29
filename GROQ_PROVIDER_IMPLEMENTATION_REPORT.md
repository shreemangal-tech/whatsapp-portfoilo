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

## Confirmed V2 analysis HTTP 400 compatibility fix — 29 November 2026

Inspected the exact outgoing application request using one synthetic input through
signed ingestion and the existing V2 model pipeline. Request headers and message
contents were omitted from the diagnostic; schema and wire parameters were saved.
The locally supplied key was loaded without display; prior operator ZDR/Free-tier
confirmations were checked. Flags remain operator attestations, not remote proof.
No customer data or live WhatsApp transport was used.

First synthetic Groq request: HTTP 400, type invalid_request_error, param
response_format. Groq supplied no error.code (recorded null). Exact sanitized
message:

> invalid JSON schema for response_format: 'portfolio_turn_analysis': /properties/analysis/properties/segments/items/properties/action/anyOf/7/properties/input: 'required' present but 'properties' is missing

The captured node was REQUEST_OWNER.input: type object, properties {},
additionalProperties false, required []. The adapter added the redundant empty
required array to closed no-argument objects (also used by NO_ACTION). Groq's
schema parser treats the empty properties map as missing in this combination.
This was a confirmed provider/schema compatibility rejection, not evidence of
poor semantic understanding, missing context or unavailable credentials.

Minimal fix in portfolio-ai-provider.ts: keep properties {} and
additionalProperties false, omit required only when there are zero properties.
Nonempty objects still require every property; strict:true, optional-null wire
adaptation, domain validators, privacy, independent authorization and OpenRouter
transport remain unchanged. A required empty set is vacuous; the closed object
still prohibits every unknown key. The domain empty-object validator still rejects
invented fields. Official Groq schema requirements for required properties and
closed objects: https://console.groq.com/docs/structured-outputs .

Added ONE focused regression in portfolio-ai-provider.spec.ts. It failed before
fix (required: [] present) and passed afterward, asserting the exact closed-empty
wire shape and unchanged rejection of invented domain fields. Full provider
adapter file passed 11/11 with mocked transport; no broader suite was run.
API typecheck and whitespace checks passed. New regression and report formatting
were checked. Targeted lint reports seven existing diagnostics (five in the
adapter, two in prior tests); stdin lint of the exact committed HEAD reproduces
all seven with the same rules/locations. They are outside this confirmed HTTP 400
fix and were not disabled or repaired. Unrelated formatter changes were reverted
so the source diff contains only the empty-object fix and one added regression.

Second synthetic request: identical application path/model/schema purpose after
fix, HTTP 200, finish_reason stop; GPT-OSS 120B, prompt tokens 3596, completion
tokens 589, measured provider duration 1845 ms. The diagnostic deliberately stops
after analysis, so it does not certify composition, verification or the five-case
conversation. Two requests total of the authorized maximum three; no third call,
retry loop or further scenario was executed. Temporary credentials/env were
cleared by finally; synthetic databases and sanitized reports remain local.

Evidence under .tmp/groq-v2-diagnostic-results:
20261129_190809_070053c3.json (400, exact schema/error),
20261129_190939_cf1916ca.json (200, fixed schema/actual usage).
Mocked regression logs: audit-groq-empty-input-{red,green}.log.
No production configuration, timestamp/security guard, authorization rule or
architecture change. Production release acceptance remains BLOCKED.

## Groq generated-output schema adherence — 29 November 2026

Starting source 2a3f061. The five-message rerun stopped at typo analysis with
HTTP 400 / json_validate_failed: required action missing. A one-request focused
reproduction after the server-rendered identity reply also failed, this time
because segment.kind was outside the existing enum. The captured request
explicitly had strict:true. Only failed-generation JSON keys/types were retained;
no generated text/customer data or credential was logged. Thus missing action
was not the only observed adherence failure. Provider internals are unproven;
this report does not claim strict mode was disabled or that typo semantics alone
caused the error.

Minimal compatibility improvement: requestStructuredAnswer now adds the exact
existing server-owned Groq wire schema to the system instructions, explicitly
requiring nested required fields, exact enums and closed objects. The same schema
still goes to response_format with strict:true; unchanged domain validation,
exact-envelope independent verification and action authorization remain required.
No missing field is auto-filled, no invalid enum is coerced, and no canned
business reply/intent/phrase matcher was added. Customer context remains solely
in the untrusted user message. OpenRouter's original instructions and wire
parameters are unchanged. The extra prompt tokens are subject to the existing
usage accounting and unchanged budget/deadline limits.

Official reference: https://console.groq.com/docs/structured-outputs . It documents
strict JSON-schema outputs, required fields, closed objects and schema-guided
instructions. Explicit instruction reinforcement does not establish a universal
provider guarantee; future malformed results still fail closed.

Added one focused mocked regression for exact schema instructions, strict wire
format and unchanged user-message placement. It failed before the change and
passed afterward; complete provider file 12/12 passed. API typecheck, lint of
the changed production transport, and whitespace checks passed. Existing unrelated
provider-file lint findings remain as previously documented. No full suite was run.

Bounded actual application verification: only identity then the original typo
input, same synthetic V2 conversation, fresh isolated database, local recording
Meta adapter. Identity required zero provider calls. Typo analysis by GPT-OSS
120B returned HTTP 200, 5650 prompt/317 completion tokens, 1423 ms. Independent
GPT-OSS 20B reply verification returned HTTP 200, replyAccepted true and unit
accepted, 2110 prompt/63 completion tokens, 616 ms. Both finish reasons stop.
The normal frozen reply committed and simulated delivery succeeded without
fallback/terminal error; typo wall time 3310 ms. Total for the successful input:
7760 prompt/380 completion tokens. No memory/booking mutation occurred; their
full acceptance is not inferred from this informational reply.

Actual reply:
“Sure, I can help with that! Could you tell me a bit more about the website you’d
like—such as its purpose, any specific features you need, and your preferred timeline?”

Three provider requests total in this repair task (one failed reproduction and
two successful analysis/verification calls). No repeated five-scenario run,
background workers, live WhatsApp, production configuration, corpus or continuous
repair loop. Key was loaded from the ignored local file, never displayed/committed;
temporary environment was cleared/restored in finally. The user-supplied ignored
key file remains local. Prior explicit ZDR/Free-tier confirmations were reused;
account settings were not remotely certified.

Evidence: .tmp/groq-v2-diagnostic-results/20261129_194311_2f423376.json and
.tmp/groq-schema-fix-results/20261129_194514_e34fcb7e.json;
audit-groq-schema-instructions-{red,units}.log. Production remains BLOCKED until
remaining memory/booking, real-model quality and other release acceptance is met.

## Compact schema duplication optimization — LIVE ACCEPTANCE FAILED

29 November 2026. Requested change only: replace the full JSON schema echoed
into Groq system instructions with a structural contract generated from that
same wire schema. It enumerates nested object fields, arrays, union alternatives,
all enum values and action/input branches. Complete response_format schema,
strict:true, domain validators, privacy, authorization, independent verification,
customer context and model assignments are unchanged. No missing model field is
filled in and no invalid value is coerced. This is not production acceptance.

Offline measured schema-instruction text: analysis 7083 to 1490 characters
(5593 fewer, 79.0%); composition 590 to 103 (487 fewer, 82.5%). Complete strict
schemas remain 7083 and 590 characters respectively. Including the unchanged
analysis instructions and revised generic wrapper, system text is 12285 before
versus 6724 characters after (5561 fewer, 45.3%). These are character/size
measurements, not measured tokenizer savings. The new real request had 2525
customer-context characters, 7083 strict-schema characters and 16958 UTF-8 body
bytes. No customer context was removed.

Focused mocked provider file passed 13/13 before the live attempt. The added
regression checks real V2 allowed kinds, mandatory action, NO_ACTION empty input,
nested RECORD_MEMORY inputs, material size reduction, and absence of schema
mutation. The existing transport contract was updated to require the compact
outline while retaining exact strict schema and unchanged user-message placement.
No complete regression suite or architectural/model-routing work was performed.

Fresh-rate-window execution: only the previously failed first input,
“My name is Rahul and my company name is ABC Fashion.” New isolated synthetic
PostgreSQL database, same model assignments, no booking/typo/corpus test and no
live WhatsApp transport. The prior run was more than 65 seconds old before
launch. Hard cap five requests; exactly ONE was sent, then stopped immediately
on rejection. No retry, corrective live run or additional repair was attempted.

Before: actual previous analysis 5466 prompt + 795 completion tokens; subsequent
composition HTTP 429. After: analysis HTTP 400; Groq returned no usage, so actual
after-token consumption/reduction cannot be measured or claimed as zero.
Sanitized error code json_validate_failed, type invalid_request_error, no param:

> Generated JSON does not match the expected schema. Please adjust your prompt. See 'failed_generation' for more details. Error: jsonschema: '/units/0/evidenceIds' does not validate with /properties/units/items/properties/evidenceIds/minItems: minItems: got 0, want 1

The complete strict schema still requires at least one evidence ID and rejected
the malformed generated result; this constraint was not weakened. This live
attempt does not establish whether compact instructions contributed to the
rejection or it is another existing provider-generation failure. No successful
live compatibility/TPM fix is claimed. No customer reply was produced,
independent verification was never reached, and provider duration was 2026 ms
(total scenario 2851 ms). Read-only verification in the exact new database found
zero customer_memory_facts and customer name null. Memory persistence therefore
failed acceptance, not merely a report omission.

Evidence: .tmp/groq-compact-memory-results/20261129_201239_cc75359e.json;
synthetic database portfolio_groq_smoke_20261129_201239_cc75359e_test;
audit-groq-compact-contract-units.log. Temporary credentials/environment were
cleared/restored by the runner. The requested optimization is committed for
review with this failed acceptance explicitly recorded; it must not be promoted
as verified real-model behavior. Production remains BLOCKED.

## Mandatory reply evidence instruction — 29 November 2026

Starting source 67e2b13. The compact outline represented evidenceIds as [string]
and did not communicate its non-empty cardinality. The complete strict wire
schema still required minItems 1, so Groq rejected the previous generated empty
array. This confirmed instruction gap is the only behavior addressed here.

Added a 255-character instruction only when the schema actually defines reply
units with evidenceIds: every reply unit must cite at least one valid supplied
evidence ID appropriate to its content; never invent IDs or attach unrelated
evidence; unsupported units must be omitted with their requests unresolved,
never assigned empty evidenceIds. This is a generation instruction, not a citation
repair or execution permission. No evidence ID is attached by application code.
The full response_format schema/minItems, domain validators, memory/provenance,
privacy, authorization and independent exact-envelope verification are unchanged.
Verifier/authorization schemas without reply evidence fields receive no such
instruction. Compact schemas and model assignments are preserved.

ONE focused mocked regression was executed: before fix 1 failed; after fix
1 passed, 13 excluded by filter. It checks the exact evidence requirement and
anti-invention instruction, unchanged wire minItems 1 and domain rejection of
empty evidenceIds, plus no reply instruction on an unrelated schema. No broader
suite or additional conversation scenario was executed.

Only the previously failed first synthetic memory input was run in a fresh
isolated database: My name is Rahul and my company name is ABC Fashion.
Hard cap five requests, actual THREE; all HTTP 200 and finish_reason stop:

| Stage                    | Model        | Prompt tokens | Completion tokens | Provider ms |
| ------------------------ | ------------ | ------------: | ----------------: | ----------: |
| Analysis                 | GPT-OSS 120B |          4087 |               623 |        2067 |
| Composition              | GPT-OSS 120B |          1870 |               210 |         990 |
| Independent verification | GPT-OSS 20B  |          1945 |                67 |         594 |

Total actual usage 7902 prompt + 900 completion tokens across both models.
The 120B subtotal is 6790 prompt+completion tokens; 20B subtotal 2012. No provider
rejection or rate limit occurred. Previous full-schema-echo analysis was
5466 prompt + 795 completion; this analysis uses 1379 fewer prompt tokens (25.2%).
These are the same synthetic scenario with fresh IDs/time and different model
outputs, not a bit-identical paired semantic benchmark.

Compact analysis text remains 1745 characters versus original echoed JSON 7083
(75.4% smaller); actual full system text 6979 characters versus original 12285.
Customer context remains 2525 characters and the strict schema remains 7083.
No customer input or memory was removed to obtain the reduction.

Actual reply:
“Hi Rahul, thank you for sharing your name and company. How can I assist you
today? For example, would you like to learn about our services, check available
consultation times, or something else?”

The independent verifier returned replyAccepted true and accepted clarification-1;
the reply was COMMITTED and passed frozen dispatch and simulated delivery.
Total scenario latency 4715 ms. This verifies the observed evidence-array
rejection did not recur in this run, not a universal provider guarantee.

IMPORTANT remaining failure: persistedMemory was [], memoryFactCount 0 and
memoryActionResults []. Both customerName/businessName persistence checks failed;
the runner stopped with CUSTOMER_IDENTITY_MEMORY_NOT_PERSISTED. An acknowledgement
using the current message is not durable memory. Memory write planning/validation
was not investigated or repaired because it is outside this evidence-only task.
No subsequent messages, retries, booking, typo test or repair loop were run.

Evidence: .tmp/groq-evidence-memory-results/20261129_201841_a14acdb3.json;
synthetic DB portfolio_groq_smoke_20261129_201841_a14acdb3_test;
audit-groq-evidence-instruction-{red,green}.log. Credentials stayed local/ignored
and temporary process environment was cleared/restored by finally. No live
WhatsApp or production change. Production remains BLOCKED, including actual
memory persistence/continuity acceptance.
