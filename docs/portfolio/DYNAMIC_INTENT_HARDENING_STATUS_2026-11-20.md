# Dynamic WhatsApp AI — Hardened Implementation Status
Date: 2026-11-20
Pull request: https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/12
Branch: `codex/dynamic-multi-intent-engine-20261120`
Decision: **DRAFT / BLOCK RELEASE UNTIL VALIDATED**

## Implemented in the branch (code changes, NOT verified production results)

- Owner business profile, FAQ, AI instructions and booking policy changes
  transactionally enqueue indexing work without waiting on OpenRouter.
- PostgreSQL tracks index requests, per-tenant claims, resumable partial
  compilation state, failures and next retry. Only queue workers run indexing.
  Worker claims are atomic; duplicate workers cannot process the same claim.
- Catalog compilation processes four authoritative source facts per model call,
  validates all source IDs, and persists complete catalog revisions only
  after verifying the owner-data fingerprint and claim freshness.
- Every model call receives its own cost reservation, including its actual
  completion-token ceiling. Low-priority indexing yields capacity to incoming
  customer replies and plan thresholds.
- Contextual customer action planner is on for AI-enabled tenants by default,
  with an explicit `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED=false` kill switch.
  Generic BOOK/OWNER/INQUIRY actions remain server allowlisted; a model never
  executes an arbitrary action or confirms a booking on its own.
- Long messages (up to 4,096 chars) are routed to AI; retrieval analyzes
  generic sentence/clause boundaries and uses owner-published intent aliases.
- Multiple fact citations, unresolved request excerpts, per-subrequest
  coverage and explicit human-follow-up requirements are present in
  structured responses and secondary verification.
- Owner-confirmation requests are saved to tenant-scoped Inbox events even
  if the business policy was correctly explained.
- Client-stated facts (e.g. budget) have exact quote provenance and remain
  separate from owner-approved prices/booking claims.
- Open owner requests persist in bounded, source-linked conversation memory
  for follow-up context (not business knowledge); older entries expire.
- Non-text image/audio/document/location/unsupported messages are not
  fabricated into text understanding. They create owner Inbox handoffs.
- Owner dashboard exposes AI learning status and refreshes it without
  overwriting unsaved FAQ edits.

## Tests written in the branch (NOT executed/verified)

- Per-tenant intent catalog hash/provenance and invalid JSON rejection.
- Compiled batch forgery, duplicates, invented action rejection.
- Index worker atomic claim, stale completion, backoff/retry/progress.
- Cost reservations at 2,400 tokens, small-plan budget rejection.
- Long message routing and default-on opt-in contextual planner.
- Dynamic retrieval over multiple clauses, instructions split, and
  customer-attributed budget evidence validation.
- Owner-policy required follow-up and verified partial answers.
- Non-text WhatsApp media handoffs.
- Existing booking/profile service fixtures updated for new outbox fields.

## Remaining important gates

1. **CI / build**: GitHub Actions `validate` and `admin-browser` have
   repeatedly failed without executing steps. No successful typecheck,
   format/lint, Prisma migration, unit tests or E2E tests can be asserted.
2. **Hardcoded text**: Legacy WhatsApp booking, menu, inquiry and fallback
   layers still contain deterministic, customer-facing operational wording.
   The product does NOT yet satisfy a literal rule of "only the greeting is
   hardcoded." Never delete booking truth/state safety just to remove text:
   separate validated workflow state from its message composer, and require
   owner-published fallback when AI is unavailable.
3. **Preview spend**: Owner preview currently invokes model calls without the
   complete live WhatsApp per-call reservation path. Add protected preview
   quotas before unrestricted external rollout.
4. **Preview parity**: Draft preview and live routing share knowledge/fact
   generation but do not yet share identical full conversation state,
   compiler revision and side-effect-free action planning.
5. **Coverage**: Per-request coverage is a model-reported structured field
   plus local provenance checks and an AI verifier. A passing unit test does
   not prove exhaustive recall across every language or 10+ topics.
6. **Pilot**: Perform signed Meta webhook, owner Handoff/Inbox, calendar,
   OpenRouter throttling/timeout, multi-tenant and rollback pilots. The
   production data migration must be tested against an isolated database.

## Non-negotiable invariants

- **No hardcoded business intent categories**: business-specific semantic
  labels come from published owner data; server-owned action types are a
  safe, finite allowlist, not customer-facing response templates.
- **No unsourced business claims**: every price/policy/service must cite
  current owner-approved knowledge. Customer messages and private TODO notes
  must not modify it.
- **No fabricated booking**: only validated transactions establish a booking.
- **No orphaned owner requests**: a reply that says the owner must confirm
  must also persist an idempotent Inbox case.
- **No network calls inside owner Save transactions**: indexing is durable
  background work with retry, bounded spend, revisions and tenant locks.
- **No automatic merge without verification**: keep PR #12 draft until the
  executed gates produce evidence.

## References used in design validation

- OpenRouter structured output: https://openrouter.ai/blog/tutorials/structured-output-llm/
- OWASP Prompt Injection Prevention:
  https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html
- BullMQ idempotency: https://docs.bullmq.io/patterns/idempotent-jobs
- Prisma ORM `@updatedAt`: https://www.prisma.io/docs/orm/v7/reference/prisma-schema-reference
- Meta WhatsApp Business: https://developers.facebook.com/documentation/business-messaging/whatsapp/overview
