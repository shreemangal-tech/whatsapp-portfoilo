# WhatsApp Portfolio — Customer messaging policy and AI handoff reliability

Branch: `fix/whatsapp-inbox-ai-handoff-reliability-20261118`  
Base: `main@12adc918426002a4c2142fcf6d0b24516229d6dc`  
PR: https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/5

## Mandatory customer-facing messaging rule

**No application-authored / canned WhatsApp customer messages except greetings.**

All other automatic customer responses must come from at least one of:

- **Grounded, verified AI**: OpenRouter composes text from current server-validated booking/inquiry state and business-owned published facts. The workflow engine alone authorizes booking/cancellation/reschedule effects. AI only determines wording, never invents available slots, meeting state, amounts, promises or other facts. Responses are generated and checked in the established outbound worker.
- **Owner-written content** stored under the authenticated business: exact active published FAQ answer or owner-edited fallback.
- **Business-configured approved Meta utility template** for meeting confirmation, cancellation, rejection and scheduled reminders. This includes messages inside the 24-hour service window; no canned text fallback when template approval/configuration is absent.
- **Greeting**: business-configured welcome text or the only permitted built-in welcome default.

The old code-written menu, intake, and booking-prompt strings may remain **internal workflow draft data**, but the verified AI path must rewrite and check them before customer delivery. Preview is not a WhatsApp send. No invented company names, prices, customer numbers or available slots.

## Implemented code controls

1. `PortfolioAutomationService.process` retains existing transactional booking/state logic and marks non-greeting automated text for AI rendering, including interactive message selections. When AI is disabled or credentials unavailable, non-greeting workflow mutations are not allowed; the owner receives a handoff instead. Exact owner-approved answer may be sent directly. When AI is unavailable, there must be no automatic booking action lacking its corresponding notification.
2. The signed webhook processor threads `portfolioAiSource`, `portfolioAiWorkflow` and `portfolioGreeting` to outbound staging. AI composition occurs in `PortfolioOpenRouterService.prepare` after persisted inbound freshness, tenant, assistant configuration and conversation revision checks; the worker refuses to send an ungrounded draft.
3. Outbound direct-text gate `canSendDirectPortfolioBotText` fails closed when source is BOT and no AI staging marker exists. Permits only a verified greeting backed by a greeting-intent inbound, the business's exact active FAQ text or its explicitly owner-authored fallback. The shipped fallback string cannot be sent automatically. An authorization marker is persisted by the validated staging path. The outbound worker checks this marker again before Meta send; legacy queued canned BOT/TEXT messages and legacy plain-text portfolio SYSTEM notices are rejected.
4. OpenRouter 429, 5xx or timeout cannot cause a code-written temporary-unavailable message. When a custom owner fallback exists it may be sent. Without it, the owner gets a handoff and the unsent draft is marked for manual attention. Unsafe or unverifiable AI output is withheld.
5. Owner handoff greetings use the saved business welcome text or permitted greeting default. Genuine owner takeovers and explicit requested handoffs remain protected; repeated greetings are bounded to prevent loops.
6. Inquiries and booking notifications retain tenant isolation, Meta messaging-window constraints, idempotency and updated owner-facing failure state. Confirmed instant bookings, customer-initiated cancellation, and confirmed reschedules now persist a durable utility-template notice in the same booking transaction and suppress a duplicate AI confirmation. Meeting outbox uses tenant-approved utility templates; absent templates result in MANUAL_REQUIRED rather than unapproved text.
7. Settings explains the need for AI and Meta templates; removed the UI button that inserted a code-written default fallback. The preview uses the model-generated customer reply or displays a no-send owner-handoff notice rather than treating internal drafts as customer messages.
8. The earlier UI reliability changes remain: read-only platform support, explicit handoff reason, waiting-time distinction, and correct Live updates label.

## Test scenarios — must pass prior to merging

- English, Hindi, Hinglish greeting uses the configured welcome, never requires AI.
- User asks service price, address, hours, package details: reply only from published business facts; missing amount is never invented.
- Booking selection, date, time, name, email, reason: state is validated transactionally; the customer-facing reply must come from grounded AI and preserve command syntax, choices, slot, timezone and requested status.
- Unknown business question, AI disabled, provider down, provider 429, provider timeout, AI budget exceeded: no internal default/canned text is sent. Existing owner-custom fallback may be sent; otherwise handoff is visible in Inbox.
- Explicit owner takeover pauses bot; no extra AI response after takeover. Subsequent greetings in pending AI handoff may use only the greeting path and are rate-limited.
- Repeated signed webhooks and out-of-order events cannot double-book, double-send or leak cross-tenant facts.
- Confirmed/pending booking versus Meta delivery are never confused. Booking decisions are atomic and the owner can see failed or manual-required customer notification.
- Without business-approved utility template, instant booking confirmations, customer cancellation/reschedule updates and reminders are placed in MANUAL_REQUIRED instead of sending a canned TEXT or inventing approval status.
- Legacy queued BOT/TEXT without a verified AI source/direct-reply authorization marker and legacy queued SYSTEM/TEXT notices linked to a portfolio meeting never reach Meta after deployment.
- Platform support remains read-only. “Live updates” means SSE connectivity, not Meta/AI readiness.
- Owner Preview must match the delivery **policy**, not necessarily match the model's exact wording across invocations.

## Deployment and verification status

**Implementation is pushed to the feature branch only. Do not merge or deploy until verification completes.** Changes have been inspected in source and tests have been written/updated, but live OpenRouter, Meta WhatsApp and PostgreSQL integration tests have **not been executed** in this tool session. Recent GitHub Actions runs for `main` and PR #5 failed with **zero executed steps**; this is a CI execution blocker, not proof of passing or failing application tests.

Run `format`, `lint`, strict `typecheck`, API unit tests, PostgreSQL-backed tests, full dashboard/browser checks, and a signed Meta staging pilot. Particular attention: owner preview AI generation, booking success notification if model fails after DB transaction, direct greeting provenance, approved-template setup, and asynchronous delivery outcome. Fix any test failures and validate behavior using the current branch head before approval.

No production data or historical inquiry records were modified. Nothing was merged to `main`.

## Combined review update — 2026-11-18

The owner subsequently requested review and merge of the latest Leads branch,
which contains this entire dependency. The combined PR #6 review passed local
formatting, lint, strict typecheck, production build, workspace unit tests,
277 PostgreSQL/Redis integration tests, six API E2E tests and six Chromium
journeys across full suites and targeted reruns. Outbound fixtures now explicitly
exercise the verified AI path for exact FAQs, retained BOT mode after transient
429 failures, and HUMAN handoff for unsupported answers. No production provider
calls or production database migration were performed. Hosted CI and live pilot
acceptance remain separately reported; this is not a V1 production-readiness claim.
