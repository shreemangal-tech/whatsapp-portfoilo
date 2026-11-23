# Normal Questions and Multi-Intent Reliability — Engineering Review

**Date:** 22 November 2026  
**Repository:** shreemangal-tech/whatsapp-portfoilo  
**Branch:** codex/whatsapp-deep-inspector-20261122 (Draft PR #14)  
**Verdict:** **NOT production-certified.** Customer understanding can be improved and omissions prevented more safely, but no probabilistic AI can be guaranteed correct on arbitrary unseen text.

## Findings from code-level inspection

| ID  | Severity | Confirmed failure mechanism                                                                                                                                                              | Correction                                                                                                                                                                                                                                      |
| --- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | High     | Fact retrieval previously concatenated the new message with old customer/bot topics. Up to 24 candidate slots could be spent on a prior subject while the current request was ignored.   | Retrieval now prioritizes the **latest** customer query; old chat context joins retrieval only for short referential follow-ups. Prior messages remain context, not business evidence.                                                          |
| R2  | High     | Coverage split only on some punctuation and English/Hinglish conjunctions. In `website, SEO aur discount`, coverage of one large clause could disguise missing subrequests.              | Language-neutral separators now include commas with following spaces, Hindi conjunctions, sentence punctuation and semicolons. Every extracted segment is an **exact** model-schema enum and independently checked for uniqueness/completeness. |
| R3  | High     | `uncoveredCustomerClauses` allowed a substring of a compound clause to count as full coverage.                                                                                           | Mandatory exact source-anchored coverage for each recognized compound segment; duplicates, merged requests and missing spans fail closed to owner follow-up.                                                                                    |
| R4  | High     | The response generator allowed only **10 cited facts/missing topics** against a **24-request** coverage limit. Distinct answerable facts #11–#24 could not be cited.                     | Align fact citations, intent matches, missing topics, verification and preview contract to 24, with bounded model response size.                                                                                                                |
| R5  | Medium   | Long messages used almost the same generation-token limit as one FAQ. Large structured coverage responses could truncate.                                                                | Token reservation scales with detected request count up to 4,000 completion tokens; owner preview reserves matching headroom. If plan quota is unavailable the app uses the existing owner case/fallback path.                                  |
| R6  | Medium   | Customer budget/corrections were forced into `ANSWERED` business evidence or `NEEDS_CLARIFICATION` despite being given by the customer.                                                  | Add `CUSTOMER_FACT` status with exact customer quote provenance; a customer-fact-only acknowledgment need not cite business policy or trigger owner intervention.                                                                               |
| R7  | Medium   | A service answer plus one missing _customer_ detail could be rejected because requirements clarification was allowed only when **all** coverage dispositions were `NEEDS_CLARIFICATION`. | Allow mixed `ANSWERED` + `CUSTOMER_FACT` + `NEEDS_CLARIFICATION` with verified grounding and no invented owner promises.                                                                                                                        |
| R8  | Medium   | Lexical typo correction only accepted unique one-edit matches. Common Romanized transpositions could miss approved facts.                                                                | Use bounded two-edit distance only for 7+ letter tokens and accept uniquely best candidates; ambiguous results stay uncorrected.                                                                                                                |
| R9  | Medium   | Earlier clause could consume three candidate slots before a later question got any evidence.                                                                                             | Retrieve a first source for _each_ recognized clause, then second and third sources, then paragraph-wide fallback.                                                                                                                              |
| R10 | Medium   | Published business-identity core facts consumed candidate space even when user asked unrelated detailed questions.                                                                       | Use core discovery card only when lexical retrieval has no candidates.                                                                                                                                                                          |

## Implemented processing model

```text
Latest WhatsApp customer text (signed source)
   -> redact customer contacts for model prompt
   -> preserve exact source/segment excerpts and prior-turn referents
   -> grammar-based boundary discovery (not hardcoded business intents)
   -> per-clause owner-approved evidence retrieval
   -> optional versioned owner AI intent aliases
   -> model: cited answer + one disposition for EVERY source segment
   -> server: exact coverage, duplicate, fact source, price/link checks
   -> independent grounding/content verifier
   -> one customer-language response
        + persisted owner case for unanswered/owner-required items
   -> outbound revision, takeover, consent, send-window checks
```

For messages with **more than 24 separable segments**, the engine must **not claim exhaustive coverage**. It follows the existing fail-closed owner-review route instead. Unsupported business details must never be invented. Even a seemingly complete message is still subject to model verifier and transactional send checks.

## Engineering research that informed this change

- **Azure AI Search agentic retrieval:** complex questions benefit from splitting into several focused subqueries, merging retrieved evidence, and reranking by coverage: https://learn.microsoft.com/en-us/azure/search/agentic-retrieval-overview
- **Azure Architecture Center:** recall and reranking must be measured independently from final answer fluency: https://learn.microsoft.com/en-us/Azure/architecture/ai-ml/guide/rag/rag-information-retrieval
- **Anthropic Contextual Retrieval:** production-grade recall can be further improved with context-aware hybrid lexical + embedding search and reranking, not merely adding prompt rules: https://www.anthropic.com/research/contextual-retrieval
- **Rasa CALM:** language understanding is separate from authoritative workflow execution and repair: https://learning.rasa.com/rasa-pro/dialogue-understanding/
- **OpenRouter:** strict JSON output requires provider compatibility and runtime validation; `require_parameters=true` is already used: https://openrouter.ai/blog/tutorials/structured-output-llm/
- **OpenAI evaluations:** continuous datasets, segmented intent recall and regression tests are required to prevent silent behavior regressions: https://developers.openai.com/api/docs/guides/evaluation-best-practices
- **OWASP RAG:** user/source text remains untrusted, with explicit source isolation and no arbitrary model actions: https://cheatsheetseries.owasp.org/cheatsheets/RAG_Security_Cheat_Sheet.html

## Required release evaluation

Build a **frozen, human-reviewed evaluation set** with at least:

- 100 single-topic real customer questions with approved/unapproved knowledge variants;
- 100 2–5 intent messages (website + SEO + timeline + price + owner);
- 100 6–24 intent messages, including repeated/contradictory/overlapping goals;
- 100 Hindi, Devanagari, Roman Hinglish, slang and typo variations;
- 100 multi-turn corrections and referential follow-ups;
- 100 out-of-scope, invalid owner rules, provider 429/timeout and malicious instructions.

Score **atomic intent recall**, _knowledge-evidence recall per intent_, _unsupported business claims_, _owner case persistence_, _reply delivery and duplication_, _correction handling_, _source attribution_ and _latency/cost_. A single valid JSON or approved model-verifier result is NOT evidence of full task success. Human reviewers should label every expected atomic intent and whether owner approval is required.

### Hard release gates

- 0 known omitted required intent in the frozen acceptance set.
- 0 invented booking status, owner discount, price or delivery commitment.
- 100% owner-required questions persisted with the signed inbound source.
- 100% covered cited facts drawn from the current tenant's approved snapshot.
- Verified no cross-tenant information or stale queued direct-reply delivery.
- Zero build, typecheck, migration or test-suite failures.
- Signed Meta/OpenRouter/PostgreSQL/Redis staging pilot passes including recovery paths.

These are **test targets**, not achieved scores.

## Verification status

- **Isolated test completed locally:** TypeScript compile plus 12 direct assertions of the standalone grammar/coverage helper (not a substitute for repository unit/E2E).
- **Committed code tests:** cases for multi-clause boundaries, exactness, duplicate coverage, 4,096-character input, fresh-goal retrieval, long output budget, owner facts, clarifications and typo recall.
- **Not executed:** full monorepo TypeScript checks, Vitest, PostgreSQL integration, Playwright and real WhatsApp/OpenRouter; GitHub Actions jobs still fail before recording any steps.
- **Known remaining quality gap:** implicitly mixed intents without grammar boundaries and very large/differently worded owner knowledge still require a measured multilingual semantic/hybrid retriever. Do not claim that lexical aliases alone solve all free-form language.
