# WhatsApp Portfolio — Conversation Reliability Contract & Test Plan

**Date:** 2026-11-19
**Feature branch:** `codex/meeting-contact-flow-20261119`
**Base:** `main@7329d63cb764783b31ede1cf48dae4bb9bbd3c13`
**Status:** implementation locally reviewed; deployment and live provider acceptance pending, **not production-certified**.

## Local branch review — 2026-11-19

The original smoke-only checkpoint below is historical. Full application verification now includes 582 passing API unit tests, 44 passing focused PostgreSQL outbound tests, six passing API E2E tests and four passing Chromium preview/owner journeys. `IMPLEMENTATION_STATUS.md` records full-suite database and final engineering checks separately from production acceptance.

Review fixed compile/lint/format errors and operational preview recovery. Preferred broad time windows are retained instead of reduced to an exact start time, and elapsed same-day requests require clarification. Handoff source verification joins tenant webhook provenance; the send authorization locks the conversation and orders tied Meta timestamps by signed webhook arrival, preventing random message UUIDs from determining reply freshness. No migration, new dependency or live provider action was introduced.

## 1. Customer-facing contract

### Greeting

- `Hi`, `Hello`, `Hey` (case insensitive): for a business with no custom welcome, send **“Hi! I’m Mishti, the AI assistant for {businessName}. How can I assist you?”**
- If the owner published a non-default `PortfolioAssistant.welcomeText`, use that exact custom greeting.
- `MENU` or `START` retains the discoverable menu. No long menu for a plain “Hi”.
- Greeting needs no name, no AI call, and must not erase an active booking.
- Introduction to a new customer with a **booking request** may collect a name; an informational FAQ does not require name collection.

### Questions / FAQ / knowledge

- Exact enabled owner-published FAQs can be answered directly.
- Other supported questions use verified OpenRouter generation against enabled FAQs plus the published profile/policy. Prior customer messages provide context, **not** business evidence.
- Price, guarantee, policies, contact details and booked slots must not be hallucinated.
- When the model cannot verify business facts: the existing owner handoff is saved with a **default or owner-authored acknowledgement**, so absence of a customized fallback must not silently drop the message.
- When AI is **disabled/missing**, unknown questions first create or update an **idempotent tenant-scoped PostgreSQL inquiry** from the signed inbound source. Only then is the recovery acknowledgement queued. They do not permanently turn the whole conversation HUMAN. Generic services/contact details are sourced from published business fields without depending on AI.

### Request-only meeting inquiry

1. Customer: `I need appointment`, `Meeting timings`, `Can we meet tomorrow?`, etc.
2. Ask for name if unknown; reuse already-verified customer name.
3. Ask for company/business or `Individual`.
4. Ask preferred future date **and** time. Ambiguous `kal`, two dates, dates in the past, or date without time are clarification cases, **not** accepted silently.
5. Ask the purpose; atomically store customer WhatsApp identity, name, company, preferred date/time and purpose as a `portfolioInquiry` with idempotent source event.
6. Send acknowledgement **after the record is committed**, preserving BOT mode. Tell the user this is **not a confirmed meeting** and the owner can reply in-chat.
7. `REQUEST_ONLY` never claims real-time slot availability: `PortfolioMeetingsService.slots` intentionally returns no bookable slots in this mode.

### Calendar-enabled meeting

- Retain existing validated PostgreSQL availability selection, conflict detection, booking idempotency and `INSTANT`/`OWNER_APPROVAL` settings.
- Existing sequence offers configured meeting type and actual available slots, collects required customer name/email and now explicitly asks company/business with the meeting purpose.
- An owner-approval meeting remains PENDING until owner action; no fake confirmation.
- AI composes natural wording, but cannot directly mutate the calendar.

### Contact & interruptions

- For published contact requests, read current tenant profile or enabled owner-authored contact FAQ. If neither publishes the phone/email, say so; never guess.
- `How can I request?` during a form repeats the required step. Greetings preserve the active workflow. Explicit MENU resets the journey.
- User emails, dates, phone numbers or new booking commands are not accepted as **company name**.
- Direct owner takeover is HUMAN and receives only an exact, validated acknowledgement tied to the latest signed inbound and saved handoff reason. Later messages/staff takeovers invalidate older queued handoff acknowledgements.

## 2. Persistence & safety invariants

1. The Meta inbound provider event is verified and deduplicated before automation.
2. Tenant identification uses the receiving WhatsApp phoneNumberId; never cross tenants.
3. The current conversation state is persisted in PostgreSQL and changes atomically with the inbound response staging.
4. No unsupported answer becomes a business claim.
5. A successful `portfolioInquiry` write is a prerequisite for **saved to owner inbox** acknowledgements.
6. Every direct handoff acknowledgement must match the stored reason, latest signed source and automation revision; stale messages are discarded.
7. No direct model-generated text bypasses the existing outbound verification worker.
8. Meta's 24-hour messaging rules, connection state and the outbound queue still govern actual delivery; a queued reply is **not** proof the customer received it.
9. Never promise a response within a time not configured or guaranteed by the owner.
10. Historical HUMAN conversations require a deliberate owner resume. Never silently override real staff takeover.

## 3. Test matrix

| Category           | Positive                                                       | Negative / failure                                              |
| ------------------ | -------------------------------------------------------------- | --------------------------------------------------------------- |
| Greeting           | hi/HELLO/hey, owner override                                   | Does not start name collection or wipe booking                  |
| Menu               | MENU, numbered choices, button identifiers                     | Arbitrary customer text is not a menu command                   |
| Knowledge          | exact published FAQ, owner profile, multi-turn context         | disabled FAQ, unknown price, invented contact, model rejection  |
| Fallback           | signed unknown message saved in inquiry before default reply   | DB failure cannot claim delivered-to-owner                      |
| Handoff            | OWNER/4/Talk to Owner, HUMAN persisted, signed acknowledgement | stale source, staff takeover, arbitrary canned message          |
| Appointment intent | English/Hinglish, timing/menu wording, discovery calls         | negation, cancellation, price, existing booking status          |
| Meeting company    | personal/Individual, business name                             | email, phone, ISO date, process question, booking control       |
| Meeting time       | date+time, tomorrow afternoon, local timezone                  | ambiguous `kal`, multiple dates, past date, date with no time   |
| Availability       | actual slots only in bookable modes                            | REQUEST_ONLY never presents fake available slots                |
| Inquiry            | name→company→date/time→purpose→PostgreSQL record               | premature confirmation, repeated webhook creates duplicates     |
| Guided forms       | how-to questions, Hi during date selection                     | accidental context reset or storing question as name            |
| Meta               | source provenance, outbox, provider delivery status            | expired token, closed session window, retry, stale queued reply |

### Tests actually run in this ChatGPT session

Using the GitHub connector, we fetched the updated **pure source functions** and executed them in an isolated JavaScript harness:

- 13 true booking-intent samples: passed
- 10 negative booking-intent samples: passed
- 7 contact-request samples: passed
- 6 customer-contact negative samples: passed
- 14 full-router classification samples: passed
- 8 workflow-help recognition samples: passed
- 8 signed handoff policy decisions (default acknowledgement versus unsafe text): passed

**66/66 isolated smoke assertions passed.** This is **not** equivalent to running Vitest, TypeScript typechecking, a NestJS application, a PostgreSQL transaction or a Meta WhatsApp end-to-end test.

### Committed regression test files

- `apps/api/src/portfolio/portfolio-customer-journeys.spec.ts`: parameterized English/Hinglish intent, contact, date and inquiry helper cases.
- `apps/api/src/automation/portfolio-automation.service.spec.ts`: greeting customization, FAQ without name, request-only screenshot journey, invalid company/date, preserved stages, unknown-question persisted inquiry, owner handoff source.
- `apps/api/src/whatsapp/outbound/portfolio-direct-reply-policy.spec.ts`: strict owner acknowledgement authorization and fabricated-promise rejection.
- `apps/api/src/portfolio/portfolio-whatsapp-menu.spec.ts`: contact fact vs absent fact and real UI menu phrases.
- `apps/api/src/portfolio/portfolio-assistant.service.spec.ts`: preview of request-only meeting entry.

## 4. Original CI and test execution checkpoint (before local review)

The GitHub Actions run on this branch reports failed jobs but with **zero executed steps**. It does **not** establish any TypeScript or test failures or success. No production credentials, PostgreSQL test service, Redis worker or Meta test number are available in this session. Before merging, run:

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

Use a **dedicated test database and Redis**. Re-run the admin browser/assistant preview suite. Investigate the hosted Actions runner because no job steps are starting.

## 5. Controlled production acceptance after CI

1. Deploy **API and worker from the same reviewed SHA**; no unmatched API/worker release.
2. Verify tenant's `portfolioCalendar.policyJson.mode`, `PortfolioAssistant` settings, published FAQs, phone/email, WhatsApp connection and automation entitlement.
3. For the screenshot's affected conversation: confirm `mode`, `handoffReason`, provider and message statuses, especially any failure code. Explicitly resume genuine old HUMAN chats if needed.
4. With a **test WhatsApp number**, send `Hi`, `Meeting timings`, `How can I request?`, `Share the email id then or contact number`, then finish a meeting request.
5. Confirm each inbound webhook only queues one outbound, the correct `BOT / INQUIRY_*` state, a new owner-visible inquiry after the last submission and no fake meeting.
6. Exercise AI working, disabled, missing key, 429/503, rejected verification, no published FAQ and empty fallback configuration.
7. Test real available/unavailable slots, OWNER_APPROVAL, double submit, cancellation, customer handoff and fresh greeting after handoff.
8. Verify actual Meta **SENT / DELIVERED / FAILED** callbacks, owner notification, read receipts, and status UI. Roll back on state or delivery invariant failure.

## 6. Known limits (not silently claimed complete)

- Full AI-first intent orchestration for arbitrary speech, mixed language and multi-intent customer messages remains future work; current high-confidence menu/booking fallback is intentionally constrained.
- Request-only calendar cannot truthfully check live slots. Owner must review the saved preference.
- Owner preview does not yet carry every intermediate company/date step across all simulated turns; live persisted webhook flow is the implementation focus.
- Audio/image understanding, full staff workflow automation, agent tool calling and complete provider-outage recovery dashboards are **not implemented** by this PR.
- No production deployment occurred during this review. Full local automated checks are recorded above and in `IMPLEMENTATION_STATUS.md`; hosted CI and live pilot acceptance remain separate.
