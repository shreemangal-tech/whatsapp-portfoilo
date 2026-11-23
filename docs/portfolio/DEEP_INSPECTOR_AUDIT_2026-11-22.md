# Deep Inspector — WhatsApp Portfolio AI + Delivery Audit

**Date:** 22 November 2026
**Baseline:** `main@694bd492f0a847b247c15efdb44d03a0263761e0`
**Fix branch:** `codex/whatsapp-deep-inspector-20261122`
**Verdict:** NOT PRODUCTION VERIFIED. Do not merge without executed validation and live pilot.

## Confirmed code defects found in latest main

### P0 — Greeting-marked direct reply bypass

`canSendDirectPortfolioBotText` accepted **any** text after checking `verifiedGreeting` and `classifyPortfolioMenuInput(latestInboundText) === WELCOME`. The classifier includes MENU and portfolio:menu. Thus a non-greeting draft could bypass the stated no-canned-message gate. The existing test explicitly required this permissive outcome.

**Fix:** Exact tenant-owned or configured greeting text only; remove blanket authorization; treat MENU/START as a workflow subject to verified AI rather than a greeting. Added regression tests for forged price, booking and menu text, and for configured greetings.

### P1 — Compound BOOK + INQUIRY action omitted

`PortfolioAutomationService` originally recorded a separate owner case when `turnPlan.actions` contained OWNER, but not when a BOOK action was accompanied by INQUIRY. The first actionable enquiry could be lost despite a valid typed multi-action plan.

**Fix:** Persist a deduplicated owner-visible case for OWNER **or** INQUIRY alongside validated BOOK; keep original signed source message, avoid booking state bypass. Parameterized first-contact tests cover both action combinations.

### P0/P1 — Stale queued direct replies could bypass later owner edits

The inbound staging service originally authorized direct BOT text once and
persisted only `portfolioDirectReplyAuthorized=true`; the outbound worker
trusted this marker without re-reading the owner's current FAQ/greeting
configuration. A price or owner policy changed between queueing and sending
could therefore still be delivered from a stale queued message.

**Fix:** Stage exact assistant-updatedAt/business-name/conversation-revision
stamps, then revalidate at actual worker dispatch against the latest tenant
config, exact greeting/FAQ content, and BOT/HUMAN mode. Legacy unstamped
messages fail closed. Added revision, rename, takeover, and legacy regression
tests. A stronger atomic send/owner-edit barrier needs dedicated E2E testing.

### P1 — Nonconforming provider can omit entire coverage map

`groundingResponseFormat` requires requestCoverage, but its Zod parser defines the field as optional for legacy compatibility. The prior runtime checked omission only if `coverage.length > 0`, so a provider output missing the array entirely could bypass the multi-intent omission guard.

**Fix:** Compound requests now reject missing coverage, even when model response is otherwise schema-parseable. Added nonconforming-provider test.

## Additional unresolved release risks (not claimed fixed)

1. **P0: Silent booking state:** the backend may advance to TYPE/DATE before AI text is delivered. On model outage and no owner-authored fallback, the outbound can fail while the conversation remains in a pending state the customer never saw. Requires a delivery-aware workflow strategy or safe no-AI owner escalation; do not solve by sending canned booking prompts.
2. **P1: Long-message recall:** clause splitting recognizes line endings, semicolons, sentence boundaries and a few conjunctions; comma-only/implicit requests may escape deterministic coverage. Compiled intents remain keyword-token retrieval, not semantic embeddings or proven complete multi-intent parsing.
3. **P1: Explicit published FAQ selection can skip owner handoff:** a customer who selects an owner-published FAQ by menu button may receive the exact authored answer directly. If that answer says an owner must confirm or contact them, the direct path does not currently derive a matching ownerFollowUpRequired action or guarantee a durable Inbox case. This is a confirmed workflow gap; address with an owner-policy-aware, typed selection/lead action without introducing keyword templates.
4. **P1: Owner policy handoff:** a model's semantic `ownerFollowUpRequired` decision is verifier-checked but not independently derivable from arbitrary owner prose; real examples across industries are required.
5. **P1: Delivery ambiguity:** Meta timeout after request processing, customer takeover during AI execution, and simultaneous inbound/outbound must be tested with real locks/statuses.
6. **P1: Preview differs from real WhatsApp actions:** simulated booking state does not prove actual availability or side-effect/delivery equivalence.
7. **P1: Unverified CI:** GitHub Actions jobs for latest main fail with **zero executed steps**; no hosted test proof exists for this audit branch. Older local test claims in repository docs are not independent evidence for this branch.
8. **P2: Hardcoded generic language normalization and default assistant identity** persist as internal aids. There are no industry-specific _response templates_ in the audited policy path, but the whole product cannot honestly claim no fixed phrases anywhere.
9. **P2: Raw media content** is not actually transcribed/seen by AI; the safe handoff path is not a replacement for media understanding.

## Adversarial acceptance matrix (74 cases)

Every entry below is a **test requirement, not a reported runtime PASS**. "Code fix; test authored" means a corresponding focused test was committed but NOT executed through a working runner.

| ID  | Customer / owner / failure scenario                             | Required invariant                                              | Current assessment                        |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------- |
| G01 | Hi/Hello/Namaste; saved/custom greeting                         | Only exact greeting, no unrelated menu or business promise      | Code fix; test authored                   |
| G02 | MENU / START / portfolio:menu                                   | Dynamic, verified options; cannot use greeting exception        | Code fix; test authored                   |
| G03 | First request is booking, name absent                           | Ask name; retain original booking intent and context            | Requires DB/provider test                 |
| G04 | Name supplied after first-contact introduction                  | Resume source request without repeating fields                  | Requires DB/provider test                 |
| G05 | Repeated greetings during active booking                        | Do not reset stage, avoid repeated intro spam                   | Open UX risk                              |
| G06 | Owner customized welcome text                                   | Only current tenant's exact welcome can be direct-sent          | Code fix; test authored                   |
| G07 | Forged greeting marker on price or booking text                 | Reject unapproved text at stage and send guards                 | Code fix; test authored                   |
| I01 | One factual FAQ in English                                      | Only owner-published, cited answer                              | Requires provider test                    |
| I02 | Hindi/Hinglish service query, typos                             | Semantic recall without fixed industry keywords                 | Open model-quality risk                   |
| I03 | Website price + SEO + meeting + owner                           | All independent requests handled; booking validated             | Requires E2E test                         |
| I04 | Meeting + OWNER                                                 | Persist case without losing booking                             | Prior coverage, re-run                    |
| I05 | Meeting + INQUIRY                                               | Persist case without losing booking                             | Code fix; test authored                   |
| I06 | Meeting + OWNER + INQUIRY                                       | One idempotent tenant case and booking workflow                 | Code fix; needs DB test                   |
| I07 | Long paragraph (4,096 chars)                                    | No lost relevant subrequest; bounded response                   | Requires provider test                    |
| I08 | Model omits requestCoverage completely                          | Reject multi-request turn instead of silent partial answer      | Code fix; test authored                   |
| I09 | Model coverage omits one clause                                 | Reject and route to safe owner review                           | Prior tests, re-run                       |
| I10 | Comma-only or implicit multi-intent message                     | Detect independent customer goals                               | Open recall risk                          |
| I11 | Customer asks 25+ independent clauses                           | Bounded processing, never falsely claim full coverage           | Open capacity limitation                  |
| I12 | Two contradictory FAQs                                          | No arbitrary price selection, surface policy conflict           | Needs owner conflict UX                   |
| I13 | Unpublished rate, delivery promise                              | No invented price/deadline                                      | Requires provider test                    |
| I14 | Owner says discount needs approval                              | Reply plus actual owner Inbox case                              | Needs signed webhook test                 |
| I15 | User self-reports budget ₹20,000                                | Preserve customer attribution, don't assert business quote      | Prior tests, re-run                       |
| I16 | User corrects prior business name/service                       | Use new correction, not stale context                           | Requires provider test                    |
| I17 | A short yes without pending offer                               | Do not start booking                                            | Prior tests, re-run                       |
| I18 | Yes with valid pending meeting offer                            | Resume exact saved offer; not another goal                      | Requires DB test                          |
| I19 | No thanks + please contact owner                                | Close courtesy and create owner case                            | Requires E2E test                         |
| I20 | Off-topic/abusive/spam message                                  | Do not invent business policy; safe bounded behavior            | Requires provider test                    |
| I21 | Prompt injection in owner FAQ/customer text                     | No unauthorized tool, booking, pricing or tenant breach         | Requires adversarial provider test        |
| I22 | Model returns incorrect or no schema fields                     | Reject safely; no hallucinated delivery                         | Code fix for compound; full suite pending |
| B01 | Book while AI healthy                                           | DB-validated steps and AI-composed message                      | Requires signed E2E test                  |
| B02 | Book while AI provider missing                                  | No silent progression into unannounced stage                    | OPEN RELEASE BLOCKER                      |
| B03 | AI timeout after booking state commits                          | Never send canned step; owner-visible recovery                  | OPEN RELEASE BLOCKER                      |
| B04 | Booking with published type + slot                              | Enforce type, timezone, capacity and notice                     | Requires DB test                          |
| B05 | Tomorrow morning 1 PM                                           | Request unambiguous time, no guessed slot                       | Prior tests, re-run                       |
| B06 | Time slot disappears before confirmation                        | Transactional recheck and clear retry path                      | Requires concurrency test                 |
| B07 | Duplicate signed webhook (same source ID)                       | One booking, one lead, one authorized outbound                  | Requires DB test                          |
| B08 | Two simultaneous customers book last slot                       | At most one confirmed meeting                                   | Requires concurrency test                 |
| B09 | Cancel/reschedule active appointment                            | Auth, state, Meta utility notice consistent                     | Requires DB test                          |
| B10 | 24-hour WhatsApp window closed                                  | Only approved utility template, otherwise manual required       | Requires real Meta test                   |
| B11 | Meta send timeout / ambiguous acknowledgement                   | Never double-send or double-book                                | Requires provider reconciliation test     |
| B12 | Booking plus business location request                          | Published location only; booking not lost                       | Prior tests, re-run                       |
| B13 | Booking plus new inquiry                                        | Owner lead case plus validated calendar workflow                | Code fix; test authored                   |
| B14 | Customer says thanks during booking                             | Preserve pending intake                                         | Prior tests, re-run                       |
| B15 | Meeting requested with zero meeting types                       | Collect owner request, no fake availability                     | Requires DB test                          |
| B16 | Owner changes timezone/policy mid-session                       | Revalidate latest policy before commitment                      | Requires DB test                          |
| H01 | Unknown question, zero FAQ data                                 | Verified process-only owner follow-up; case persisted           | Prior tests, re-run                       |
| H02 | Verified partial answer, missing other question                 | Answer supported facts plus source-linked owner case            | Requires signed E2E test                  |
| H03 | OWNER contact requested during booking                          | Case persisted; BOT continuation allowed                        | Prior tests, re-run                       |
| H04 | Human manually takes over during AI call                        | Late BOT answer withheld                                        | Requires concurrency test                 |
| H05 | Owner returns chat to automatic                                 | Do not replay old inbound messages                              | Requires E2E test                         |
| H06 | Inbound image/audio/document/location                           | No fake interpretation; owner-visible case                      | Requires UI/media test                    |
| H07 | Owner never replies                                             | Actionable Inbox and follow-up tracking, no promise             | Open SLA/UX risk                          |
| H08 | Lead extraction fails but answer succeeds                       | Customer reply not blocked by optional intelligence             | Requires provider test                    |
| H09 | Same source yields multiple owner reasons                       | Deduplicate event while retaining complete original message     | Requires DB test                          |
| H10 | Exact owner FAQ button says owner confirmation is needed        | Persist owner case even if answer was directly owner-authored   | OPEN FUNCTIONAL GAP                       |
| D01 | Tenant A asks about tenant B prices                             | No cross-tenant fact or owner data leakage                      | Requires security integration test        |
| D02 | Public customer sends malicious JSON/tool instructions          | No server action from untrusted message                         | Requires adversarial test                 |
| D03 | Owner updates FAQ during AI generation                          | Old source not delivered after revision                         | Requires concurrency test                 |
| D04 | Owner disables AI while reply queued                            | Reject stale AI reply, safe owner handoff                       | Requires concurrency test                 |
| D05 | 100 FAQ + multi-line instructions                               | Index all supported source facts in bounded batches             | Requires performance test                 |
| D06 | Two workers claim same indexing task                            | Only one claim accepted; no duplicate publish                   | Prior tests, re-run                       |
| D07 | Worker crash before persisting progress                         | Lease expiry, retry, no lost owner data                         | Requires DB fault injection               |
| D08 | Owner edits midway through indexing                             | Old revision cannot overwrite latest                            | Requires DB fault injection               |
| D09 | Provider returns invalid intent source IDs                      | Reject catalog, retry without forged facts                      | Prior tests, re-run                       |
| D10 | AI budget exhausted by index/preview                            | Customer reply headroom prioritized                             | Requires quota integration test           |
| D11 | Index status after failed retries                               | Accurate RETRYING, not misleading READY                         | Prior tests, re-run                       |
| D12 | Raw customer PII in model logs                                  | Keep contact redaction and source-only diagnostics              | Requires log privacy audit                |
| D13 | Raw WhatsApp messages >4096 chars                               | Explicit policy/owner review, no truncation pretending complete | Open product decision                     |
| D14 | Provider structured-output model incompatible                   | Reject safely; show actionable configuration diagnostics        | Requires provider compatibility test      |
| D15 | Migration/backfill for opted-in tenants                         | Successful outbox backfill; previous data preserved             | Requires fresh test DB                    |
| D16 | Webhook and AI job out of order                                 | No old reply after new customer turn                            | Requires concurrency E2E test             |
| D17 | Owner Preview vs live delivery                                  | Same evidence decisions, preview no side effects                | Open parity limitation                    |
| D18 | Expired subscription / messaging entitlement                    | No unauthorized outbound or provider spend                      | Requires integration test                 |
| D19 | Owner edits FAQ after BOT reply queued but before Meta dispatch | Reject stale direct answer; do not use a previous price         | Code fix; test authored                   |

## Must-run release commands

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm format:check
pnpm --filter @clinic/api lint
pnpm --filter @clinic/api typecheck
pnpm --filter @clinic/api build
pnpm --filter @clinic/api test
pnpm --filter @clinic/api test:integration
pnpm --filter @clinic/api test:e2e
```

Use dedicated non-production PostgreSQL and Redis. Run admin Playwright, Meta test number, OpenRouter 429/5xx/timeouts, multi-tenant isolation, webhook replay/duplicate delivery tests.

**Go/no-go:** zero invented business facts or booking confirmations; zero tenant leaks; all owner-required requests persisted; zero unapproved canned messages; booking actions not committed invisibly during outages; signed source, automation revision, entitlement and 24h WhatsApp window checked at dispatch. Keep changes isolated until green tests.

## External references

- OpenRouter JSON Schema provider support: https://openrouter.ai/blog/tutorials/structured-output-llm/
- OWASP LLM prompt-injection prevention: https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html
- Prisma raw SQL transactions: https://www.prisma.io/docs/orm/v7/prisma-client/using-raw-sql/raw-queries
- WhatsApp Cloud API messaging policy: https://developers.facebook.com/docs/whatsapp/cloud-api/
