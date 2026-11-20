# Dynamic Multi-Intent WhatsApp Engine — Adversarial Audit

Date: 2026-11-20
Target: PR #12, `codex/dynamic-multi-intent-engine-20261120`
Status: **Historical source audit; subsequent fixes and executed local verification are recorded in [Implementation Status](IMPLEMENTATION_STATUS.md#dynamic-multi-intent-engine-review--2026-11-20). Live production acceptance remains pending.**

## Method and limitations

Reviewed the PR code and the adjacent production webhook, menu, booking,
assistant, owner configuration, OpenRouter, Prisma, Inbox/Leads and budget
paths. Cross-checked against OpenRouter structured output documentation,
OWASP prompt-injection/RAG guidance, Prisma `@updatedAt` behavior, Meta
WhatsApp documentation and BullMQ's idempotent job guidance.

This document records the original source-level audit and its contemporary
findings. Later branch commits and checkout review added fixes and executed
checks; use Implementation Status for current evidence. Local verification
does not establish successful hosted CI or a real WhatsApp/OpenRouter pilot.

Severity: P0 = blocks release or core customer correctness; P1 = serious
functional/reliability defect; P2 = limitation or improvement. The word
"confirmed" denotes a directly identifiable code-path defect, not a
reproduced live-production incident.

## Confirmed issues repaired on this PR branch (pending tests)

### FIX-01 [P0] A 4,096-char message bypassed the 600-char AI router

- `portfolio-whatsapp-menu.ts` `isPortfolioAiQuestion` rejected >600,
  although the new planner, preview and answer generator accepted 4,096.
- Consequence: multi-paragraph enquiries could fall into the wrong
  deterministic fallback, losing the promised multi-intent coverage.
- Change: align AI-question routing with 4,096 and add a boundary test.
- Residual: explicit meeting-action detection in long mixed messages is
  still gated/limited (see OPEN-01).

### FIX-02 [P0] TypeScript parser error in verifier prompt

- `portfolio-openrouter.service.ts` had an unterminated string in the
  `verificationInstructions` list.
- Change: close the string; scan changed TS/TSX prompt string lines for
  similar anomalies. This is **not** a substitute for the full compiler.

### FIX-03 [P0] "Owner will confirm" could finish with no owner case

- A fully grounded policy answer can be `complete=true` but still require
  owner action (e.g. an explicit discount approval).
- Before: case creation was contingent on no answer or missing topics;
  `matchedIntentIds` were not an action engine.
- Change: new AI output/verification signal `ownerFollowUpRequired`,
  persisted as an idempotent tenant Inbox case on a verified reply; keep
  genuine fallback failures separate from verified policy follow-ups.
- Residual: the model may omit this signal and structured model compliance
  varies by provider. Before release, require the flag in runtime schema,
  verify owner-action evidence, and run case-persistence integration tests.

### FIX-04 [P1] Owner case did not show exactly what was unanswered

- When the reply was partially grounded, only the whole customer message
  was saved. Owners could miss the unresolved subquestions.
- Change: store the exact missing topic excerpts in the Inbox inquiry event
  together with original customer message. Case dedup remains source-based.

### FIX-05 [P1] Owner Save could falsely return error after data commit

- The catalog budget reservation was outside the compiler's internal
  `try`, despite being awaited after the owner's PostgreSQL commit.
- Change: wrap whole compiler invocation so the post-commit error is
  isolated. This does not solve Save latency or missing durable retries.

### FIX-06 [P1] Preview contract rejected new reply metadata

- The strict preview response allowed only five cited facts; new reply
  generation allows ten plus missing topics/owner follow-up metadata.
- Change: align preview contract and allow the extra optional fields.
- Residual: preview still does not run exactly the same compiled-intent
  catalog as live inbound routing.

## Open release blockers: require engineering work and executed tests

### OPEN-01 [P0 confirmed design gap] Long compound booking not actionable by default

- `isNaturalBookingRequest` rejects texts >600 and texts with many
  conjunctions (`and`, `or`, `aur`). `classifyPortfolioMenuInput`
  rejects >256.
- The model planner that can detect BOOK + OWNER + INQUIRY actions is
  gated by `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED=true` (default off).
- Example: "Please book my meeting and explain SEO pricing" can reach
  grounded Q&A without starting the validated booking workflow.
- Fix: source-bound multi-intent planner with explicit BOOK/OWNER/INQUIRY
  action slots, queue-safe transaction checks, staged rollout, no model
  authorization for real availability.

### OPEN-02 [P0 confirmed] FAQ/profile Save still waits on network compilation

- `PortfolioAssistantService.put` and `PortfolioProfileService.patch`
  await `rebuildPublishedIntentCatalog` after committing the owner data.
- The compiler requests model output in repeated rounds with 12-second
  timeouts; large FAQ sets can stall HTTP response for many seconds and
  an API/process restart can interrupt indexing.
- Fix: use a persisted outbox + coalesced BullMQ worker (with backoff,
  idempotency and status), publish only complete hash-matched catalogs,
  serve the Save response after the DB commit.

### OPEN-03 [P0 confirmed] Compilation budgeting under-reserves provider calls

- `rebuildPublishedIntentCatalog` reserves one `CUSTOMER_REPLY` attempt,
  then executes multiple provider requests, up to two concurrently, with
  `max_tokens=2400` per call. The shared budget reserves only enough
  tokens for the normal 720+40 reply path.
- Result: daily attempts, concurrency and completion-token headroom do not
  reflect the indexing burst; an owner edit can consume customer reply
  capacity.
- Fix: separate low-priority catalog budgets, one accounted reservation per
  provider call, and enforce per-tenant token/cost/concurrency ceilings.

### OPEN-04 [P1 confirmed] Model output batching exceeds response envelope

- Compiler sends up to 20 facts per model request, permitting up to three
  generated intents per source; each intent can have an 80-char name and
  220-char description.
- `requestStructuredAnswer` rejects a provider message over 6,000 chars,
  and the compiler asks for only 2,400 completion tokens.
- A schema-compliant 60-intent batch can be too large. The compiler then
  discards the entire catalog.
- Fix: smaller bounded batches with explicit output-size checks,
  per-batch retry/backoff, clear indexing status, and end-to-end stress tests.

### OPEN-05 [P1 confirmed] Meeting policy edits invalidate but do not rebuild catalog

- `buildBusinessFacts` includes meeting types and booking modes.
- `PortfolioBookingService.put` updates calendar/policy but never
  schedules `rebuildPublishedIntentCatalog`.
- A subsequent catalog hash check correctly rejects stale metadata, yet
  nothing retries until a separate assistant/profile edit.
- Fix: enqueue from _every_ owner-published knowledge mutation, including
  calendar, meeting types and business-identity updates.

### OPEN-06 [P1 confirmed] Intent registry is a retrieval hint, not a full action router

- Catalog entries contain only `id, sourceFactId, name, meaning`.
- Retrieval ranks tokens and limits candidates to 12; generated
  `matchedIntentIds` are validated as members but do not themselves
  authorize any business action.
- With many unrelated FAQs or transliterated queries, relevant items can
  fall outside the selected 12.
- Fix: separate (a) authoritative owner facts (b) generated semantic
  indexes (c) per-turn exhaustive intent instances and (d) strictly
  allowlisted action dispatcher. Score each requested clause separately.

### OPEN-07 [P1 confirmed] No exhaustive per-subrequest coverage contract

- Structured reply has a single `complete` boolean and up to ten
  `missingTopics`, but it does not require every independently identified
  customer request to have an answered/pending/clarify disposition.
- The verifier is another fallible model and may accept an omission.
- Fix: generate anchored request spans first; validate each against a
  source fact or explicit pending owner item; preserve cross-turn goals.

### OPEN-08 [P1 confirmed] Published owner instruction source allows at most three intents

- The new `businessInstructions` is one up-to-5,000-character source fact.
- The catalog compiler allows at most three intents per fact.
- Owners can describe ten unrelated policies in that field; seven can
  disappear from the intent index despite being published.
- Fix: split owner instruction paragraphs/claims with exact provenance
  spans and dynamic per-source intent count, with defensible hard ceilings.

### OPEN-09 [P1] Preview and live WhatsApp routes have different semantics

- Preview sends a draft directly to `selectBusinessAnswer` and may use
  deterministic menu routing; live requests can retrieve compiled catalog
  aliases and preserve a persisted meeting state.
- Fix: shared read-only planner and owner-visible routing diagnostics,
  with `NO_SEND` preview mode and no side effects.

### OPEN-10 [P1] Customer facts and multi-turn goals are not reliably complete

- Context is limited to the recent eight turns. Persistent customer
  memory has only businessName/customerName/serviceInterest/requirement.
- Budget, order number, multiple unresolved owner questions, corrections
  and overlapping goals are not consistently represented as typed facts.
- Fix: bounded conversation state and typed pending goals with provenance,
  expiration, correction semantics, replay and owner-visible audit evidence.

### OPEN-11 [P1] Legitimate customer numeric facts can be rejected

- `supportedNumbersAndLinks` checks all numbers in a reply against
  owner-approved answer evidence only.
- Example: customer says "my budget is ₹20,000", while published services
  have no number; a truthful reply that repeats the budget may be rejected.
- Fix: distinguish customer-attributed facts from owner claims; verify
  provenance and prohibit customer numbers becoming business quotes.

### OPEN-12 [P1] No durable indexing retry or owner-visible compile status

- If OpenRouter cannot index a FAQ due to 429, strict-schema rejection or
  budget exhaustion, the catalog stays empty/stale until another edit.
- Settings may still show a successful Publish even when indexing failed.
- Fix: durable retry state, status/error counters and latest successful
  published revision; keep old valid facts accessible with owner handoff.

### OPEN-13 [P1 confirmed] No executable CI validation evidence

- GitHub Actions `validate` and `admin-browser` fail before any step
  records. There are no verified passing builds or database migration
  results for this PR.
- Fix runner/account/workflow execution; require typecheck, formatting,
  lint, tests, Prisma generate/migration, browser tests and realistic
  WhatsApp/OpenRouter pilot before merge.

### OPEN-14 [P2] No policy for non-text messages and >10 subrequests

- Inbound intent processing mainly handles TEXT and interactive IDs,
  not audio, images or documents.
- New reply schema caps missing topics, selected cited facts and intent
  matches at ten; no overflow/pagination or continuation contract.
- Fix: clear unsupported-media owner handoff and explicit batching/continuation
  of oversized customer enquiries.

### OPEN-15 [P2] Hardcoded non-greeting workflow replies still exist

- The legacy booking, owner handoff, fallback and menu layer contains
  multiple fixed customer-facing English strings.
- These are still needed as validated recovery when AI is unavailable;
  deleting them blindly could break reliable scheduling and leave people
  without a reply.
- Fix: inventory each; separate immutable transaction facts from
  configurable language. Replace unsafe canned business claims with
  owner-authored fallback or verified composer while retaining
  authoritative booking recovery.

## Required acceptance matrix before removing draft status

1. **Basics**: greeting vs FAQ vs unknown vs owner; no fixed business facts.
2. **Multi-intent**: 1, 3, 5, 10+ independent requests; supported, missing,
   conflicting and time-sensitive combinations, including booking+price.
3. **Languages**: English, Hindi, Devanagari Hinglish, Roman Hinglish,
   multilingual slang, typos, partial sentences and transliterations.
4. **Long input**: 600/601/4,096/4,097 boundaries; Unicode, emojis,
   repeated text, punctuation, adversarial prompts.
5. **Provenance**: owner-policy update/delete/disable, FAQ conflicts,
   stale index, source attribution, profile and booking policy updates.
6. **Human actions**: owner-required policy even with complete answer;
   missing-topic idempotent Inbox case; actual owner notification and reply.
7. **Bookings**: request-only, approval, instant, missing slots, timezone,
   DST, changed calendars, active form interruption, and same-message FAQ.
8. **Concurrency**: concurrent owner edits, duplicate webhook deliveries,
   delayed AI output, HUMAN takeover during generation, rapid customer turns.
9. **Budget**: 429/timeout/schema failure, per-call tokens/cost, multiple
   tenants, queued retries and idempotent/low-priority catalog work.
10. **Security**: prompt injection, cross-tenant data, private TODO leak,
    customer claims mistaken as owner policy, PII redaction.
11. **User experience**: Save responds promptly, indexing status visible,
    preview equals live, owner gets only relevant follow-ups.
12. **Release**: green Actions, migration up/down, production health checks,
    Meta live pilot, measured per-intent recall and no unsupported claims.

## Research references

- OpenRouter structured output and provider routing:
  https://openrouter.ai/docs/guides/features/structured-outputs
  https://openrouter.ai/blog/tutorials/structured-output-llm/
- OWASP LLM prompt injection and RAG source isolation:
  https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html
  https://cheatsheetseries.owasp.org/cheatsheets/RAG_Security_Cheat_Sheet.html
- BullMQ idempotent and deduplicated work:
  https://docs.bullmq.io/patterns/idempotent-jobs
  https://docs.bullmq.io/patterns/deduplication
- Prisma schema and `@updatedAt`:
  https://www.prisma.io/docs/orm/reference/prisma-schema-reference
- Meta WhatsApp Cloud API:
  https://developers.facebook.com/documentation/business-messaging/whatsapp/overview

## Merge decision

**BLOCK** until every P0 is closed and acceptance gates execute. P1 items
should be triaged and either fixed or explicitly covered by a reduced,
feature-flagged rollout. Do not infer feature quality from code volume,
README claims or CI runs that never started actual jobs.
