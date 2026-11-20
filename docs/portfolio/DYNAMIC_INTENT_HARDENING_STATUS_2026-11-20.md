# WhatsApp Portfolio — Dynamic Intent Hardening and Release Gate

Date: **2026-11-20**
Branch: `codex/dynamic-multi-intent-engine-20261120`
PR: https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/12
**Release decision: DRAFT / BLOCKED. Changes are committed but full tests and real Meta/OpenRouter acceptance are not verified.**

## Product contract

Owner publishes business profile, FAQs, service rules, meeting policy and optional
natural-language instructions. AI compiles **descriptive semantic intents** from
this approved tenant data (not from private TODOs or customer chats). For every
customer message, the assistant understands all independent requests, retrieves
only owner-published evidence, composes a concise multilingual answer, and
persists an Inbox/Leads case for questions requiring the owner.

Dynamic intent labels do not grant arbitrary actions. Booking, cancellation,
rescheduling, tenant access, rate limits and messaging window are always
verified by the existing server/database. The only supported executable action
families are finite, server-owned workflow operations, never AI-authored code.

## Key hardening changes

| Component | Implemented change | Reason |
| --- | --- | --- |
| Owner publishing | FAQ, business profile and calendar changes enqueue indexing within their DB transaction | Save never waits for an LLM call |
| Index worker | PostgreSQL durable claim, source-fingerprint checks, small resumable batches, retries/lease expiry | Old intents cannot silently replace new owner facts |
| AI budget | Per-provider-call completion-token reservations; low priority for index and owner preview | Avoid indexing/preview stealing customer reply capacity |
| Intent matching | AI-generated catalog and source-linked semantic aliases; no developer-defined business-specific intent list | Onboard different kinds of businesses |
| Free-text FAQ | Both inbound and outbound exact FAQ shortcuts are now restricted: free-text questions always require grounded AI; explicit owner-published menu selections remain direct | Avoid silent bypass of owner-required lead persistence and multi-intent verification |
| Message retrieval | Independent generic sentence/clause retrieval, bounded fact evidence | Handle long mixed questions |
| Coverage | Schema evidence IDs, per-request source excerpts, grounded verification and server-side clause coverage guard | Reject replies that ignore customer subquestions |
| Unknown questions | Verified AI handoff with zero invented business facts and empty citations allowed | Owner can answer even when FAQ is empty |
| Human follow-up | Persist partial, unknown and owner-confirmation requests before WhatsApp dispatch | Do not promise owner action without a real Inbox case |
| Memory | Bounded, tenant-scoped, source-linked pending owner topics, separate from authoritative business knowledge | Handle follow-up context |
| AI/config revision | Compare owner-authored fields, ignoring only derived indexing progress | Avoid dropping valid replies while worker indexes |
| Non-text | Unsupported media becomes a safe owner case, not pretend image/audio understanding | Avoid fabricated claims |
| Direct messaging | Reject shipped fallback or unverified internal booking draft as a customer reply | Only greeting, owner-authored text or verified AI/approved template |
| Owner Preview | Requires tenant AI reservation and real usage metering; verified partial answers retain pending owner actions; internal workflow draft cannot masquerade as AI answer | Protect cost and preview/live parity |
| Dashboard | Validates catalog source hash for READY; shows UPDATING and RETRYING | Transparent indexing readiness |

## Explicitly retained

- Signed Meta webhook parser, idempotency keys and outbound worker.
- PostgreSQL owner isolation and authorization.
- Transactional booking/calendar state machine with real availability checks.
- Explicit human takeover and Inbox/Leads storage.
- Owner-published fallback and Meta-approved template delivery.
- Generic workflow action types. These finite types are **security controls**,
  not a hardcoded library of business-specific intentions.

## Important constraints: do not misrepresent as done

1. **CI validation unavailable.** GitHub `validate` and `admin-browser` runs
   fail before any steps execute. No passing lint/typecheck/build/unit,
   database integration, browser journey, migration or pilot evidence exists
   for the current PR tip. Do not merge on source inspection alone.
2. **Only greeting is exempt from dynamic customer-reply policy.** Legacy
   booking/menu/inquiry prompt text remains **internal workflow evidence**
   for AI composition. During an AI outage with no owner-authored fallback,
   the request is kept for owner review rather than automatically sending
   these internal drafts. This is a deliberate fail-closed UX trade-off,
   not a claim that an AI outage can produce a natural reply for free.
3. **Real customer coverage has not been benchmarked.** Clause guards plus
   a verifier can prevent many omissions, but cannot mathematically prove
   every intent is understood across all languages/slang/typos.
4. **Media meaning is not AI processed.** Audio transcription/image vision
   were not introduced; such messages are handed to owner, with no invented
   interpretation.
5. **Preview is a safe simulation, not a real booked appointment.** The
   booking calendar is authoritative and a live pilot is necessary.
6. **Existing saved message queues require staging/release audit.** Test a
   rollout with old queued BOT drafts, pending HUMAN takeover, owner edits
   during generation and Meta send failures before production.

## Acceptance tests to execute on a real checkout

- `pnpm install --frozen-lockfile`
- `pnpm db:generate`
- `pnpm format:check`
- `pnpm lint`, `pnpm typecheck`
- `pnpm --filter @clinic/api build`
- `pnpm --filter @clinic/api test`
- `pnpm test:integration` (dedicated **test** PostgreSQL and Redis only; update old recovery assumptions)
- `pnpm test:e2e` and admin Chromium journeys
- Apply Prisma migrations to a fresh test DB and validate rollback plan.
- Run the real Meta staging number with tenant-scoped owner-published FAQs.
  Compare `main` versus PR on the same English, Hindi, Hinglish, long,
  compound, contradictory, injected and unknown conversation cases.

**Required invariants:** 0 fabricated bookings/discounts/policies; 0
cross-tenant knowledge leaks; 0 owner-required requests without a durable
Inbox case; no duplicated webhook leads/meetings; no canned non-greeting
delivery; full verified-source/consent/revision checks before sending.

## Research and architecture references

- OpenRouter structured JSON Schema with strict provider selection:
  https://openrouter.ai/blog/tutorials/structured-output-llm/
- OWASP prompt injection + RAG source isolation:
  https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html
  https://cheatsheetseries.owasp.org/cheatsheets/RAG_Security_Cheat_Sheet.html
- Rasa CALM: model understands natural language, server-owned flow determines actions:
  https://rasa.com/faq/rasa-playground
- BullMQ idempotent work, backoff and durability:
  https://docs.bullmq.io/patterns/idempotent-jobs
  https://docs.bullmq.io/guide/retrying-failing-jobs
- Prisma updatedAt and revision correctness:
  https://www.prisma.io/docs/orm/v7/reference/prisma-schema-reference
