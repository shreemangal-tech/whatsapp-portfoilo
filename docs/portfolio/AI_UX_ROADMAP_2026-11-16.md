# WhatsApp Portfolio — AI and owner UX improvement plan

Updated 2026-11-16. Branch: `codex/portfolio-ai-ux-foundation-20261116`.

## Non-negotiable product rules

- No hardcoded business names, industries, offers, prices, timezones, contact details, policies or customer-facing answers. All business content comes from owner-authored, tenant-scoped configuration.
- The AI only selects approved business facts. It cannot invent a discount, confirm an appointment without PostgreSQL or bypass the verified webhook, 24-hour service window, human takeover or the transactional booking engine.
- One business tenant → one bookable owner. PostgreSQL remains the business source of truth.
- Use responsive, keyboard-accessible interfaces with plain-English labels, explicit setup guidance, real error states and optional Hindi/Hinglish localization.

## Implemented in this branch (source changes; not yet release verified)

1. Owner-only `POST /api/v1/business/current/assistant/preview` validates a real customer question plus the owner's _unpublished_ draft configuration.
2. Built-in calendar/menu commands return a truthful explanation rather than pretending a test booking occurred.
3. Direct answers reuse owner-authored text exactly. Optional AI selects only from enabled draft answers and current public business profile facts; unknown questions show the configured fallback.
4. Preview has no database writes, no WhatsApp sends and no meeting mutations. Requests are rate limited to 5 per minute.
5. Settings → Questions & replies adds an interactive, responsive test panel with a visible source label, errors and provider/privacy explanation. Draft edits clear stale preview results.
6. During deterministic meeting selection, a side question no longer automatically erases the booking step; unmatched question-mark-ended text can use the existing outbound OpenRouter worker.
7. Added owner-permission, validation, fallback and booking-interruption regression tests. Tests have been authored but **not executed by this connector workflow**.

## Next required implementation phases

- **P0 CI baseline:** determine why the November 16 main push run 43813100695 failed `validate` and `admin-browser`; job logs are unavailable through the current connector. Run branch typecheck/lint/format/test/build and browser suites.
- **P1 Knowledge:** approved documents and website information with source permissions, document versioning and reliable retrieval. Test for tenant leaks and stale facts.
- **P2 Conversation:** structured multi-turn state, natural Hindi/Hinglish, dates and clarification. Keep booking mutations outside model authority.
- **P3 Tools:** typed calendar search, customer identity, explicit booking confirmation, rescheduling and cancellation through existing safe service APIs.
- **P4 Owner UI:** simplified setup wizard, no clinic vocabulary, 320px+ mobile audit, screen readers and keyboard-only navigation; AI help/troubleshooting.
- **P5 Commercial:** decide and implement business plan entitlements; current Portfolio automation is not gated by active business subscription.
- **P6 Release:** Meta test number, real inbound/outbound pilot, approved templates, live mail signup, replay/retry, capacity tests and adversarial evaluation.

## Release criteria

- Zero cross-tenant disclosures or unauthorized tool calls in tests.
- Never send a WhatsApp message or write a booking from a preview.
- No fabricated business facts or false delivery/appointment confirmations.
- Every enabled knowledge source is owner-approved and editable.
- Consistent mobile and desktop navigation, accessible field labels, input errors and empty states.
- CI, PostgreSQL integration, end-to-end browser tests and Meta pilot must pass on the same reviewed head before production launch.

**Do not merge this branch into main until those requirements are verified.**
