# V2 composition follow-up — 2026-11-29

Starting commit: 07b53417ae9eb168bdfc0f2984b8a397f4e3c3ce. Provider remained RapidRouter / Together / openai/gpt-oss-120b with low reasoning. Production approval remains BLOCKED. Complete V2 acceptance has NOT passed.

Follow-up: [memory correction acceptance](MEMORY_CORRECTION_ACCEPTANCE.md) records the subsequent successful fresh identity, objective memory, correction/history and multi-intent recall tests, along with the remaining production/deployment blockers. Historical failed results below are preserved.

## Confirmed composition failure

The original historical raw composition was not retained. A diagnostic recovery of that exact retained synthetic turn reproduced the local acceptance failure while forbidding analysis and action authorization calls. HTTP 200 and JSON/schema parsing succeeded. The returned unit cited fresh customer-memory references for just-mutated facts, invented a publishedFacts: prefix, and omitted the three required committed memory/objective action evidence IDs. Consequently unitCoversIntentSegments and evidence-membership checks rejected it before independent verification. This was an instruction/context alignment defect, not a failed database transaction or an independent verifier rejection.

The composer saw refreshed recall context, but the subsequent local validator deliberately removed changed recall evidence and required committed action-result references instead. That distinction was not represented explicitly in the composition input. Merely asking the model to cite exact IDs was insufficient.

The fix moves the existing authoritative evidence calculation before composition and passes allowedEvidenceIds and requiredEvidenceBySpan derived from the same validated analysis and actual results used by acceptance. No model citations are repaired or attached automatically. Exact evidence membership, source-group coverage, numeric-literal guards, calendar rendering, schema parsing, revision checks and independent verification remain intact.

An intermediate recovery correctly cited all required results but added an uncited consultation duration. Local acceptance correctly rejected it. Composition instructions now require every factual clause to be supported by its own citations, preserve literal numeric spellings, omit unsupported extra claims and avoid unsolicited scheduling proposals. This changes model grounding, not validation policy.

## Successful recovery without repeated mutations

Only the previously failed synthetic turn was explicitly requeued as a test fixture; normal claim/lease acquisition and recovery then ran. Production retry policy was not changed. Some no-call attempts were caused by the existing deferred state and local daily-attempt quota; these were not counted as inference successes. The isolated quota was increased to cover diagnostics while retaining the independent monetary reservation ceiling.

The final recovery dispatched only composition and independent verification, which accepted the exact unit. Every customerMemoryFact row remained byte-for-byte equal before and after recovery. Analysis and action-authorization calls were forbidden by the harness. The four original facts and their inquiry association remained unchanged; no memory mutation was replayed.

Accepted reply: “Your request for an ecommerce website with a budget of 30000 has been recorded, and an inquiry titled ‘ecommerce website project’ has been created.” The raw report uses typographic double quotation marks around the inquiry title.

| Stage                    | Input | Output | Reasoning included in output | Latency |        USD |
| ------------------------ | ----: | -----: | ---------------------------: | ------: | ---------: |
| recovery composition     |  4118 |    285 |                           31 |  3.286s |  0.0007887 |
| independent verification |  3903 |     87 |                           42 |  1.477s | 0.00063765 |

The frozen recovered reply was sent through the recording Meta adapter and its synthetic delivery callback before subsequent messages. No real WhatsApp message was sent.

## Actual subsequent acceptance

The same retained synthetic conversation contained customerName=Rahul, businessName=ABC Fashion, requirement=ecommerce website and budget=30000. Requirement and budget share the same inquiry.

- Recall passed: “Your name is Rahul, your company name is ABC Fashion, your budget is 30000, and your website requirement is an ecommerce website.” Independent verification accepted it; memory unchanged. 7.242s; 7074 input, 627 output, 101 reasoning tokens; USD 0.0014373.
- Multiple intents passed: “Your name is Rahul and your website requirement is an ecommerce website. We offer website design and development services, including ecommerce sites, as described in our service overview.” Independent verification accepted it; memory unchanged. 8.459s; 8747 input, 647 output, 178 reasoning tokens; USD 0.00170025.
- Correction acceptance FAILED: the first explicit correction proposed RECORD_MEMORY instead of CORRECT_MEMORY. The backend preserved existing active values and stored XYZ Studio and 35000 as CONFLICT rows. The composed clarification was independently accepted: “I see there’s a conflict with the updated information you provided. Could you confirm which company name and budget you’d like to keep?” 18.623s; 15029 input, 1633 output, 653 reasoning tokens; USD 0.00323415.
- A generic analyzer instruction was corrected to distinguish new facts from explicit corrections using supplied factRef values. Its follow-up live request still returned NO_ACTION and a repeated conflict clarification. No accepted reply was sent; correction remains unresolved. 4.241s; 4267 input, 314 output, 60 reasoning tokens; USD 0.00082845. Do not claim this instruction change establishes reliable correction acceptance.

A fresh identity reproduction also failed exact-value acceptance: the model proposed full introductory phrases as values (rather than just the name/company). Those quotes were authorized and persisted in that separate synthetic database. That accuracy limitation was not hidden or “fixed” with name-specific extraction rules. Identity success from the preceding verified baseline remains preserved, but fresh-run identity reliability is not universally proven.

## Verification and remaining blockers

112 focused unit tests passed, including provider contracts, structural coverage, authorization, source resolution, action planning and recovery policy. All 28 focused PostgreSQL memory/erasure/crash-recovery integration tests passed. Regression assertions now require recovered committed result IDs to appear in both the allowed citation set and the relevant required-per-span set. Existing replay assertions compare memory rows, counters and entity counts. Changed-file lint, API typecheck and formatting passed. No full workspace or browser suite was run.

Remaining engineering blockers: correction action selection/conflict resolution under real inference; fresh identity-value accuracy; production performance under the unchanged shared 25-second deadline. The focused composition/recovery defect is verified fixed in the observed run. Broader multi-language/product acceptance has not been established. RapidRouter remains an isolated transport overlay, not a completed production integration. Disconnected-response retention is approved only for synthetic evaluation; production privacy acceptance is still blocked.

## Evidence and budget

Sanitized full per-stage outputs, requests, database snapshots and costs are retained locally in ignored .tmp/rapidrouter-composition-final-summary.json, referencing all trace, recovery, acceptance, final-correction and multi-intent reports. No keys or raw diagnostics are committed. All business/customer data were synthetic, ZDR remained enabled, training and Capture remained disabled, and opt-in response caching, Idempotency-Key storage and unapproved provider fallbacks were not enabled. The isolated 120-second timeout was used; production timeout did not change.

This task made 17 inference requests, including failed diagnostic reproductions: USD 0.012114, converted at the returned INR 96.66/USD rate to INR 1.17093924. Remaining authorized evaluation budget is approximately INR 2.28515676. All provider calls have stopped. No main merge or deployment occurred.
