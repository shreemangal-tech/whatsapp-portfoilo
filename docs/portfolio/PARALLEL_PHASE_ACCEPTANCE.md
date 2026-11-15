# Parallel portfolio phases — acceptance checklist

Scope: single owner, PostgreSQL portfolio persistence, deterministic WhatsApp, existing authentication and Meta webhook retained. This is a **code-first checklist**, not evidence of passing tests.

## P-003 — Calendar and booking

- [ ] Owner can configure one calendar and see working hours, breaks and closed dates.
- [ ] Slots respect timezone, daylight-saving changes, notice and advance limits.
- [ ] Concurrent instant bookings cannot reserve overlapping slots.
- [ ] Pending approval, rejection and cancellation have valid state transitions.
- [ ] Responsive owner calendar is connected to the actual meeting APIs.

## P-004 — Deterministic WhatsApp

- [x] Pure menu intent and reply generator written with unit cases.
- [ ] Wire only into existing verified Meta webhook after resolving tenant.
- [ ] Validate interactive reply IDs, webhook signature and provider message ID.
- [ ] Persist customer conversation state; don't treat a menu selection as a completed booking.
- [ ] Use booking service for real availability and approval.
- [ ] Stop automation when customer asks for owner and create inquiry.

## P-005 — Inquiries

- [x] Tenant-scoped PostgreSQL model, migration, CRUD and inbound adapter written.
- [ ] Verify unique webhook delivery idempotency and phone normalization.
- [ ] Link inquiry to actual inbound conversation and booking.
- [ ] Owner notes/status persist across inbound messages.
- [ ] Verify no cross-business reads/writes.

## P-006 — Owner workspace

- [x] Responsive four-tab shell and tenant-scoped summary API written.
- [ ] Integrate with existing authenticated app navigation.
- [ ] Connect Today, Inbox, Calendar and Settings to real endpoints.
- [ ] Verify mobile accessibility, empty states and loading/error states.

## P-007 — Reminders

- [x] Pure reminder scheduling eligibility and tests written.
- [ ] Persist reminder jobs with tenant/meeting/kind unique key.
- [ ] Integrate existing outbound queue, Meta template and 24-hour messaging policy.
- [ ] Recheck meeting status at dispatch; cancellation prevents send.
- [ ] Retry safely without duplicate customer messages.

## P-008 — Security and reliability

- [ ] Run unit, integration, lint, typecheck, audit, browser and migration checks when owner authorizes.
- [ ] Check webhook replay, rate limits, authorization, tenant isolation and provider outages.
- [ ] Verify Meta templates and pricing/consent constraints in live pilot.
- [ ] No merge/deployment without explicit owner approval.

**Owner direction:** Write code and test cases first; do not execute tests, CI, emulators, migrations or deploy yet. A checked code item does not imply it passed verification.
