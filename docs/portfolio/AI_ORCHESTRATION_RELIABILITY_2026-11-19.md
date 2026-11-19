# WhatsApp Portfolio — AI orchestration reliability implementation

Date: 2026-11-19
Branch: `codex/ai-orchestration-reliability-20261119`
Base: `main@2d92dcd2f34583335f0d8b7a36f285d83c355fa4`
Status: **Implementation on feature branch; not deployed; production acceptance pending**.

## 1. Problem, confirmed by source and incident history

- Previously, a valid calendar command could hit `!aiForQuestion`, become `AI_FALLBACK`, set `mode=HUMAN`, and stage no customer reply if an owner had not written a custom fallback. Tests explicitly expected this for `book a meeting`.
- A separate 2026-11-18 repair already recovers verified booking steps when AI generation/verification fails **after** the worker starts. It did **not** cover AI disabled, missing provider credentials, or missing assistant settings at the earlier workflow gate.
- Once a previous failure put a conversation into HUMAN mode, subsequent incoming messages bypass bot automation until the business owner explicitly resumes it.
- Business Q&A previously used primarily the latest message; `Iski pricing?` could lack customer context.

## 2. Implemented changes

### Reliable operational workflows without an AI provider

`PortfolioAutomationService` now recognizes a limited class of **transactionally validated operational tasks** that may progress when AI is unavailable:

- begin a booking, inspect existing bookings, begin an inquiry;
- continue a saved, non-menu workflow (type/date/slot/contact details etc.);
- keep server-side calendar validation, idempotency, and owner-approval decisions unchanged.

An AI-disabled/misconfigured workflow produces an ordinary persisted server-derived step, marked with the latest verified Meta source ID, automation revision, and workflow intent. It enters the existing outbound worker; no unrestricted direct-BOT text bypass was added. The same worker verifies tenant identity, current BOT mode, latest inbound, revision, owner configuration, provider connectivity, and WhatsApp messaging-window requirements before dispatch.

`PortfolioOpenRouterService.prepare` still requests model generation and independent verification **when configured and enabled**. When generation is disabled, rejected, timed out, unusable, rate-limited or over budget, it may deliver **only the originally staged server-validated workflow step**. This branch extends the existing recovery exception to absent AI configuration and missing assistant rows, including post-stage configuration changes. The reply is not synthesized from customer claims. A recovered step creates the existing `PORTFOLIO_WORKFLOW_REPLY_RECOVERED` audit record and leaves the conversation in BOT mode.

**Intentional restrictions:** A normal business FAQ/question with no matching published answer is _not_ granted the workflow fallback. AI unavailable for such questions still requests human review; business facts, prices, offers, promises, availability, or booking confirmations are never invented. Owner-authored fallback text remains the supported no-AI reply for unsupported Q&A.

### Bounded, privacy-aware conversational memory

For short follow-up questions that appear to reference earlier messages, the grounded Q&A service may read up to **three recent inbound text messages**, from the **same tenant and conversation** and only within **24 hours**. Emails and phone numbers are redacted and each previous message is capped at 240 characters.

- Prior customer messages are passed under `priorCustomerMessages` to generation **and verification**, labeled as untrusted _context only_.
- Published FAQs and business facts remain the **sole evidence** for all business claims.
- Context contributes to fact retrieval and is included in the verified answer cache key; a reply for one context cannot be reused for a different context.
- Ordinary independent questions skip this history read to limit cost and unnecessary disclosure.
- No new vector database, external memory service, schema migration, or additional mandatory model call.

### Diagnostics

The existing `CONVERSATION_HANDOFF_REQUESTED` audit entry for an `AI_FALLBACK` now includes non-secret booleans: AI enabled, OpenRouter configured, assistant configuration valid, and signed source available. This distinguishes configuration problems from missing business knowledge without logging customer text or secrets.

## 3. Behavioral contract

| Scenario                                                      | Required outcome                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `I need appointment`; AI enabled and working                  | validated booking choices, AI wording and independent verification     |
| Same request; AI verification rejects invented price          | persisted validated booking choices; BOT remains on                    |
| Same request; AI disabled or model/key missing                | persisted validated booking choices; BOT remains on; **zero AI calls** |
| Choose meeting type during AI outage                          | advance to validated DATE step; retain BOT                             |
| Saved inquiry step during AI outage                           | continue guided form; do not invent details                            |
| Follow-up `Iski pricing?` after describing a website          | use redacted recent context to find the relevant owner-published fact  |
| Unpublished price/discount query with AI disabled             | do not fabricate; owner fallback or visible handoff                    |
| Explicit request for human or staff takeover                  | preserve HUMAN mode; never auto-resume                                 |
| Previously HUMAN conversation                                 | owner must select Switch to automatic mode; do not replay old inbound  |
| Meta outage, missing approved template, closed 24-hour window | preserve existing policy; failed delivery requires owner attention     |

## 4. Tests written/extended

- API unit: booking, inquiry and booking-history flows with AI missing; meeting type continuation; missing key; unpublished business claim not improvised; BOT state preserved.
- AI unit: Hindi/Hinglish context-dependent follow-up selection, generation and verification receiving the same bounded context, phone/email redaction.
- PostgreSQL/Meta-adapter integration: existing signed webhook duplicate/booking tests now additionally cover **AI disabled** and **missing credentials**; expect a single outbound send, validated choices, zero OpenRouter calls, no premature appointment creation, BOT/TYPE retained.

**Local review verification, 2026-11-19:** Frozen dependency installation, Prisma generation, repository formatting, workspace lint/typecheck, all workspace unit tests (including 484 API and 234 admin tests), production builds, six API E2E tests and two Chromium owner/AI-settings journeys passed. Review corrected unsafe mock assertions and formatting. Additional PostgreSQL coverage verifies missing assistant settings and real persisted history filtering, three-message/240-character bounds, and contact redaction in generation and verification; all 36 focused outbound tests passed in a separate test database with a 60-second setup-hook limit. A concurrent retry had hit the default setup timeout and shared provider fixture collision; it is not counted as passing evidence. Full-suite PostgreSQL results are tracked in `IMPLEMENTATION_STATUS.md`. Deployment and the real Meta/OpenRouter pilot remain unverified.

## 5. Verification commands

```bash
corepack enable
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

Integration tests require the project's **dedicated test PostgreSQL and Redis configuration**; never point tests at production. Re-run browser journeys for the owner Inbox. The test suite must also be validated against the current main commit before merge.

## 6. Controlled production pilot (not yet performed)

1. Deploy API **and worker from the same immutable commit**; set `APP_RELEASE` to the actual deployed SHA. Verify release with server logs rather than only the dashboard label.
2. Check the worker is running with `QUEUE_WORKERS_ENABLED=true` and the API with `false`; verify Redis, DB, WhatsApp connection, business activation and entitlements.
3. With a test business and approved calendar, send `I need appointment` from a customer with BOT mode. Check one persisted inbound webhook, one staged outbound, one provider send and BOT/TYPE state.
4. Test AI-disabled, invalid credentials, provider timeout and verification rejection in an isolated pilot. Check no unsupported factual replies and no duplicate bookings.
5. Test `Iski pricing?` after a published service-interest message. Inspect the factual answer and verify contact details are redacted before the model request; never log raw customer messages in diagnostics.
6. Verify owner handoff for unsupported questions and manual takeover; older HUMAN conversations require manual resume. Test Meta SENT/DELIVERED/FAILED callbacks and the 24-hour messaging window.
7. Monitor `BUSINESS_AI_*`, `PORTFOLIO_WORKFLOW_REPLY_RECOVERED`, delivery failures, `AI_FALLBACK`, queue depth, AI latency and cost. Roll back if booking state or delivery invariants fail.

## 7. Not implemented by this branch

This is a **reliability and contextual-grounding implementation**, not a full autonomous multi-tool agent or a complete redesign of every dashboard surface. Future isolated phases should add:

- asynchronous, schema-validated AI intent planning **outside** database transactions, with an explicit allowlist of server tools and human confirmation for risky actions;
- robust multilingual/multi-intent repair and resumption for ambiguous booking language beyond today's deterministic intent matcher;
- per-conversation event timeline, retry/reconciliation dashboard and automated alerts for missing customer replies;
- replay-safe evaluations on hundreds of Hindi/Hinglish/English customer journeys and live Meta/OpenRouter pilot gates;
- consent-aware handling of image/audio messages, PII minimization, workflow interruption restoration and configurable knowledge-source connectors.

The AI must **never** directly mutate booking/payment data or invent prices. Even future autonomous planning must call tenant-scoped, validated business APIs with idempotency and authorization.

## 8. Architecture references

- Meta WhatsApp Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api/
- Rasa CALM and flows: https://rasa.com/docs/
- Dialogflow CX: https://cloud.google.com/dialogflow/cx/docs
- LangGraph durable execution and interrupts: https://docs.langchain.com/oss/javascript/langgraph/
- OpenRouter Chat Completions: https://openrouter.ai/docs/api-reference/chat-completion
