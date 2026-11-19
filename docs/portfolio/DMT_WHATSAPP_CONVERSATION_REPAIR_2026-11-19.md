# DMT customer conversation repair — screenshot regression and release gates

**Source:** Three customer WhatsApp screenshots supplied 2026-11-19.  
**Base:** `main@64b7eee8b8a4179d1ea0e2cbcdb30d40586b37c8` (PR #9 had already merged).  
**Branch:** `codex/conversation-repair-dmt-20261119`.  
**Status:** Local branch review and automated verification; **not deployed**. Live provider acceptance remains required.

## Screenshot symptoms and fixes

| Screenshot symptom                                                                    | Mechanism                                                                                                                   | Branch change                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `I want a website like amazon type, my business name is DMT` → generic owner fallback | Bare customer self-description routed to business FAQ answer verification, while AI contextual planner is still default-off | Narrow source-verified customer fact extraction; save DMT and the customer's project description in existing `botContextJson.customerMemory`; store a tenant-scoped owner-visible lead before acknowledging requirements; do not claim an owner has read it |
| `I want an appointment` → asks for company already provided                           | Previous statement not reliably recognized as structured customer memory                                                    | Booking intake reads stored company and skips duplicate company question                                                                                                                                                                                    |
| `Tomorrow morning 1 PM` → repeats generic date prompt                                 | Parser previously treated PM as authoritative despite contradictory `morning`, or failed to explain why ambiguous           | Reject contradictory clock phrases as `AMBIGUOUS` and ask specifically for an exact date/time; no fake availability                                                                                                                                         |
| `Ok thanks` after request saved → unnecessary sales follow-up                         | Social acknowledgement treated as free-text business question                                                               | Silent courtesy close only when no intake is active; never suppress a new task such as `Thanks, book a meeting`                                                                                                                                             |
| `I need appointment, where you are today` → generic fallback                          | Multiple requests and production/runtime state may be involved                                                              | Add typed model `asksBusinessLocation` secondary signal; booking path appends **published** business address or explicitly notes it is unpublished, without inventing a location                                                                            |

**Important:** The current `main` pure booking classifier _already_ recognizes the exact last screenshot phrase as `BOOK`. This symptom is **not** proven to originate in the latest code's phrase classifier. Verify deployed SHA, business assistant config, `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED`, actual conversation `mode` and state, last inbound source/automation revision, outbound send/failure status and provider webhook logs.

## Architecture/safety contracts

- Business data is PostgreSQL tenant-scoped; no Firebase and no unscoped AI writes.
- The fact recovery layer is intentionally **not** an unlimited phrase/FAQ router. It accepts only customer statements with an explicit self-reported name/company, preserving exact provider-message provenance.
- User-stated service requirements are not used as owner-approved business capabilities or prices.
- Model can advise on primary intent + requested published location, but backend retains the sole authority to read public contact information, create meeting/inquiry records and check availability.
- A business owner case is saved in the signed inbound transaction before the app says it has been recorded; an owner still needs to actively respond.
- Greeting and verified booking policy remain intact; request-only mode does not make up free slots.
- Existing planner remains opt-in (`PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED=true` only after passing release gates). This branch does **not** silently increase AI spending caps.

## Tests authored

- `apps/api/src/portfolio/portfolio-turn-repair.spec.ts`: real screenshot phrasing, false-positive company extraction, contradictory morning/PM and evening/AM, exact 4 PM preference, courtesy versus actionable follow-ups.
- `apps/api/src/automation/portfolio-automation.service.spec.ts`: DMT website lead → stored customer memory → new meeting skips company; conflicting time keeps `INQUIRY_DATE`; courtesy does not send another message; combined appointment/address uses published address.
- `apps/api/src/portfolio/portfolio-turn-planner.behavior.spec.ts`: AI multi-intent booking plus location and acknowledgement planning.

The initial branch author ran 13 isolated source-function smoke assertions. The checkout review supersedes that limited evidence: all 637 API unit tests, API lint/typecheck/build, repository formatting, six API E2E tests and four Chromium owner/assistant journeys passed locally. A fresh dedicated PostgreSQL/Redis run passed all 286 API integration tests across 37 files (including all 50 outbound tests) and all 13 database tests after applying the existing 55 migrations. No live WhatsApp/OpenRouter call or hosted CI result is claimed.

Earlier runs exposed genuine extraction/routing failures, a test type error and two incorrect integration expectations (the request-only intake stage and workflow metadata after worker normalization). These were corrected. A host/Docker interruption stopped an earlier full run; it is not passing evidence. The complete passing run used a fresh test database after Docker recovery.

Review fixes cover the literal comma-separated booking/location screenshot, adjacent-colon company names, punctuation after time-of-day words, original message provenance when a pending question is replayed, foreign/disabled planner acknowledgement signals and courtesy messages during name collection. Combined greeting/address responses use canonical workflow delivery. Added database journeys exercise duplicate worker dispatch and the complete DMT sequence with AI disabled, checking saved provenance, one final request and zero confirmed appointments.

### Mandatory commands on the real checkout with isolated test DB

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

Do not treat GitHub Actions `failure` with **zero executed steps** as proof that tests ran. Repair runner availability/configuration and require green jobs before merge.

## Live acceptance scenario (Meta test number only)

1. `Hi` → owner-configured greeting, not repeated menu spam.
2. `I am looking for an ecommerce website` → meaningful service answer grounded in published knowledge.
3. `I want a website like amazon type, my business name is DMT` → details recorded once; DMT saved; no generic owner fallback.
4. `I want an appointment` → asks only missing customer/meeting fields; does **not** ask company DMT again.
5. `Tomorrow morning 1 PM` → explain contradiction, request an unambiguous time; no stored fake slot.
6. `2026-12-02 4 PM` → persist preferred time, still **not confirmed** in request-only mode.
7. `Discussion about ecommerce Amazon site` → save one verified inquiry, shown in owner Inbox/Leads.
8. `Ok thanks` → close politely without repeatedly reopening the previous request.
9. `What is your name?` → configured assistant identity.
10. `I need appointment, where you are today` → start a new booking request **and** provide only published business location.
11. Repeat with AI planning OFF and ON; duplicate/simultaneous webhooks; actual HUMAN takeover; OpenRouter 429/timeout; missing knowledge; expired WhatsApp window; staff handback.

**Release gate:** zero incorrect booking confirmations, no repeated company question after DMT, no unknown promise, valid Meta delivery receipts, no duplicate lead/appointment, and no silently disabled bot unless a human explicitly takes over.
