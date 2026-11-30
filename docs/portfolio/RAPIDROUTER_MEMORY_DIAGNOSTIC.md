# Together GPT-OSS memory diagnostic — 2026-11-29

Status: memory proposal defect fixed in the observed synthetic cases; complete V2 acceptance FAILED. Production approval remains BLOCKED. No deployment or main merge.

Follow-up: [composition diagnostic](RAPIDROUTER_COMPOSITION_DIAGNOSTIC.md) records the subsequently verified composition recovery, successful recall/multi-intent replies, and remaining correction/identity-accuracy blockers. The historical results below are unchanged.

## Confirmed cause and scope

Raw Together analysis JSON, captured before application parsing or normalization, omitted RECORD_MEMORY at all three reasoning settings. Low and high chose NO_ACTION. Medium invented an UPDATE_INQUIRY target instead of proposing memory. Therefore the original missing proposals were model omissions, not database rejection or backend removal.

The shared transport supplied a model-visible compact structural contract only for Groq. The non-Groq V2 request supplied the unchanged strict schema but did not expose the same action contract in its instructions. The semantic instructions also failed to explain that supplied customer facts should become proposals without a separate “remember” command. A structural-contract-only experiment restored identity memory, but did not reliably capture objective facts. A subsequent run proposed objective facts without the required inquiry references; the existing scope guards correctly rejected them. The final fix exposes the authoritative contact/objective field lists and required dependency rules to the analyzer, derived from existing memory-policy constants.

The fix does not extract values in backend rules, invent evidence, authorize actions, change schemas, or bypass validators. Structural descriptions now understand the original oneOf/const/optional fields as well as Groq's adapted wire schema. The Groq transport path retains its existing instructions and schema adaptation. V1 and non-analysis request instructions are unchanged.

## Request and reasoning comparison

The existing Groq baseline report recorded 6,979 system-instruction characters, 2,525 context characters, 7,083 strict-schema characters and a 17,213-byte body. It proposed both identity facts, independently authorized them with GPT-OSS 20B and persisted them; composition subsequently hit HTTP 429. It was not a complete successful customer-turn baseline. Its full historical request body was not retained, so historical byte-for-byte equivalence cannot be claimed.

RapidRouter's original request used 4,786 system-instruction characters, the same 2,525 context-character count and a 6,990-character unadapted strict schema. Groq additionally uses max_completion_tokens and reasoning_effort; this diagnostic used RapidRouter's unified reasoning.effort, max_tokens, locked Together routing and require_parameters. No live Groq calls were made.

Three Together analysis requests shared an identical non-reasoning payload SHA256: bd17a8c7605df7a335e007df1178581cc8584d88d3789dcb5987663f927552f8.

| Effort | Input | Output | Reasoning (included in output) | Latency |       USD | RECORD_MEMORY |
| ------ | ----: | -----: | -----------------------------: | ------: | --------: | ------------- |
| low    |  1704 |    287 |                             45 |  3.303s | 0.0004278 | none          |
| medium |  1704 |   1357 |                            821 | 11.843s | 0.0010698 | none          |
| high   |  1704 |   1829 |                           1501 | 15.303s |  0.001353 | none          |

All returned HTTP 200 from Together. The returned reasoning usage strongly supports that effort affected generation; an upstream request trace proving the provider's internal setting is unavailable. Higher effort alone did not correct the omission. Provider prompt caching was reported; full-response caching was disabled and no Idempotency-Key was supplied. The separately disclosed disconnected-response retention uncertainty remains accepted only for synthetic evaluation.

## Final live acceptance and remaining failure

Fixed application source, fresh isolated PostgreSQL database, recording Meta adapter, low reasoning and test-only 120-second deadline:

1. Identity turn: independently authorized and committed customerName=Rahul and businessName=ABC Fashion with CUSTOMER_STATED provenance and exact source spans. Verified reply: “Your name (Rahul) and company name (ABC Fashion) have been recorded.” 12.688s; 9,008 input and 891 output tokens across four stages.
2. Project turn: independently authorized CREATE_INQUIRY and both RECORD_MEMORY actions. Requirement=ecommerce website and budget=30000 were actually committed to the same inquiry. The turn then deferred with VERIFICATION_FAILED after composition; no final reply was sent. 19.639s; 8,943 input and 1,848 output tokens across three stages. This is a failed acceptance result, despite successful persistence.
3. Recall turn: NOT EXECUTED after the preceding failure. Full continuity and final project-reply verification remain unaccepted. Composition HTTP 200 alone does not establish a valid reply. The current capture does not retain its raw composition content, so the exact local composition rejection needs that missing diagnostic; do not infer an independent verifier rejection when no final verification call occurred.

No guards were relaxed to improve acceptance. Committed memory must not be replayed as new mutations. The production 25-second shared V2 deadline remains unchanged.

## Verification, evidence and spend

73 focused provider, analysis, authorization, source-resolution and memory-policy tests passed. Changed-file strict lint and API typecheck passed after type-safety corrections; no assertions or rules were disabled. No complete workspace or browser suite was run.

Local sanitized evidence is retained in ignored .tmp directories: rapidrouter-together-reasoning-results, rapidrouter-together-contract-results, rapidrouter-together-fixed-results and rapidrouter-together-scope-results. The consolidated report is .tmp/rapidrouter-memory-root-cause-summary.json. Raw analysis content and exact synthetic request capture are test-only and are not committed.

This task dispatched 24 actual inference requests, including all three comparison variants (the comparison wrapper's top-level providerRequests count alone undercounts them). Total returned cost: USD 0.0146487, converted at RapidRouter's reported INR 96.66/USD to INR 1.415943342. Remaining authorized budget: approximately INR 3.456096. No further inference is running. Account ZDR/training/capture settings, production configuration and secrets were not changed. RapidRouter remains an isolated test transport overlay, not a completed production provider integration.
