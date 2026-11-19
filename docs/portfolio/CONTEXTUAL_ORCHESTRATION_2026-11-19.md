# Contextual AI Orchestration — implementation and release contract

**Date:** 2026-11-19  
**Branch:** `codex/contextual-agent-orchestration-20261119`  
**Base:** `main@a0d6cf2ffa29e0af826a41d2d65dd0346767712b`  
**Status:** locally reviewed and verified; **not production deployed**, hosted CI and live Meta acceptance **not verified**.

## Local review and verification — 2026-11-19

This supersedes the original smoke-only execution checkpoint below. All 603 API unit tests, 284 API integration tests, 13 database integration tests, six API E2E tests and four Chromium owner/preview journeys passed. The final focused outbound run passed all 48 tests after the last memory/correction changes. API lint/typecheck/build, repository formatting and production Compose validation passed; see `IMPLEMENTATION_STATUS.md` for execution details and earlier failed runs.

Review bound plan snapshots to prior inbound source and automation revision, redacted remembered contact values and formatted/Unicode phone numbers, retained ISO dates, excluded unsent bot text from context, bounded names to workflow limits and preserved explicit customer corrections. Invalid time corrections cannot submit a meeting purpose. Optional planning is limited to current eligible records; persisted disconnected-provider callbacks retain the existing recovery path. The enabled-planner database fixture verifies that model I/O occurs outside the tenant lock, usage closes, and duplicate processing creates one provider send.

Production Compose forwards `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED` with default `false`. Keep it off for ordinary redeployment until a dedicated live pilot establishes quality, delivery and cost behavior. No migration, new runtime dependency or automatic spending-limit increase was introduced.

## 1. Why this architecture exists

The screenshot incident showed valid customer messages (e.g., `No thanks I just want contact with your owner`, `Yes, could you make my appointment?`, `Ecommerce type`, `Tomorrow 12pm`) routed into generic, repetitive website FAQs. Exact-phrase routing is an inadequate primary control plane for conversational workflows. AI must understand language, but tenant authorization and business side effects must never depend on unverified model output.

## 2. Current feature branch: message-to-action pipeline

1. **Meta webhook:** keep signature verification, phone-number/tenant mapping, provider-message deduplication and entitlement checks.
2. **Pre-transaction AI planner:** when enabled, `PortfolioTurnPlannerService` builds up to eight bounded prior customer and bot turns plus the current persisted conversation stage/memory, redacts email/phone, and requests schema-constrained intent/detail extraction from OpenRouter. AI runs **outside** long-lived PostgreSQL webhook locks, with a 7-second deadline and existing daily/per-contact/concurrent/plan budgeting.
3. **First contact:** new customers can be planned before Patient/Conversation rows exist; the budget attempt uses a stable, contact-scoped UUID-shaped identifier. No new entitlement, external memory DB or booking tool is opened.
4. **Verified commit:** under existing conversation lock, check source WhatsApp message ID, business/clinic ID, prior conversation ID and `lastInboundAt` (or confirm there has been no earlier inbound for first-contact plans). A stale proposal is rejected with an auditable failure code and retried, **not** executed.
5. **Validated actions:** AI's `BOOK`, `OWNER`, `INQUIRY` are only _advisory intents_. Existing server-side booking/inquiry services handle all PostgreSQL actions, authorized transitions, availability checks, owner approval and idempotency. Existing human staff takeovers are respected; a saved owner follow-up alone does not turn off BOT.
6. **Customer memory:** source-verified, customer-asserted name, business, service interest and requirement are merged into `botContextJson.customerMemory`. Facts are retained on menu changes and ordinary greetings. The model must return an exact quote from the current message containing the proposed value; any ungrounded extraction is discarded. These are **customer statements**, never business approval/evidence.
7. **Meeting progression:** use saved customer name and business name rather than re-asking. A request-only meeting may preserve valid preferred date/time supplied early, and a time correction updates the preference instead of submitting it as a meeting purpose. No request-only availability is represented as confirmed.
8. **Grounded customer Q&A:** build verified replies from enabled tenant-published FAQs/profile/policy, with up to eight recent inbound/outbound messages for _context_. The bot's last question can contextualize `Ecommerce type`. Bot/customer messages are NOT sources for claims about business prices, offers or capabilities. Reply generation and checking use the same bounded context and cache key.
9. **Unknown answers:** when verified facts/model are unavailable, persist an idempotent, tenant-scoped owner case under the same final send-authorizing DB transaction, then send the default or owner-configured fallback. The conversation stays BOT rather than becoming silently HUMAN. Genuine staff takeover remains an explicit separate action.
10. **Delivery:** retain the existing approved outbox, WhatsApp 24-hour messaging policy, provider status callbacks, retries and failure diagnostics. A queued/sent request is not proof of customer delivery.

### Safe rollout

`PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED` defaults to **false**. To pilot, set it to `true` only on the properly configured worker release, **after** running tests below. The AI planning call is an additional, metered OpenRouter request; the original default attempt/burst/concurrency limits are deliberately **unchanged**. Tune plans/limits using real usage data, not guesses. To roll back the planner, set the flag back to `false`; the legacy validated workflow remains available. Both the API and worker must run code from the same reviewed commit.

## 3. New and modified code

- `apps/api/src/portfolio/portfolio-turn-planner.service.ts` — strict AI planning, quote-verified fact extraction, source/tenant snapshots, memory merge, privacy/redaction, opt-in and metering.
- `apps/api/src/whatsapp/processing/webhook-event-processor.service.ts` — pre-transaction planning and stale-plan checks under existing tenant/conversation locks.
- `apps/api/src/automation/conversation-automation.service.ts`, `portfolio-automation.service.ts` — apply typed, source-bound intent, merge customer memory, keep owner-case and meeting workflows active.
- `apps/api/src/portfolio/portfolio-openrouter.service.ts` — recent bidirectional chat context for grounded Q&A, save owner follow-up before fallback, preserve customer BOT mode.
- `apps/api/src/portfolio/portfolio-whatsapp-menu.ts` — high-confidence `Hu`/`Hiii`/Namaste greeting variants, without widening arbitrary intent rules.
- `apps/api/src/whatsapp/whatsapp.module.ts` — planner DI.
- `apps/api/src/portfolio/portfolio-ai-budget.ts` — planner shares existing budget, no automatic paid limit increase.

No new Prisma schema migration, vector DB, external agent framework, privilege to execute arbitrary SQL, or new unrestricted customer actions.

## 4. Original regression-test authoring checkpoint (before local review)

- `portfolio-turn-planner.service.spec.ts`: provenance-only extraction, corrections and source uniqueness, tenant isolation, stale/new first-contact snapshots, no hallucinated customer facts.
- `portfolio-turn-planner.behavior.spec.ts`: activation flag, AI disabled/HUMAN bypass, model schema validation, metering finalization, first-message planning, PII redaction with ISO-date retention.
- `portfolio-openrouter.service.spec.ts`: customer and bot context, tenant-published evidence only, PII-safe source formatting.
- `portfolio-automation.service.spec.ts`: natural owner request creates case without HUMAN takeover, inherited company/name+meeting time, wrong source not applied, time before company, corrections.
- `outbound-message.integration-spec.ts`: changed old expectations from `AI_FALLBACK → HUMAN` to `saved owner case + BOT`, handoff source freshness and genuine staff takeover paths.

The following **isolated checks did execute** on fetched source functions in this session: ISO date and 12 PM unchanged by PII redaction while phone/email masked; stale prior inbound and cross-tenant snapshots rejected. **These are not full automated test or production results.**

## 5. Mandatory test commands and acceptance checks

Run against **dedicated test** PostgreSQL and Redis, not production:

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

GitHub Actions has previously failed before any job steps ran, so inspect runner configuration separately. Do not treat a successful commit as passing CI.

### Golden WhatsApp test-number journeys

| Test                                                | Must happen                                                      | Must never happen                                |
| --------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| `Hu`, `Hi`, `Namaste`                               | Short owner-configurable greeting                                | AI call, extended generic menu, HUMAN handoff    |
| `Ecommerce type` after bot asks website type        | Use last bot question and published relevant services            | Repeat generic introduction or unrelated pricing |
| `My business is ZBW and I want Amazon-type website` | Source-verified memory and suitable reply                        | AI invents customer facts                        |
| `No thanks I just want your owner`                  | Save owner case; BOT stays available until actual human takeover | Hard stop or untracked owner-contact promise     |
| `Could you make my appointment?`                    | Start validated booking/request journey                          | Generic website FAQ                              |
| `Tomorrow at 12pm` in active meeting                | Correctly fill preference in business timezone                   | Reset meeting or quote website price             |
| `Actually Friday 4pm`                               | Update preferred time, preserve other facts                      | Submit time as purpose or create duplicate       |
| AI outage / invalid model JSON                      | Approved workflow step or persisted owner fallback               | Invent price/availability, silently disable BOT  |
| Duplicate/rapid webhooks                            | Idempotent, ordered actions; stale plans rejected                | Duplicate booking/owner case                     |
| Genuine staff takeover                              | HUMAN remains in control                                         | Background AI sends late reply                   |

### Release gates

- All formatting, lint, typecheck, unit, integration and browser E2E checks are green.
- At least one dedicated Meta test-number conversation passes end-to-end with planner enabled, OpenRouter real credential, business published FAQs, both booking policies and owner Inbox confirmation.
- Check full provider delivery statuses (queued ≠ delivered), stale send failures, queue reconciliation, webhook dedupe, owner handback.
- Track planner failure rate, end-to-end task success, AI cost/token usage, unanswered message rate, and missing customer detail repeats.
- Canary on one test business only; expand only if metrics pass and owners approve.

## 6. Explicitly NOT guaranteed or implemented

The model cannot reliably understand _every conceivable message_. This implementation is an incremental, single-orchestrator architecture, **not** full autonomous multi-tool planning, arbitrary CRM operations, audio/image interpretation, payments or external calendars. The planner presently suggests three business intents plus read-only knowledge/slot filling, and all actions still go through existing validated code.

A whole-system “no failure” promise is technically impossible. Local verification is separate from deployment and production acceptance; real Meta/OpenRouter behavior remains unverified until the live pilot passes.
