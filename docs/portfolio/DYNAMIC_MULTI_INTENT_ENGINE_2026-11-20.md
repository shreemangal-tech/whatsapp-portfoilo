# Dynamic AI intent catalog and multi-intent WhatsApp replies

Date: 2026-11-20
Branch: `codex/dynamic-multi-intent-engine-20261120`

## Objective

Business owners publish everyday-language FAQs, profile information and response
instructions; AI derives discovery intents instead of requiring developers to
hardcode a separate business-specific intent for every enquiry. Customer messages
may contain multiple requests, so one matched FAQ must not suppress other
supported answers or unresolved owner follow-ups.

## Authoritative sources and publication

1. The existing `PortfolioAssistant.itemsJson` is still owner-published FAQ
   content. Profile and configured meeting types are owner-published facts.
2. The new `businessInstructions` is an optional, owner-only settings field
   for publicly approved customer-facing guidance. Each saved value is stored
   in PostgreSQL. Owner-private daily TODOs and customer chat messages do NOT
   become business policies by default.
3. Publishing FAQ changes or editing the business profile initiates bounded
   compilation through OpenRouter JSON Schema into `intentCatalogJson`.
4. The catalog contains only `id`, `sourceFactId`, `name` and `meaning`.
   It cannot authorize a tool call, define a new backend operation, or replace
   an owner fact. Each compiled intent points back to a current owner-approved
   knowledge item.
5. A SHA-256 fingerprint of the currently published facts is checked on every
   catalog read. Any changed, disabled, conflicting or deleted source makes the
   old catalog ineligible. A provider failure never publishes partial or
   fabricated knowledge; existing grounded FAQ answering and owner handoff
   remain available.
6. A successful compiler write preserves the owner configuration `updatedAt`
   revision, avoiding false lead re-analysis or stale-config invalidations.

## Incoming messages

- Meta webhook signature verification, queueing, tenant identification,
  idempotency, conversation lock and automation revision checks stay intact.
- Each AI-enabled conversation may use owner-intent aliases to retrieve
  original, verified facts even for non-exact phrasing.
- The structured reply captures cited fact IDs, matched intent IDs, a
  completeness flag and exact unresolved excerpts (`missingTopics`).
- An AI verifier must confirm the business answer and all cited facts.
  Unknown claims, unsupported prices, date promises and bookings are rejected.
- A *verified partial* answer is delivered together with a natural explanation
  that the owner must confirm missing details; the worker stores the inbound
  request as a tenant-scoped Inbox/Leads case before authorizing delivery.
- A fully unknown question takes the existing owner-handoff path.
- When a customer requests a meeting plus knowledge, the canonical, database
  validated booking/form step stays the primary source. AI can add verified
  owner-published information. If it fails, the canonical step is recovered;
  no fabricated booking status is permitted.
- Input and stored deferred questions allow up to 4,096 characters. Output is
  intentionally bounded to one concise WhatsApp reply, not ten spam messages.

## Preserved versus modified

Preserved: NestJS API, PostgreSQL/Prisma, WhatsApp signed webhook, outbound
queue, owner activation, HUMAN/BOT modes, calendar booking transactions,
PostgreSQL lead deduplication, OpenRouter cost metering and audit logs.

Modified: owner AI settings, schema+migration, published knowledge builder,
dynamic retrieval, structured generation and verification, fallback-to-owner
recording, larger message support, and test coverage.

The older exact menu commands and server-validated booking rules remain for
compatibility and safety. Business-specific prompt aliases are derived by AI
rather than added as new hardcoded phrase lists.

## Safe rollout and known limits

- The existing optional `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED=true` still
  governs the separate pre-transaction customer-fact planner; it is NOT
  required for the compiled catalog + grounded outbound reply flow.
- Automatic intent compilation currently runs as part of owner publication,
  *outside* the DB transaction. Publishing a very large catalog may be slower.
  For high-volume SaaS deployments, move compilation to a durable,
  per-tenant coalescing queue with retries and an explicit compile-status UI.
- Catalog generation consumes the shared AI attempt and token budget.
  If an owner has AI disabled, no model compilation runs.
- Real Meta, OpenRouter and owner UI end-to-end verification must be completed
  before deploying and calling the feature production-ready. Never merge a
  failing or unexecuted CI branch on the strength of local claims alone.
- If a single message contains more independently answerable topics than the
  fact/reply limits, the assistant must acknowledge unresolved topics rather
  than fabricate information.

## Acceptance test scenarios

- One customer request, exact FAQ, misspelled and Hindi/Hinglish paraphrases.
- Owner publishes two policies and AI compiles distinct intent descriptions.
- Owner corrects/deletes a price or disables a FAQ; stale metadata is rejected.
- Owner saves private TODO; WhatsApp assistant never treats it as policy.
- Mixed message: website pricing, delivery time, discount, owner, and meeting.
- Partial answer with owner-visible unresolved follow-up, no duplicate case on retry.
- Booking + pricing without inventing a confirmed slot.
- Unknown discount, unsupported number/URL, malicious injected content.
- Last-turn corrections and human takeover; tenant isolation across two businesses.
- Long 600/4096-character messages; refusal, timeout and insufficient AI budget.
- Manual and automatic AI toggle; no extra model calls when disabled.
