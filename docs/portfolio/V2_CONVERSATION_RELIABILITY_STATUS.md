# V2 conversation reliability: verification ledger

Branch: `codex/v2-zero-bug-smart-conversation`. Base: merged PR #19 (`4c6dbe9`).

## Implementation

- Scoped, redacted inbound/history echoes for requested numeric/time literals; semantic verification still distinguishes a customer-stated amount from a provider price.
- Turn-local transport aliases for opaque span/result IDs; short S-number aliases for read choices; real scoped slot references remain in frozen server metadata.
- Strip internal reference leaks before independent verification; reject leaked frozen payloads at dispatch instead of changing verified text.
- Response composition when initial coverage is incomplete, with at most one response-only structural repair within the reserved output budget and deadline. No tool replay.
- Progressive optional history and FAQ trimming, retaining cited published facts and mandatory sources/results. Soft 48 KB target, hard 128 KB ceiling; impossible mandatory payloads fail safely.
- Terminal default acknowledgement for admitted active bot turns even if optional custom recovery is off. Persisted owner-approved wording is used if safe. Stale reply suppression, AI disable, paused runtime, service window, owner takeover and committed utility notices remain authoritative.
- Keep independent semantic verification for free-form conversational units. An assistant-identity citation alone does not establish that a generated reply contains no unsupported factual claim. The existing strictly server-rendered greeting remains the zero-provider-call path.

## Verification inventory

| Level                       | Tests / location                                                                                                                                                       | Evidence status                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Unit                        | literal policy, calendar alias and sanitizer, alias codec, progressive fitting, fallback policy, ten-reservation burst                                                 | New/extended tests; hosted API suite runs them                                             |
| PostgreSQL                  | p1-turn-store, p2-booking-actions, p2-memory-erasure, portfolio-leads, webhook integration                                                                             | Existing fixtures and new regression assertions; full hosted verification required         |
| Scripted customer journey   | p2-booking-actions: greeting, scheduling, misspelled tomorrow, requested unavailable time, recent-message nudge, confirmation and personalized return                  | New scripted real ingress/DB/dispatch test; not a live model benchmark                     |
| Existing journey regression | multilingual four-turn incident, two-turn confirmation/reminders, FAQ + calendar, reschedule/cancel, owner-approval pending, memory correction/erasure and handoff     | Existing scripted coverage; do not equate this with all twelve exact requested transcripts |
| Chaos                       | p2-booking-actions HTTP 402 terminal acknowledgement and owner task, existing HTTP 429/503 retry, existing receipt-order and recovery suites, database pool regression | New 402 fixture and existing tests; complete exhausted-outage/load matrix still required   |

## Release gate and limitations

Do not mark ready or merge before the latest full CI passes. Check formatting, lint, API typecheck, unit tests, PostgreSQL integration, API E2E and admin-browser checks. A full release also requires production provider/privacy acceptance and measured latency/token cost. Scripted fixtures prove the server path for the supplied model outputs, not arbitrary-language model understanding. No absolute delivery guarantee is possible when PostgreSQL or WhatsApp is unavailable, the service window is closed, the owner has paused automation, or there is no active owner. A full twelve-journey exact transcript suite, all requested concurrent failure scenarios and a live latency benchmark are not yet complete. No production deployment performed.
