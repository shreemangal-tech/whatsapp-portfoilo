# Screenshot Incident: Meeting Timings → Request → Published Contact Details

Date: 2026-11-19
Branch: `codex/meeting-contact-flow-20261119`
Base: `main@7329d63cb764783b31ede1cf48dae4bb9bbd3c13`
Status: **Locally reviewed feature branch; deployment and real provider acceptance pending.**

## Local review — 2026-11-19

This review supersedes the original authored-only verification notes below. Corrected TypeScript, lint and formatting failures; aligned operational preview recovery with the worker; preserved preferred time ranges and rejected elapsed same-day requests. Handoff staging now verifies the tenant's persisted webhook, and final send authorization uses the conversation lock and webhook arrival order for tied Meta timestamps.

All 582 API unit tests, 44 focused PostgreSQL outbound tests, six API E2E tests and four Chromium owner/preview journeys passed. The focused suite covers the complete persisted meeting inquiry, published contacts without AI, duplicate processing, manual takeover/resume, tied-timestamp freshness and unsigned-source rejection. Full-suite database results and final checks are recorded in `IMPLEMENTATION_STATUS.md`. No schema migration or dependency was added. Real Meta/OpenRouter acceptance remains pending.

## Observed conversation (from the user-provided WhatsApp screenshot)

1. User sends **Meeting timings** (07:00).
2. Bot describes the business's websites/products and says the owner must be contacted for meeting timing.
3. User asks **How can I request?** (07:00).
4. Bot says to contact the owner directly, without taking any request or supplying details.
5. User asks **Share the email id then or contact number** (07:01).
6. No reply is visible by the screenshot time (approximately 07:03).

A screenshot alone cannot determine whether the final message was delivered to our webhook, rejected by model verification, left in an outbound queue, failed at Meta, or switched to a HUMAN handoff. We have no access to the production conversation ID, worker logs or published tenant contact fields in this review.

## Code root causes confirmed

- `classifyPortfolioMenuInput` did not recognize the _actual visible menu wording_ `Meeting timings` or `Meetings & timings`. It could route to unknown-business-question AI instead of `BOOK`.
- `REQUEST_ONLY` meeting mode returned **contact owner** without opening the existing guided inquiry engine.
- `Share the email id then or contact number` was not a recognized business-contact request. In particular, during a guided inquiry the text risked being processed as an inquiry name/details instead of answering from tenant-published facts.
- The guided inquiry completion sets `HUMAN` mode; without an owner-custom fallback, its normal customer receipt may be suppressed. This branch avoids that path **for meeting requests** by preserving BOT until the workflow acknowledgement is processed.

## Implementation on this branch

1. Recognize the exact visible menu wording and generic appointment-timing/slot labels as `BOOK`, without hardcoding tenant names or tenant business information.
2. When no bookable calendar is published (`REQUEST_ONLY`, invalid policy, or zero active meeting types), route booking interest into the **existing PostgreSQL-backed guided inquiry**. The persisted state explicitly marks `inquiryPurpose='MEETING'`, to distinguish workflow state from customer-authored subject text.
3. Preserve known customer names; otherwise request a name; capture preferred meeting date/time and purpose as inquiry details. Never claim a slot was reserved or automatically create a meeting in inquiry-only mode.
4. Questions such as `How can I request?` repeat the current required step instead of being misinterpreted as customer name or submitted inquiry details.
5. Recognize direct requests for business email/phone, including the screenshot wording. Respond from **published business profile fields**, or enabled owner-authored FAQ entries containing actual contact data. If absent, explicitly say it is not published instead of inventing a number or email. Keep the inquiry state intact and offer existing WhatsApp `INQUIRY` / `OWNER` controls.
6. Treat these messages as safe **server-validated operational workflow results**: model rewriting/verification when available, verified canonical recovery if unavailable; no bypass of signed Meta source, tenant/automation revision, 24-hour policy, or outbound worker.
7. For completed **meeting inquiries**, persist the inquiry and keep BOT active long enough for the validated acknowledgement. The owner can see the captured inquiry through existing business inquiry tooling. This does _not_ mean a meeting has been booked.
8. Align owner preview's first step with the inquiry-only meeting entry path.

## Original test cases added/updated (unexecuted at authoring)

- Unit: screenshot's `Meeting timings` and `Meetings & timings` both classify as `BOOK`.
- Unit: owner contact requests are detected; customer-supplied email/phone is not misclassified.
- Unit: replies include actual published phone/email; absent fields never invent contact values; enabled FAQ contact answer is used as published evidence.
- Unit: request-only menu and no-calendar menu offer an actionable inquiry prompt, not an owner-contact dead end.
- Multi-turn service fixture: exact screenshot sequence, followed by customer name and meeting purpose, preserves the form state, creates exactly one PostgreSQL inquiry through the existing service and never calls booking creation.
- Unit: contact queries work without forcing a first-time customer into name collection when AI credentials are missing.
- Owner preview: request-only meeting starts with `INQUIRY_NAME`.

## Required validation before merging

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

Re-run existing Admin owner preview/browser tests. The unit test fixtures have **not been executed in this conversation**, and the hosted CI environment has previously failed before steps ran.

## Production acceptance (pending)

- Confirm the deployed API **and worker** release SHAs match and include the new branch after approval.
- Verify the business's actual `portfolioCalendar.policyJson.mode` and owner-published contact/profile/FAQ values without exposing secrets.
- Resume an already-HUMAN chat only after legitimate owner review. New code must not silently resume a true manual takeover.
- Send all three screenshot messages from a test number. Validate one persisted inbound and one outbound per message, the exact `BOT / INQUIRY_*` state, and an owner-visible inquiry once submitted.
- Inspect Meta delivery callbacks and `messages.failure_code`; do not infer successful delivery from the queue status alone.
- Test missing/valid contact fields, AI disabled, verification rejection and Meta provider downtime separately.
- Use the user's own private business data only for authorized diagnostics, never hardcode those values into product prompts.

## Known remaining work

- Full multilingual AI intent planning (without regex enumeration) should run outside booking transactions, with a validated tool allowlist.
- Owner preview currently captures the first inquiry stage but does not carry meeting inquiry purpose across every subsequent preview turn. Add explicit preview-purpose state in a dedicated contract/UI change.
- Completed general and meeting inquiries retain BOT mode for their durable receipt. Owner-visible cases reuse existing inquiry tooling; actual provider delivery and operational owner follow-up still need live acceptance.
- Real Meta/OpenRouter tests and database-backed delivery tests are still required; this branch is **not production-certified**.
