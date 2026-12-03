# WhatsApp Portfolio — Implementation Status

## P1 workflow projection & P2 >25-turn offer durability fixes — 3 December 2026

On branch `codex/booking-incident-and-pipeline-fixes` (following `6e07a42`):

- **P1 — Active confirmation workflow decoupled from historical `offeredSlots` ([context-builder.ts](../../apps/api/src/portfolio/turns/context-builder.ts), [turn-model-context.ts](../../apps/api/src/portfolio/turns/turn-model-context.ts), [portfolio-turn-model.service.ts](../../apps/api/src/portfolio/turns/portfolio-turn-model.service.ts))**:
  - `ContextBuilder` now tracks `latestCommittedTurn`, `latestOfferSentAt`, and `activeOffer` (only populated when the latest committed/completed turn is the customer-visible future offer turn and its slots are not already booked).
  - `projectTurnModelContext` no longer promotes every non-empty historical `offeredSlots` array to `AWAITING_SLOT_CONFIRMATION`: newer `START_BOOKING` (`SELECT_DATE`) overrides older offers (e.g. meeting-type switch), `activeOffer` projects `AWAITING_SLOT_CONFIRMATION` scoped to `activeSlotRefs`, unresolved `OWNER_APPROVAL` bookings project `PENDING_OWNER_APPROVAL`, and completed/declined/cancelled turns project `null` while keeping historical `offeredSlots` intact for explicit reference.
- **P2 — Durable future-offer retrieval independent of informational turns ([context-builder.ts](../../apps/api/src/portfolio/turns/context-builder.ts))**:
  - Replaced indiscriminate `take: 25` prior-turn fetch with a bounded (`LIMIT 25`) SQL/JSONB query restricted to `COMMITTED`/`COMPLETED` turns whose `frozen_reply_plan->'envelopes'` contain at least one future `calendarOffers.startsAt > now`, keeping `recentDialogue` strictly at `LIMIT 10`.
- **Reproduced & verified regressions ([booking-workflow-and-offer-durability.integration-spec.ts](../../apps/api/test/booking-workflow-and-offer-durability.integration-spec.ts), [booking-lifecycle-regressions.spec.ts](../../apps/api/src/portfolio/booking-lifecycle-regressions.spec.ts))**:
  - Confirmed A–E failures on `6e07a42` before fixes; post-fix verification passed: `pnpm format:check`, `pnpm lint` (`16/16`), `pnpm typecheck` (`18/18`), `@clinic/api build`, `@clinic/api test` (`102/102` files, `1223/1223` tests including `13/13` in `booking-lifecycle-regressions.spec.ts`), `booking-workflow-and-offer-durability.integration-spec.ts` (`6/6`), `booking-incident-grouping-context.integration-spec.ts` (`8/8`), `booking-journey-corpus.integration-spec.ts` (`64/64`, `p50=1305ms`, `p95=2007ms`, `worst=2527ms` [`SEC-03`]), `booking-exploratory.integration-spec.ts` (`8/8`), and `health.e2e-spec.ts` (`6/6`). In the combined 47-file `@clinic/api` PG integration run, `46/47` files (`608/609` tests) passed with 1 transient `10000ms` superagent timeout in `whatsapp-concurrency-load.integration-spec.ts`, which passed `1/1` (`3019ms`) on isolated re-run.
- **Not run / blocked**: Layer 3 paid real-model evaluation (`RUN_REAL_MODEL_EVAL !== "true"`), Layer 4 live Meta/WhatsApp sends, merge, and deployment.

## Booking incident root-cause fixes, grouping/context verification & evaluator hardening — 3 December 2026

On branch `codex/booking-incident-and-pipeline-fixes` (branched from `main` @ `0e53c31` with prior working-tree changes preserved):

- **Fixed stale booking continuation & context retention without hardcoding**:
  - Updated [turn-booking-actions.ts](../../apps/api/src/portfolio/turns/turn-booking-actions.ts) and [turn-action-journal.ts](../../apps/api/src/portfolio/turns/turn-action-journal.ts) with `checkBookingSourceCurrency` / `bookingSourceHasNoNewerInbound` and post-mutation clearing of stale `BUSINESS_WHATSAPP_V2` `SELECT_DATE` workflow state after successful `CONFIRM_BOOKING`, `CANCEL_BOOKING`, or `RESCHEDULE_BOOKING`.
  - Updated [context-builder.ts](../../apps/api/src/portfolio/turns/context-builder.ts) so `recentDialogue` enforces the exact previous-10 eligible messages contract (`LIMIT 10`, excluding `FAILED`/`QUEUED` drafts and unredacted erased history without premature `recentSince` cropping) while scanning `status IN ('COMMITTED', 'COMPLETED')` (`take: 25`) for `offeredSlots` so `DEFERRED` retry/failure turns never evict active offered slots.
  - Updated [turn-model-context.ts](../../apps/api/src/portfolio/turns/turn-model-context.ts) and [portfolio-turn-model.service.ts](../../apps/api/src/portfolio/turns/portfolio-turn-model.service.ts) so `workflowText` projects `AWAITING_SLOT_CONFIRMATION` when `offeredSlots.length > 0` and model analyzer/verifier/composer instructions prioritize `CONFIRM_BOOKING` over spurious `START_BOOKING` / date-time re-asks.
- **Added PostgreSQL incident, grouping & context verification ([booking-incident-grouping-context.integration-spec.ts](../../apps/api/test/booking-incident-grouping-context.integration-spec.ts))**: `8/8` passed covering `PORTFOLIO_TURN_GROUP_POLICY` (`3000 ms` quiet window / `10000 ms` maxWait / `15` maxMessages), concurrent worker serialization, 10-message `recentDialogue` & `offeredSlots` survival, and all 8 branches of the reproduced live incident.
- **Hardened deterministic exploratory evaluator ([exploratory-simulator.ts](../../apps/api/test/booking-corpus/exploratory-simulator.ts))**: now catches repeated name/date-time/confirmation-loop questions, missing Hinglish/Hindi language/script markers, off-topic/unresolved replies, and wrong `expectedOutcome` slot/date/type/mode assertions; explicitly labelled `explorationKind: 'DETERMINISTIC_TEMPLATE_EXPLORATION'` (`certifiesAiUnderstanding: false`); validated against 8 negative + 3 positive transcripts in [booking-lifecycle-regressions.spec.ts](../../apps/api/src/portfolio/booking-lifecycle-regressions.spec.ts) (`13/13` passed).
- **Executed verification**: `pnpm format:check`, `pnpm lint` (`16/16`), `pnpm typecheck` (`18/18`), admin fixture typecheck (`e2e/tsconfig.fixtures.json`), `pnpm build` (`9/9`), `pnpm test` (`14/14`, `@clinic/api` `1223` tests / `102` files, `@clinic/admin` `239` tests / `55` files), `node --test infra/scripts/p3/*.test.mjs` (`55/55`), `@clinic/database` integration (`16/16`), `@clinic/api` integration (`603/603` across `46` files, including `64/64` corpus/parity/interruption [`p50=1289ms`, `p95=2319ms`, `worst=2591ms`], `8/8` exploratory, and `8/8` incident/grouping/context), `@clinic/api` E2E (`6/6`), and Portfolio Playwright Chromium (`27/27`).
- **Not run**: Layer 3 paid real-model evaluation (`RUN_REAL_MODEL_EVAL !== "true"`), Layer 4 live Meta/WhatsApp delivery, remote merge/push, and production deployment. See [BOOKING_LIFECYCLE_AND_AI_BEHAVIOUR_EVALUATION.md](BOOKING_LIFECYCLE_AND_AI_BEHAVIOUR_EVALUATION.md).

## Final engineering audit — 28 November 2026

29 November continuation: M02 local workspace verification passed formatting,
lint (16 tasks), typecheck (18), units (14; API 985 executed tests), build (9),
398 API plus 16 database PostgreSQL integration tests, six API E2E checks,
19 Portfolio Chromium journeys, 55 standalone checks and both Compose
validations. Cache use, failed baseline runs, minimal lint repairs and corrected
fixture provenance are disclosed in the persistent report. Hosted CI still has
failed jobs without steps/logs; real models/Meta and full release acceptance
remain BLOCKED. Paid calls were explicitly declined. M03 is next.

M03 continuation: an actual same-provider-second history omission in V2 is fixed
without changing action authorization. The exact original four-message sequence
and Hindi/Hinglish follow-ups now pass signed ingress, engine-selection,
context/workflow, dispatch and delivery-receipt checks under fixture providers.
The full affected integration suites passed 98 tests; API units passed 985.
These results do not prove deployed behavior or real-model semantic accuracy.
See the persistent progress report and `FINAL_AI_ARCHITECTURE_AUDIT.md` for the
trace, failed baseline evidence and remaining chronology/booking/privacy risks.

M04 continuation: a reproduced unshown-slot confirmation defect is fixed through
server-rendered and independently verified exact offer metadata. Only acknowledged
visible choices can enter later booking context. Current affected PostgreSQL
integration passed 106 tests, including queued/failed/uncertain/forged choices
and pre-dispatch tampering. Full API units passed 993. Broader multi-mutation,
post-mutation recovery, migration/rollback and live-model acceptance remain open.
Production remains BLOCKED; see `FINAL_BUG_REPORT.md` and the progress report.

Milestone progress and current failures are tracked in
[FINAL_ENGINEERING_AUDIT_PROGRESS.md](FINAL_ENGINEERING_AUDIT_PROGRESS.md).
M01 (`ef3ee89`) fixes a reproduced per-language false-rejection gap in the offline
release gate: 53 standalone P3 checks pass. M02 repairs an unescaped apostrophe
that prevented API compilation. API build/typecheck, strict changed-file lint,
985 API units, 31 PostgreSQL model-runtime integration tests and six API E2E
checks pass. Whole-workspace formatting drift and broader acceptance remain open.
Test verdict fixtures are not live conversational acceptance.

## V2 memory, objective, erasure, owner memory API & Portfolio PII purge — 2026-11-26

- Integrated V2 memory and objective actions (`CREATE_INQUIRY`, `UPDATE_INQUIRY`, `RECORD_MEMORY`, `CORRECT_MEMORY`, `ERASE_MEMORY`, `ERASE_CONTACT_MEMORY`, `REQUEST_OWNER`) into `PortfolioTurnModelService`, `PortfolioTurnProcessorService`, and `PortfolioFrozenReplyService`, including `REQUEST_OWNER` handoff (`HUMAN` / `OWNER_REQUESTED`) with `allowPendingHandoff` propagated through `lockTurnLane`, `ContextBuilder`, and `ObjectiveHistorySearch.searchInTransaction`.
- Fixed `buildResult` in `turn-memory-objective-actions.ts` to normalize `memoryActionResultSchema` payload key ordering before computing `evidenceId` so `validateMemoryActionResults` matches consistently across multi-field results.
- Added owner-only Contact Memory HTTP endpoints (`GET/PATCH/DELETE /api/v1/business/current/contacts/:contactId/memory`) in `PortfolioContactMemoryController` and `PortfolioContactMemoryService` with optimistic revision/epoch locking, `Patient.name` / `PortfolioInquiry.customerName` sync, and audit logging.
- Extended `record-deletion` (`deletion-query.ts`, `deletion-mutations.ts`) to count active `PortfolioMeeting` blockers and purge Portfolio PII tables (`PortfolioObjectiveEvidence`, `CustomerMemoryFact`, `CustomerMemoryTombstone`, `ResponseObligation`, `PortfolioInquiry`, `PortfolioMeeting`, `PortfolioTurnAdmission`, `PortfolioAiReplyAttempt`) without FK orphans.
- Verified on local PostgreSQL/Redis (`DATABASE_URL` + `REDIS_URL`): `pnpm format:check`, `pnpm lint`, `pnpm typecheck` (`18/18` tasks), `pnpm --filter @clinic/admin exec tsc --noEmit -p e2e/tsconfig.fixtures.json`, `pnpm test` (`@clinic/api` 84 files / 875 tests, `@clinic/admin` 54 files / 234 tests, plus shared packages), `pnpm build` (`9/9` packages), `node --test infra/scripts/p3/*.test.mjs` (`32/32`), `@clinic/database` integration (`4/4` files, `16/16` tests), `@clinic/api` integration (`43/43` files, `376/376` tests), `@clinic/api` E2E (`1/1` file, `6/6` tests), Portfolio Playwright Chromium (`21/21`), and Admin Playwright Chromium (`103` passed, `18` portfolio-mode skipped, `1` transient `drawer-appearance.spec.ts` warmup timeout that passed `3/3` on isolated rerun). Live Meta/OpenRouter acceptance, PostgreSQL RLS policies, V2 AI preview parity, Admin UI contact-memory controls, and P-008 remain pending.

## Optional customer-quote evidence filtering

- Production `0db1b67` reported `generation/customer_quote_not_in_message` for a pricing question. The rejected draft/quote was not logged, so its exact historical text is unknown. Inspection confirmed that any invalid optional customer quote vetoed the entire answer even when the answer could be independently grounded in published business facts.
- Customer quotes now become usable evidence only after exact current-message source validation. Invalid/paraphrased/stale quotes are discarded, never repaired or promoted to facts, and valid duplicates are removed. Numeric/link grounding still runs against published evidence and retained exact quotes only; independent verification receives no discarded evidence. Required request coverage, business citations, booking authorization and owner-review rules remain unchanged.
- Regressions exercise a grounded pricing answer with irrelevant old-message evidence, a verifier-rejected answer after filtering, a valid customer budget mixed with invalid/duplicate quotes, and rejection of an invented budget. Signed-webhook delivery also includes an irrelevant quote with verified clarification and source-linked owner case. No industry-specific responses, model calls, retries, dependency or migration was added. This is a generic correction for optional evidence handling, not a guarantee that arbitrary unsupported questions receive an automated factual answer. Live provider/WhatsApp retesting remains pending.
- The same advisory-metadata principle applies to compiled intent hints: unknown IDs are discarded and known duplicates collapsed. These hints do not authorize a reply or any action. Required fact IDs, source-linked request coverage and independent verification remain strict. The corrected verifier payload is tested with invalid quotes and fabricated duplicate hints while retaining both acceptance and rejection verdict behavior.
- Final validation passed: 794 API unit tests, all 301 PostgreSQL integration tests across 37 files, six API E2E tests, two Chromium owner/AI journeys, API lint/typecheck/build and scoped formatting/diff checks. Browser-generated type references were restored. Added a syntax-checked candidate-only synthetic fault-injection probe: two grounded replies must survive invalid optional metadata, while a forged numerical price must stay blocked. Its real-provider execution remains pending. Earlier partial/intermediate runs are not final-head verification.
- Initial real-provider candidate probe on application image `996f6dc` passed the forged-price rejection, but both positive cases returned `transport_error` before injection. Their failures therefore do not establish whether the application correction accepts grounded answers. Probe diagnostics now distinguish network, response JSON, generated JSON and injection phases; probe parsing failures return the original response to the application rather than masquerading as transport failures. Two offline diagnostic regression tests pass, including safe error-code logging and preventing uninjected failures from counting as a successful negative case. Application code is unchanged by this diagnostic-only update; successful positive live validation remains pending.

## Meeting-offer acceptance routing correction

- The owner supplied a delivered project receipt/meeting offer followed by `Yes please request a meeting` and a generic owner-contact policy response. Inspection found that this explicit affirmative command matched neither the pending-offer recognizer nor the standalone natural-booking grammar. This could fall through to business Q&A instead of the validated intake. The screenshot alone does not establish the tenant's actual calendar policy or whether all earlier details were saved.
- Explicit request/book/schedule commands now tolerate a narrow leading affirmation. Pending-offer handling reuses the same guarded booking grammar; bare affirmative responses remain meaningful only with a persisted, unexpired offer. Existing negation, cancellation, rescheduling and compound-question guards remain. The change does not create an appointment or bypass calendar policy.
- Workflow generation now explicitly preserves the canonical next intake step without appending unrelated project questions or replacing that step with an owner-contact redirect. The actual case persistence, remembered customer facts and transactionally validated workflow still own the action. Added exact-phrase, alternative-command and negative regressions plus a signed-webhook offer/acceptance journey asserting preserved company/project memory, duplicate-safe delivery and no meeting creation at intake.
- Live real-provider/WhatsApp validation of the correction remains pending. The separate synthetic model comparisons established 10/10 verifier cases and 5/5 deployed-function pipeline cases with `gpt-4.1-mini`; they did not test this newly corrected routing or prove all chat flows complete.
- Passed all 792 API unit tests, all 301 PostgreSQL integration tests across 37 files, six API E2E tests, API lint/typecheck/build and scoped formatting/diff checks. Added a syntax-checked, bounded candidate-image probe for explicit acceptance routing and three canonical next-field prompts against a competing owner-contact policy. Its real-provider execution remains pending. No admin code, dependency or migration changed.

## Captured-provider clarification metadata reconciliation

- The owner ran the actual deployed OpenRouter integration against three synthetic service profiles. Website, tailoring and garden-design generations all asked valid customer-requirement questions but also returned the same customer request as `missingTopics` with `ownerFollowUpRequired=true`. Each independent verifier returned `missing_request`. This establishes a reproducible generation/verification contract mismatch rather than a transport or deployment failure.
- Outside workflow replies, an incomplete reply's missing topic is classified as a customer clarification only when its normalized source span exactly matches coverage entries that are unambiguously NEEDS_CLARIFICATION. Conflicting owner-required coverage is not reconciled. Source checks, independent reply verification and owner-review obligation remain enforced. No industry-specific routing, generated text substitution, extra model call, retry, migration or dependency was added.
- The verifier now receives the reconciled clarification topics and explicit guidance that a relevant customer-requirement question addresses such a request even if an owner case is also saved. Actual missing business facts still require an appropriate owner-confirmation response. Captured synthetic outputs are regression fixtures, not tenant business facts. The signed-webhook delivery test also exercises the contradictory clarification metadata and requires a saved owner case before one verified send.
- Live acceptance with the corrected verifier input remains pending; deterministic regression results do not prove real-provider quality or completion of P-008.
- Passed API lint/typecheck/build, all 783 API unit tests, all 300 PostgreSQL integration tests across 37 files, six API E2E tests and scoped formatting/diff checks. The unit tests inspect the corrected verifier payload for all three captured synthetic generations and retain rejection of an unsupported reply after reconciliation. No admin implementation changed.

## Deep Inspector branch validation corrections

- Reviewed `codex/whatsapp-deep-inspector-20261122@d51480a` after executing its checks. Corrected strict optional welcome-text typing, bounded edit-distance array access, a redundant payload check and unsafe test matcher/number formatting. Applied the repository formatter to the branch's changed files. No owner facts, response templates, dependencies or migrations were added.
- The four failing AI unit fixtures and two repeatable outbound integration failures omitted the branch's required compound-request coverage. Fixtures now provide exact per-request fact/customer-context attribution, including a fresh repeat's model response and the planner's identity/business/booking clauses. The production omission guard remains enforced. Long-message coverage now tests a transport-sized request within the 24-segment limit while retaining the independent over-limit rejection tests.
- Final verification passed: repository formatting; workspace lint, typecheck and production builds; all 779 API and 234 admin unit tests plus contracts/shared suites; all 300 API PostgreSQL integration tests across 37 files; six API E2E tests; and four Chromium owner/AI/assistant-preview journeys including desktop/mobile preview. All 62 outbound integration tests also passed separately. Initial overloaded runs included an admin unit timeout and a desktop browser timeout; their lower-load complete-suite/journey reruns passed. The original failed checks and intermediate test typing/lint corrections are not passing evidence. Generated browser type references were restored.
- No migration, production database, Meta send or local live-provider credential was used. These corrections resolve the executed branch checks; hosted CI, real OpenRouter/Meta behavior and the audit's explicitly unresolved product/workflow risks remain unverified. P-008/full live V1 acceptance remain incomplete.

Updated 2026-11-21 for production coverage-rejection diagnostics.

## Dynamic clarification and verifier contract review — 2026-11-21

- Reviewed the repeated production failures through `08179bd`, including the latest `verification/unsupported_reply`. That event proves independent verification rejected the proposed reply; it does not establish the exact unsupported claim or a false positive. Local tests use deterministic provider responses, and no local live provider credential is configured.
- Corrected a generic contract inconsistency: incomplete requirements clarifications that cite published services no longer require invented missing-business topics or an owner handoff just because the model marked completion false. Every request must still be source covered as NEEDS_CLARIFICATION, with no missing topic or owner commitment; citations, numeric/link checks and independent verification remain required. Source-free clarification likewise remains verifier-gated regardless of its advisory completion flag. Workflows cannot use this exception.
- Clarified the verifier's server-owned owner-case guarantee: a pending-confirmation statement is supported by the transaction that saves the case before send, but does not authorize response deadlines, personal promises, prices or completed actions. Verification now requests a bounded reason enum and rejects inconsistent verdicts or unknown reason values without logging model/customer text. Older boolean-only responses remain parseable for compatibility. No extra model call, retry, migration or canned response was added.
- Added dynamic tailoring/garden examples and rejected-verdict/privacy regressions. Recovery continues to use an owner-authored fallback after saving the owner case; without one, rejected content stays unsent. Therefore this review does not guarantee a reply to every message or complete live reliability. Live Meta/OpenRouter acceptance remains incomplete.
- Passed 742 API unit tests, all 300 PostgreSQL integration tests across 37 files, six API E2E tests, API lint/typecheck/build, scoped formatting/diff checks and two Chromium assistant/owner journeys. The first browser run used the wrong workspace mode and skipped both tests; the corrected portfolio-mode run passed both. Browser-generated type-reference changes were restored. Live-provider acceptance remains unverified.

## Short-request missing-topic source constraint — 2026-11-21

- Production `7d987c9` rejected a fresh website request with `generation/missing_topic_not_in_message`. The coverage excerpt was constrained, but unresolved-topic generation remained free text. This mismatch allowed paraphrased or historical topics that the current-message source check correctly rejected.
- For short single requests, both coverage excerpts and missing topics now use the same sanitized current-question enum in the provider schema. Missing topics may be empty or contain that exact request once. Instructions explicitly prohibit paraphrasing or copying historical topics into that field. Compound requests retain their existing per-clause handling; post-generation source validation, owner-review derivation and independent verification remain required.
- Regression assertions inspect both provider schema fields for the two observed website phrasings. Existing tests cover invented topics, unsupported verifier verdicts and the two-turn website/Amazon conversation. This is a bounded correction for the reported failure; it does not establish full live chat reliability. No migration, dependency, extra model call or retry was added. Live Meta/OpenRouter acceptance remains pending.
- Passed 736 API unit tests, all 300 PostgreSQL integration tests across 37 files, six API E2E tests, API lint/typecheck/build and scoped formatting/diff checks. No admin implementation changed. These are deterministic local checks; real-provider output quality and full live acceptance remain unverified.

## Missing-topic owner-review reconciliation — 2026-11-21

- Production release `7456e1a` delivered the initial website reply, but rejected the next `I want website like amazon` turn with `generation/missing_topics_without_owner_review`. The separately logged `lead_verification/unsupported_extraction` concerns lead analysis and is not the outbound reply's rejection reason.
- Owner review is now derived server-side whenever validated generation output contains missing topics. A false or omitted advisory model flag cannot disable this obligation. Topics must still be source quoted, completion/citations/number/link checks still apply, and independent verification must approve the actual reply with the reconciled flag. The existing locked transaction saves the owner case and pending topics before delivery; it neither confirms a booking nor changes owner takeover authorization.
- A PostgreSQL signed-webhook two-turn regression covers website clarification followed by the exact Amazon-style requirement with a false flag. It verifies prior assistant context reaches both model calls, the verifier receives the required owner-review flag, exactly one source-linked case is saved, two distinct replies are sent once despite duplicate dispatch, BOT remains available and no meeting is created. Unit cases retain rejection for invented topic quotes and an unsupported verifier verdict. No new model call, retry, migration, dependency or canned reply was added. Live Meta/OpenRouter acceptance remains pending.
- Verification: 736 unit tests and six API E2E tests passed; API lint/typecheck/build and formatting/diff checks passed after correcting test request-body typing. The full PostgreSQL run passed 299 of 300 tests; the new context test initially failed in the shared fixture because older timestamp journeys displaced its first reply from the history window. After isolating that test's history, all 62 outbound integration tests passed together (the other 238 tests had passed in the full run). The earlier two legacy unit expectations were updated to require the newly server-derived owner-review flag; those failed runs are not passing evidence. No admin implementation changed. Production release and a fresh two-turn live test are still required; P-008/full V1 remain incomplete.

## Short-request source coverage constraint — 2026-11-21

- Fresh production evidence on `4089f24` identifies `generation/customer_request_not_covered` for `I am looking for website`. The model's historical excerpt was not recorded, so paraphrasing is a plausible mechanism rather than an established historical output.
- For short requests without independent clause separators, generation now constrains `requestCoverage.excerpt` to the exact current sanitized question through a JSON-schema enum and explicit input/instructions. This prevents a schema-compliant provider from paraphrasing the source excerpt, including inserting an article. Long/compound requests retain per-clause coverage. Existing post-generation source checks, citation checks, independent verification, owner review, duplicate delivery protection and booking transactions remain required.
- Tests cover both website phrasings, the exact provider schema/input, preserved compound-request validation, and signed-webhook duplicate-safe delivery with the latest no-article phrasing. This adds no model call, retry, migration or dependency. Live Meta/OpenRouter acceptance remains pending; this correction does not establish that all AI failure paths are resolved.
- Passed formatting/diff checks, API lint/typecheck/build, all 733 unit tests, all 299 PostgreSQL integration tests across 37 files and six API E2E tests. After the final test typing/formatting corrections, all 92 OpenRouter unit tests and the three targeted signed website-delivery scenarios passed again. The first lint run failed on unsafe test JSON typing and is not passing evidence. No admin implementation changed; live deployment/retest remains pending.

## Production coverage rejection investigation — 2026-11-21

- The owner confirmed release `15ed6eb` is deployed. A fresh website request still failed with `invalid_evidence`; the worker reported `generation/coverage_quote_or_reference`. This establishes a pre-verifier coverage rejection, but the historical event combines four predicates and cannot identify which one failed.
- Split that event into `coverage_quote_not_in_message`, `coverage_fact_not_in_top_level`, `coverage_answered_without_fact` and `coverage_owner_review_not_requested`. Validation, evidence requirements and send authorization are unchanged. Four regression cases confirm each failure stops before verification and emits its specific reason without customer text.
- Passed scoped formatting, API lint/typecheck/build, all 732 API unit tests, all 299 API PostgreSQL integration tests across 37 files in the dedicated test database, and six API E2E tests. No admin/browser behavior, migration or dependency changed. Deployment and a fresh live diagnostic result are required before a corrective behavior change can be justified. This diagnostic change does not resolve or prove resolution of the production reply failure; P-008/live acceptance remain incomplete.

## Website requirement validation and diagnostics — 2026-11-20

- Production evidence supplied by the owner showed successful provider responses followed by `invalid_evidence`/`generation_unusable`; the intent catalog had completed with eight entries. The original model response was not recorded, so the exact cause of those historical live failures is not established.
- Reproduced and corrected two concrete local failures: a new customer's `I am looking for a website` was parsed as a name and replaced by MENU, and a source-free requirements clarification was rejected before independent verification. Activity phrases now remain requests. Clarification is permitted only outside booking workflows, with complete source-quoted NEEDS_CLARIFICATION coverage, no factual citations, no owner commitment and a successful independent verifier. Existing numeric/link grounding, missing-request, owner-review and transactional booking checks remain enforced.
- Added bounded warning-level diagnostics for schema/evidence/coverage/completion/verifier rejection and provider HTTP/envelope/JSON failures. Diagnostics omit prompts, generated replies, credentials and unrecognized field names. Lead-analysis verifier failures now retain `verification_rejected`/`verification_unusable` rather than being overwritten as generation failure; index compilation distinguishes budget rejection from invalid source batches in logs.
- Regression coverage includes exact website phrasing, preserving an unknown customer name, duplicate-safe verified delivery, rejected claims and unsupported prices routing to a saved owner case, no appointment creation, lead verification outcome accuracy and diagnostic privacy/truncation. Passed repository formatting, API lint/typecheck/build, all 728 API unit tests, a fresh dedicated PostgreSQL/Redis run of all 299 API integration tests across 37 files plus 13 database tests, six API E2E tests and four Chromium owner/assistant journeys including mobile. The initial clarification regression and first new-worker run failed before correction; those runs are not passing evidence.
- No new dependency, migration, automatic retry, token allowance increase or model change. This is a locally reproduced correction and diagnostic improvement, not proof that every production rejection is resolved. Hosted CI and a fresh real WhatsApp/OpenRouter retest remain pending; P-008/full live V1 acceptance remain incomplete.

## Dynamic multi-intent engine review — 2026-11-20

- Reviewed `codex/dynamic-multi-intent-engine-20261120@bbd708e` against `main@ff9384e`. Owner-published instructions join the existing profile/FAQ knowledge. A durable, bounded and metered index worker compiles source-linked retrieval metadata; published facts and transactional booking remain authoritative. Verified partial answers persist exact unresolved topics in Inbox before delivery.
- Fixed two syntax errors, formatting/lint/type errors and obsolete provider/preview fixtures. Preserved explicit contextual-planner rollout enablement to match production Compose. Corrected the preview textarea's accessible label after typing, verified desktop/mobile publication, and kept media owner review from automatically switching BOT into HUMAN or destroying an active intake.
- Added real PostgreSQL tests for atomic claims across two index workers, resumable catalog publication, source edits invalidating an in-flight compilation, actual per-call token reservations/usage, and a media case followed by a usable booking request. Updated outage journeys to require a configured owner-authored fallback or no send; internal booking drafts and the shipped fallback are not customer delivery authorization.
- Passed frozen dependency installation, Prisma generation, repository formatting, workspace unit tests (712 API, 234 admin, 158 contracts and shared-package suites), workspace lint/typecheck/build, six API E2E tests and four Chromium assistant/owner journeys including mobile. A fresh dedicated PostgreSQL/Redis run applied all 57 migrations and passed all 294 API integration tests across 37 files plus 13 database tests. The final separate outbound run passed all 58 tests, including the new index-claim/source-edit and media-continuation journeys. Failed syntax, obsolete-fixture, accessibility and lint runs are not passing evidence.
- Two additive migrations introduce instructions/catalog metadata, the durable index outbox and per-call token reservation storage. Apply migrations before starting the new application images. No original-clinic checkout or production data was changed. Deployment, exact-head hosted CI and live Meta/OpenRouter acceptance remain unverified; P-008/full live V1 acceptance remains incomplete.

## Conversation orchestrator V2 review — 2026-11-19

- Reviewed `feat/conversation-orchestrator-v2@75a5437` against `main@7b32c29`. The branch adds persisted meeting offers, compound customer-fact separation, advisory multi-action plans, bounded published core facts for multilingual questions and durable fallback recovery commands. Existing signed webhook, tenant-scoped inquiry and transactional booking paths retain authority.
- Corrected stale offers surviving unrelated questions, first-contact meeting/owner replies being classified as exact greetings, and cancellation/rescheduling phrases accepting an offer. Added duplicate-worker PostgreSQL journeys for offer acceptance/decline/topic changes/cancellation and repeated provider failures. Preserved explicit planner rollout enablement (`PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED=true`) to match production Compose and the outstanding live pilot gate.
- Passed all 663 API unit tests, API lint/typecheck/build, repository formatting, six API E2E tests and four Chromium owner/assistant journeys (including mobile). The dedicated outbound rerun passed all 55 tests, including persisted offer decisions, duplicate processing, original message provenance, provider failure recovery and enabled planner usage outside transaction locks.
- A fresh dedicated PostgreSQL/Redis run passed all 291 API integration tests across 37 files and all 13 database tests after applying the existing 55 migrations. Earlier review runs exposed a stale-offer unit regression, formatting/lint violations, unexpected model calls when the planner default changed, and an outdated exact-fallback assertion after recovery commands were added. Corrected those issues; failed runs are not passing evidence.
- No dependency or migration was added. Deployment, current-head hosted CI and live Meta/OpenRouter acceptance remain unverified; P-008 and full live V1 acceptance remain incomplete.

## DMT conversation repair review — 2026-11-19

- Reviewed `codex/conversation-repair-dmt-20261119@855db83` against `main@64b7eee`. The branch records explicitly supplied company/project details with message provenance, skips repeated company questions, clarifies contradictory times, closes courtesy messages and combines booking intake with a published location response.
- Fixed adjacent-colon fact extraction, punctuation in booking requests and time descriptions, replayed-question provenance, foreign/disabled planner signals and courtesy handling during name collection. Combined introduction/address replies use the canonical workflow worker; no model receives booking mutation authority.
- Added PostgreSQL journeys for first-contact booking/location delivery with duplicate dispatch and the complete DMT project/name/time/purpose/courtesy sequence with AI disabled. The latter verifies exactly one final request, original company provenance and no automatic appointment.
- Passed all 637 API unit tests, API lint/typecheck/build, repository formatting, six API E2E tests and four Chromium owner/assistant journeys. A fresh dedicated PostgreSQL/Redis run passed all 286 API integration tests across 37 files (including 50 outbound tests) and 13 database tests after applying the existing 55 migrations. Failed/interrupted review runs and corrected expectations are documented in `DMT_WHATSAPP_CONVERSATION_REPAIR_2026-11-19.md`.
- No dependency or schema migration was added. Deployment, current-head hosted CI and live Meta/OpenRouter acceptance remain unverified; the optional planner remains disabled by default and P-008/full live V1 acceptance remains incomplete.

## Contextual orchestration review — 2026-11-19

- Reviewed `codex/contextual-agent-orchestration-20261119` at `e7a93f9` against `main@a0d6cf2`. The optional planner proposes schema-validated intents and customer-sourced memory outside webhook transactions; existing transactional booking/inquiry services retain all mutation authority. Owner-contact and ungrounded questions create durable cases while BOT remains available; actual staff takeover still suppresses automation. Product scope now distinguishes these actions explicitly.
- Corrected compile/lint/format failures and invalid/outdated test fixtures. Plan snapshots now include the latest prior inbound source and automation revision, so tied Meta timestamps and takeover/resume cannot reuse stale plans. Revalidate automation entitlement under the transaction lock, exclude expired/deleted/disconnected records from optional preplanning, redact remembered contact values and formatted/Unicode phone numbers, and use only sent outbound messages as bot context. ISO meeting dates remain intact.
- Explicit customer name/company corrections replace remembered values with current-source provenance. Bound extracted names to workflow limits; recognize punctuation after meeting times; invalid/past/ambiguous time corrections require clarification rather than being saved as the meeting purpose. Paid daily/burst/concurrency defaults remain unchanged. Production Compose now forwards `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED`, default **false**, and was validated with both flag values.
- Passed frozen install, Prisma generation, repository formatting, API lint/typecheck/build, all 603 API unit tests, six API E2E tests and four Chromium owner/assistant-preview journeys (including mobile). A fresh dedicated PostgreSQL/Redis run passed all 284 API integration tests across 37 files and 13 database tests after applying the existing 55 migrations. The final focused outbound run passed all 48 tests, including enabled planning outside locks, recorded usage, sourced meeting progression, duplicate processing and stale tenant/source/revision rollback.
- Earlier runs exposed genuine callback regression from an overly broad connection-status check, outdated context-cache expectations, a database connection interruption and cascading dirty-fixture failures. The connection gate was limited to optional preplanning; general persisted callback recovery is preserved. Failed runs are not passing evidence. The last memory/correction changes were covered by the 603-test unit run and the separate 48-test outbound rerun.
- Updated the deployment guide to the observed portfolio VPS paths/project and the running container's environment-file label. No new dependency/schema migration, original-clinic checkout modification or live provider call was made. Deployment, hosted CI and a real Meta/OpenRouter pilot remain unverified; the planner stays disabled by default and P-008/full live V1 acceptance remains incomplete.

## Meeting/contact flow review — 2026-11-19

- Reviewed `codex/meeting-contact-flow-20261119` at `54c2186` against `main@7329d63`. Meeting-timing requests now enter a persisted owner-review inquiry when no bookable calendar is published; name/company/preferred time/purpose are captured without creating an appointment. Contact answers use published profile/FAQ facts; greetings do not gate ordinary FAQ answers on customer identity. Saved inquiry receipts retain BOT mode, while explicit owner requests persist HUMAN mode before their acknowledgement.
- Corrected TypeScript/lint/format failures and operational owner-preview recovery. Rejected elapsed same-day preferences and preserved broad time ranges in saved inquiry details. Handoff source checks now require a tenant webhook, resolve tied Meta timestamps by webhook arrival order, and recheck conversation/revision/takeover state under the conversation lock before dispatch.
- Passed frozen installation, Prisma generation, repository formatting, API lint/typecheck/build and all 582 API unit tests. All 278 API integration tests across 37 files plus 13 database integration tests passed using dedicated local PostgreSQL/Redis test configuration after applying the existing 55 migrations. The final 44-test outbound suite passed separately, including two provenance/timestamp cases added after the full run. All six API E2E tests and four Chromium owner/assistant-preview journeys passed, including desktop/mobile preview.
- New database fixtures exercise the full meeting/contact screenshot journey without AI, a single persisted request, duplicate inbound/outbound processing, exact acknowledgement authorization, unsigned-source rejection, stale replies, manual takeover/resume and both directions of tied-timestamp freshness. Earlier failed test/type/lint attempts were corrected and are not passing evidence. No production database, Meta send, dependency or schema migration was introduced.
- Local branch verification is complete. Hosted CI, deployment of matching API/worker images and a real Meta/OpenRouter pilot remain unverified. Owner preview still lacks the complete request-only company/date sequence contract; this documented limit and P-008/live V1 acceptance remain incomplete.

## Leads UI correction — 2026-11-19

- Corrected selected-row/avatar backgrounds that incorrectly used the muted text color, and aligned Leads colors with the existing workspace tokens. Customer names and phone numbers now occupy separate lines; phone numbers stay intact, while long names wrap. Selected controls expose their state to assistive technology and retain visible keyboard focus.
- Kept the desktop details panel below the sticky shell header with a bounded scroll area. On phones, table rows become stacked customer/requirement/status/activity cards, filters stay within the viewport, and detail actions wrap without clipping.
- Local verification passed: admin lint, typecheck, production build and all 234 admin unit tests. The Leads browser journey passed at 390, 1440 and 1882 pixels, including keyboard selection, summary/header geometry, intact phone numbers, sticky-panel clearance, lead editing, error recovery, search and no page overflow. Scoped WCAG A/AA accessibility scans passed at all three widths after correcting the eyebrow text contrast. Desktop/mobile screenshots were visually reviewed.
- Only admin presentation and browser checks changed; API/database behavior is unchanged. This is a local UI correction, with no deployment or new live-product acceptance claim.

## AI orchestration reliability review — 2026-11-19

- Reviewed `codex/ai-orchestration-reliability-20261119` against current `main@2d92dcd`. Validated operational booking/inquiry steps now continue through the existing durable worker when AI is disabled, unconfigured or unavailable; unsupported business Q&A retains grounding and human-review behavior. Follow-up context is limited to three same-tenant/conversation inbound texts within 24 hours, redacted and capped at 240 characters each, and participates in the verified reply cache key.
- Corrected formatting and three unsafe mock assertions found during review. Added PostgreSQL coverage for a missing assistant row and persisted-history exclusion of stale/outbound/other-chat text, ordering, message limits, and contact redaction in both model requests.
- Passed frozen dependency installation, Prisma generation, repository formatting, workspace lint/typecheck, all workspace unit tests (484 API, 234 admin, plus shared-package suites), and workspace production builds. All 272 API PostgreSQL integration tests and 13 database integration tests passed after applying all 55 migrations to a dedicated local test database. All six API E2E tests and two Chromium journeys (`business-ai-replies`, `portfolio-owner-day`) passed.
- The final focused outbound run passed all 36 tests in a separate test database with `--hookTimeout=60000`. Earlier review runs exposed a fixture missing a required field (corrected), a default setup timeout under concurrent load, and a collision from running fixed provider-number fixtures concurrently in one database; those failed attempts are not passing evidence. No production test data or migration was used.
- No schema migration, dependency, webhook entry point, or direct AI booking mutation was added. This is local branch verification; deployment, current-head hosted CI and a real Meta/OpenRouter pilot remain unverified. P-008 and full V1 live acceptance remain incomplete. See `AI_ORCHESTRATION_RELIABILITY_2026-11-19.md` for behavior and pilot steps.

## Booking workflow recovery after verification rejection — 2026-11-18

- The latest screenshot shows `I need appointment`, an AI verification rejection and `AI_FALLBACK` handoff. Code inspection found that even deterministic calendar intake depended on successful AI wording; workflow generation also inherited Q&A instructions forbidding booking-state statements. This repair separates the workflow instructions from those conflicting rules.
- The worker still attempts generated, independently verified wording. If that fails or its budget is exhausted, it delivers the already-persisted server-validated workflow step, using the tenant's configured meeting choices and actual calendar result. It never sends the rejected model text. This is an explicit recovery policy change: operational calendar/form prompts may be rendered directly, while business Q&A remains evidence-verified and cannot invent business facts. Preview uses the same recovery policy. AI-disabled/misconfigured handling is unchanged.
- Recovery retains the transaction lock, tenant/configuration checks, latest inbound source, automation revision, owner takeover, connection and messaging-window checks. It records `PORTFOLIO_WORKFLOW_REPLY_RECOVERED` without logging model text. No additional model retries, schema changes, registration changes or automatic reset of existing owner takeovers.
- Service-interest generation and verification now permit a relevant requirements question when the requested service is supported by published facts. The fixture covers `I want to make website`; real-model language quality still requires live acceptance.
- Regression fixtures exercise `I need appointment` with accepted/rejected verification, unavailable generation and invented prices/confirmation. Each must deliver the validated choices once, preserve `BOT`/`TYPE`, and create no appointment before selection. Local verification: 471 API unit tests, the full 267-test PostgreSQL suite, six API E2E tests and four Chromium desktop/mobile journeys passed. Two additional provider-failure recovery cases were added after the full database run; all 33 tests in the final outbound suite passed separately. API lint, typecheck and build passed; repository formatting passed. No admin implementation changed.
- Deployment and live Meta acceptance are pending. An already-paused chat must be explicitly resumed by its owner; old inbound messages are not replayed by deployment or by resuming automation.

## AI reply reliability after production diagnostics — 2026-11-18

- Supplied production rows show WhatsApp `CONNECTED`, successful verified AI replies, one generation success followed by a verification timeout (`deadline`), and later manual-required failures without matching attempt records. Missing attempt records alone cannot distinguish pre-model retrieval rejection from usage/configuration limits.
- Fixed a reproducible pre-model rejection: questions such as **Ap kya kam karte ho** had no English keyword overlap. When lexical retrieval finds nothing, generation can now select from bounded, non-conflicting, enabled tenant-published facts (14,000 characters; at most 64 complete facts). Lexical retrieval's normal ranking and ambiguity behavior remain unchanged. Generation, citation/number/link checks and independent answer verification still apply. Unrelated questions still require evidence and can be rejected.
- Generation and verification now each receive an independent server-configured deadline, default 12 seconds per call, capped at 12 seconds so combined AI work stays below the 30-second AI reservation window. Production Compose exposes `PORTFOLIO_AI_CALL_TIMEOUT_MS`. No extra retry calls or usage-limit increases were introduced.
- AI timeout, provider, evidence, configuration and budget failures now persist distinct `BUSINESS_AI_*` codes with owner-facing explanations. They no longer instruct owners to reconnect a healthy WhatsApp connection. Timeout/provider/usage-limit failures preserve automatic mode for the next inbound; unsupported business questions still request owner review. Existing human takeover is preserved across deployment.
- Database fixtures cover the exact transliterated question, generation plus verification, one adapter send, duplicate processing, an unverified late response withheld without handoff, and a zero-budget rejection without a provider call. Four Chromium desktop/mobile journeys passed, including the specific AI failure reason and takeover controls. Live real-model quality and provider availability remain unverified; additional non-secret worker configuration was requested to distinguish remaining production causes.
- Local verification passed: 470 API and 234 admin unit tests; all 266 PostgreSQL API integration tests; API/admin lint, typechecking through the API check and admin production build; both production builds; repository formatting. All six API E2E tests also passed. No schema migration or new dependency; optional semantic fallback can spend an AI attempt on questions formerly rejected before a model call, within existing tenant budgets.

## Mishti conversation and booking routing — 2026-11-18

### Follow-up: booking wording and delivery regression

- The production screenshot's **I need a booking with shreemangal** was not covered by the first repair. The narrow matcher omitted the noun **booking** and tenant-name suffixes; the natural-language routing path also unnecessarily required a date. Unknown text could reach Q&A and request a human handoff instead of starting calendar intake.
- `codex/booking-request-routing` uses one date-independent booking-request classifier for menu and natural booking routing. It accepts generic booking/appointment/consultation/slot requests with business or owner suffixes. No production business name or business reply is embedded. Price, cancellation, negation and mixed informational requests retain their separate handling.
- New PostgreSQL delivery coverage starts from that exact message, processes the persisted webhook twice and processes the outbound job twice. It verifies `TYPE` calendar state, source-marked AI workflow generation, one Meta-adapter send, and no meeting creation before customer selection. The same case passes in isolation; preview/live parity and multiple tenant-name variants are covered by unit tests.
- Verified locally: all 465 API unit tests, all 265 PostgreSQL integration tests, six API E2E tests, repository formatting, API lint, typecheck and production build. No admin UI changes; browser journeys were not rerun for this routing-only correction. No schema migration or new dependency.
- A prior Q&A failure may already have changed the affected conversation to `HUMAN`. Deployment deliberately preserves that state. The owner must select **Switch to automatic mode** for an affected chat before testing automation again. No customer record deletion or database state reset is required.
- Local fixture verification does not diagnose the production worker's actual error. Server logs were requested; live Meta/OpenRouter acceptance remains pending.

### Initial repair verification

- Branch: `codex/mishti-conversation-booking`, including the preceding owner Inbox sign-in guidance. Standalone appointment requests now enter the existing calendar flow instead of unrelated business Q&A. Negated requests and cancellation questions do not automatically book appointments.
- First contact introduces Mishti as this business's AI assistant, asks the customer's name and preserves the original request. Names are tenant-scoped, fill unnamed contacts only and are audited. Combined name/request messages, optional initial name skipping, owner handoff and assistant identity questions during booking are covered. Existing booking name/email/purpose intake and overlap checks remain in place.
- Business replies remain sourced from tenant-published facts and the existing structured generation/verification worker. Exact tenant-specific product introductions are the only new direct greeting exception. No new dependency, webhook or database migration; no live phone registrations changed.
- Verified locally: repository formatting; API lint, typecheck and production build; 450 API unit tests; all 264 PostgreSQL integration tests; six API E2E tests; three Chromium journeys for AI settings, platform support and owner reply controls across desktop/mobile layouts. A final 28-test outbound integration rerun also passed after the final name-storage changes. Database tests used the isolated `codex_leads_20261118_test` database.
- Production deployment, hosted CI and real Meta/OpenRouter acceptance remain unverified. The initial repair was subsequently pushed to `main` at `e42bf71` at the owner's request. Online booking still requires a valid published calendar whose mode permits booking; inquiry-only policy is respected. See [behavior, design references and prerequisites](./MISHTI_CONVERSATION_2026-11-18.md).

## Owner Inbox access guidance — 2026-11-18

- The reported read-only Inbox is platform support access. The API intentionally rejects platform-support mutations for business tenants; business owners already have the reply composer through their own authenticated membership.
- Clarified the support banner and added **Sign in as business owner**, which signs out of the platform session and returns to login. It does not impersonate an owner or grant additional permissions.
- Verified owner takeover, reply submission and automatic-mode controls, plus the support sign-out action, in two Chromium browser journeys covering desktop/mobile layouts. All 234 admin unit tests, admin lint, typecheck, production build and changed-file formatting passed. No backend/schema changes; database integration tests were not rerun for this UI-only change. Production deployment and live WhatsApp delivery remain unverified.

## Leads and handoff merge verification — 2026-11-18

The reviewed source is `5e0cfae520deec75ca770533b7663888dd223cfd`, including
the handoff dependency from PR #5, plus the review fixes recorded in PR #6.
The separate WhatsApp Business App coexistence branch is excluded.

Review fixed the strict provider callback type and lint/format failures. Lead
analysis now checks active business/customer state, locks and verifies its lease
before committing results, rejects changed assistant consent/configuration,
and audits generated lead mutations. Owner notes, follow-ups and closed cases
remain protected. The detail view cannot display another customer's evidence or
offer an empty notes editor after a failed detail fetch. Existing messaging
tests were reconciled with the branch's verified AI/template delivery policy;
transient provider errors retain BOT mode while unsupported facts hand off.

Local verification used deterministic providers and a new isolated PostgreSQL
database, never production records:

- Workspace formatting, lint, strict typecheck and production build passed.
  The Portfolio build was explicitly exercised.
- Workspace unit tests passed, including 417 API and 234 admin tests.
- All 13 database and 264 API integration tests passed across the full run and
  targeted reruns after correcting the outdated outbound fixture. Eight new
  PostgreSQL lead tests cover 50-message bursts, simultaneous workers, evidence,
  audit, opt-in, consent changes, deleted customers, lease loss/restart,
  provider errors, closed cases, private notes and HTTP tenant/support isolation.
- Six API E2E tests passed.
- Six Chromium journeys passed, including Leads at 390/1440 px, delayed and failed
  details, notes and follow-up persistence, keyboard interaction, AI settings,
  owner day/booking, platform/billing and read-only support Inbox.

The owner requested the combined lead/handoff merge after local verification.
Live Meta/OpenRouter acceptance and hosted CI are separately tracked in PR #6;
fixture results do not establish a production pilot. Background lead analysis
remains disabled for existing tenants until explicit owner opt-in. P-008 and
complete V1 live acceptance remain incomplete.

## PostgreSQL-only workspace — 2026-11-17

The owner retired the unused Firebase implementation, emulator, and hosting
tooling from this repository. The API and worker use Prisma/PostgreSQL and
Redis. Firebase results below are historical. The release checks are the
PostgreSQL, API, browser, hosted CI, and live provider checks.
The frozen install, workspace unit suite, Portfolio production build,
48 PostgreSQL integration tests, six API E2E tests, and 13 Chromium
journeys passed after removal.

## Messaging audit remediation — 2026-11-17

| Finding       | Implementation and remaining verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M01, M02, M07 | Protected commands and deterministic public information take precedence. Exact published answers skip AI. Form-side questions leave the saved step intact. Slot and meeting numbers are interpreted within the active step. Inquiry details can still contain a question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| M03           | Live replies and preview read the same tenant-scoped public knowledge fields, published FAQs, active meeting types, durations and booking mode. The outbound worker checks the configuration again before authorizing the send. The live calendar remains the authority for availability.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| M04           | Only submitting the guided inquiry form creates or updates a lead from WhatsApp. Ordinary messages remain in Conversations. Existing inquiry records are preserved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| M05           | Handoffs use the durable Inbox queue, a reason visible in the thread and audit, a customer-facing reply expectation and manual return to bot. The reason survives takeover and clears when the bot resumes. Older handoffs may have no recorded reason. The first owner reply acknowledges an unclaimed handoff in the same transaction. The Needs reply view orders open, unclaimed handoffs from oldest to newest and shows the elapsed wait in the queue and thread. Owners can set an optional response target. Each new automated handoff gets a fixed due time and Inbox marks targets that pass before the owner claims the chat or queues a reply. Signed-in owners see an alert outside Inbox while the queue has an unclaimed handoff. The alert opens Needs reply directly and refreshes every 30 seconds while visible. Owners can opt into email alerts at their verified address. The worker retries current unclaimed handoffs with the same delivery key for up to an hour and records provider acceptance. Live email delivery is pending.                             |
| M06           | A disconnected or expired-token automation reply records a failed delivery that requires owner action. Inbox shows recovery instructions. Reconnection does not replay a prior automated reply. The owner can send a current reply within the existing WhatsApp window.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| M08           | English, Hindi and Hinglish booking preferences use deterministic parsing in the business timezone. Ambiguous dates or times require clarification. Selecting a numbered live slot remains a separate action. Language coverage is limited to supported expressions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| M09           | Preview and live use the same entry routing and fallback text, including short greetings and numbered choices. Preview reports intent, handoff and the matched FAQ or verified model evidence. MY BOOKINGS shows the exact live empty-list reply for a simulated customer with no bookings. The reply tester follows the guided inquiry across name, topic and details, including validation and side questions. It uses the live form decisions and creates no inquiry. Booking preview follows the meeting type, date and slot selection using the tenant calendar and live prompts. It continues through name, email and reason using live validation, then rechecks availability and labels the confirmation or approval message as simulated. Preview retains only booking stage and slot context between turns. An opt-in sample meeting exercises the list, cancellation and rescheduling prompts without reading customer records or changing a reservation. Preview shows calendar availability during rescheduling and hands off when the booking policy requires owner help. |
| M10, M11      | Retrieval weights rare terms, prioritizes coverage across topics, and uses multilingual aliases and unambiguous title-typo correction. It omits conflicting equivalent FAQ titles and bounds the evidence sent. The reply guard checks Devanagari numbers, full links and email addresses against cited evidence. Numeric commas are removed only for valid Western or Indian thousands grouping. It strips Unicode phone numbers from model questions. Paid attempts retain generation and verification durations and outcomes, plus the final reply decision. Late output is discarded under the shared eight-second deadline. The verification call remains required. Owner-authored quality and production latency benchmarks are pending.                                                                                                                                                                                                                                                                                                                                          |
| M12           | PostgreSQL reserves paid reply attempts per business, with per-conversation burst and in-flight limits. Active business plans can set a daily attempt allowance within the deployment ceiling. The worker reserves a paid attempt only after retrieval finds relevant evidence and records provider-reported tokens, costs and usage coverage. Queued replies already superseded at screening use neither an attempt nor a provider call, including tied inbound timestamps. Active plans can also limit completion tokens over a rolling 24 hours. The worker reserves up to 460 output tokens before calling the provider. Fully metered attempts settle to reported usage. In-flight and incompletely metered attempts retain the reserve. A five-minute per-worker cache reuses verified replies to identical questions in the same conversation with matching evidence, assistant version and model. Cache hits still pass the final freshness and send checks. Prompt-token limits, currency caps and live invoice reconciliation remain open.                                    |
| M13           | Live OpenRouter provider retention, model quality and Meta acceptance remain unverified. Local tests simulate providers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M14           | The final AI send authorization occurs under the conversation lock. A newer committed inbound, owner takeover or manual bot restart suppresses reauthorization. Queued replies remain stale after takeover followed by resume. The send compares the saved knowledge itself, including edits with an unchanged timestamp. The worker keeps the original source through known rejections. A provider request already in flight may complete after takeover.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| M15           | Business delivery errors use business wording and show a recovery action in Inbox. The profile browser suite covers 320, 390, 768 and 1440 px. The draft UI changes are reconciled locally. Full product copy verification remains open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Both cited GitHub Actions runs still report failed jobs with no recorded
steps. The audit branch starts from `main` and includes PR #4's draft head.
The local merge resolved the billing end-date label and Inbox recovery copy.
Admin typecheck, 13 dashboard and calendar unit tests, and three Chromium
dashboard, billing and handoff journeys passed against the merged code.
Current-head GitHub Actions and a real pilot remain release gates.

Local verification used a disposable PostgreSQL database and provider
fixtures. Frozen install, formatting, lint, typecheck, workspace unit tests
and production build passed. All 46 migrations applied. Integration passed 250 API and 13
database tests with PostgreSQL and Redis. The 24 outbound and live-event
tests also passed on the final delivery changes. The API E2E suite passed
6 tests, the Firebase Auth/Firestore compatibility suite passed 28 with
JDK 21, and 13 Chromium journeys passed against the production Admin build.
The Chromium journeys used API fixtures and checked the business profile at
all four widths above.

The follow-up applied an additive migration for a total of 47 migrations.
The outbound integration suite exercises different plan allowances, an expired
subscription, concurrent reservations, and durable usage from both OpenRouter
calls with fixture responses. The reconciled branch passed 251 API and 13 database integration tests on disposable
PostgreSQL and Redis, and 13 fixture-backed Chromium journeys against the
production Admin build. The billing browser journey verifies saving an
allowance. Unassigned businesses use the deployment ceiling. Active tenants
prune metering rows older than 30 days when reserving work.

A fresh database applied all 48 migrations after the conversation revision
change. The 24 outbound integration tests passed, including takeover and resume
before a queued reply started, takeover and resume during generation, removal of
published facts during generation with an identical timestamp, and a Meta send
already in flight when takeover occurred.

The handoff queue follow-up passed nine PostgreSQL integration tests, including
oldest-first pagination and exclusion of claimed, closed and archived-contact
handoffs. Eleven Inbox unit tests and two production Admin Chromium journeys
passed. The handoff journey checks the visible wait on desktop and mobile.

Single-message preview parity was checked with AI enabled and disabled
against live entry routing. The 82 targeted unit tests cover short inputs,
numbered FAQs, supported evidence, fallback, handoff, and an invalid saved
calendar. The 24 outbound integration tests passed with provider fixtures.
Three Chromium settings journeys passed against the production Admin build,
including sending a numbered choice to the preview and displaying its evidence.

The retrieval follow-up uses a 15-question labeled synthetic matrix in English,
Hindi, and Hinglish, plus tests for crowded topics, conflicting evidence,
ambiguous misspellings, invented Devanagari prices and Unicode phone redaction.
The matrix measures retrieval independently of generation. An owner-authored
corpus and live unsupported-answer measurement remain open.

The stage diagnostics migration applied as the 49th migration on a fresh
database. The existing tenant-scoped attempt ledger now supports p50 and p95
queries per stage and separates timeouts, provider rejection, malformed
responses, unsupported evidence and verified replies. The ledger records no
customer text. The 48 targeted unit tests and 24 outbound integration tests
passed. A late verification response produced exactly one owner fallback and
recorded verification as the timed-out stage. Production latency thresholds
require pilot data.

The handoff-reason migration applied as the 50th migration on a fresh
database. The 33 PostgreSQL integration tests passed, covering the AI fallback
reason, preservation when the owner claims a handoff, and clearing on resume.
The 33 Portfolio automation and 11 Inbox unit tests passed. Two production
Admin Chromium journeys passed, including showing the reason on mobile and
clearing it when automatic replies resume.

The response-target migration applied as the 51st migration on a fresh
database. The setting has no default and changes apply to new automated
handoffs. Existing due times remain fixed. The target is internal to Inbox
and does not change the message sent to a customer.
The 33 PostgreSQL integration tests, 44 API unit tests, 12 Inbox unit tests,
and four production Admin Chromium tests passed. Browser coverage includes
saving the target and showing an overdue handoff on desktop and mobile.

Admin moved to Next.js 16.4.6 after the installed version blocked the build
on [GHSA-mfr8-8qww-v76h](https://github.com/advisories/GHSA-mfr8-8qww-v76h).

The completion-token allowance applied as migration 52 on a fresh database.
The 34 PostgreSQL integration tests passed, including concurrent admissions
across two plan allowances, release of unused capacity after fully metered
replies, and expiration of a partially metered reservation after 24 hours.
The allowance applies to queued customer replies. The owner preview has its
own request limit.

The signed-in handoff banner passed the production Chromium journey. The
test starts on Dashboard, follows the banner to Needs reply, verifies the
overdue handoff at desktop and mobile widths, then verifies the banner
clears after the handoff leaves the queue. The 17 Admin Inbox and permission
tests passed.

Owner handoff email applied as migration 53 on a fresh database. PostgreSQL
integration coverage verifies opt-in, one dispatch across concurrent workers,
retry with the original delivery key, and a recorded provider acceptance.
The email contains an Inbox link and no customer details. Live acceptance
still requires a configured mail provider and a verified owner address.

The CI browser job selects all 13 Portfolio Chromium journeys and preserves
their reports separately from the clinic run. All 13 passed locally. Local
formatting, lint, type checks, fixture type checks, and the full unit suite
also passed, along with Docker Compose validation for local and production
configuration. The production dependency audit passed at the high-severity
threshold, with three low and five moderate findings.
All 53 migrations applied on PostgreSQL 18.4. The 13 database integration
tests, 254 API integration tests, and six API E2E tests passed locally.
The local Firebase proof passed 28 emulator tests. The full Firebase Functions
emulator run passed 856 of 857 tests. One booking confirmation test timed out at
20 seconds and passed on its own before and after raising its test timeout
to 45 seconds. The full emulator gate remains open.

## Owner daily plan and appointment intake — 2026-11-16

- The owner Dashboard has a private day planner with dated tasks, optional local
  times, editing, completion, and removal. PostgreSQL scopes tasks to the
  authenticated business and owner. Tasks do not reserve calendar time.
- **Save plan** splits owner-entered notes into editable tasks. When selected,
  OpenRouter organizes the notes with the configured server-side model. The
  service preserves the owner's words and explicit times. Local parsing saves
  tasks when AI is unavailable, its result changes the notes, or AI is disabled.
- If OpenRouter cannot answer, WhatsApp and the draft preview still return an
  unambiguous exact match from enabled FAQs. Unknown or mixed questions keep
  the owner handoff. A rejected AI answer retains its original message reference
  so the worker rechecks whether it is still current before attempting a retry.
- Guided WhatsApp appointment intake validates an email and records a meeting
  reason with the existing booking. The calendar policy controls approval.
  Owners can confirm pending appointments from the Dashboard using the same
  transactional availability and collision checks as the Calendar.
- The owner can open an email draft from the saved address and provide the
  meeting link or location. The app does not send meeting-link email.
- Verified the additive PostgreSQL migration, private task CRUD and tenant
  isolation, concurrent slot confirmation, and the mobile owner journey.
- Local verification covered 249 API and 13 database PostgreSQL integration
  tests, 6 API end-to-end tests, and 8 Chromium portfolio journeys. The
  WhatsApp integration exercised a provider rate limit, an exact published FAQ,
  a mixed question, and a rejected reply followed by owner takeover. Provider
  and browser responses were simulated. Real Meta delivery remains a pilot check.

## OpenRouter business replies — 2026-11-15

- PostgreSQL stores an opt-in per business. Owners manage it in **Settings →
  Questions & replies**. The API and worker receive the key and model through
  their private environment.
- The existing outbound worker resolves unmatched questions after the inbound
  transaction commits. OpenRouter selects published facts. WhatsApp sends the
  corresponding saved text or the fallback, with owner handoff when needed.
  The worker suppresses a pending reply if an owner takes over or a newer
  inbound message arrives.
- Verified the migration on fresh PostgreSQL, 40 webhook and outbound
  integration tests with provider responses stubbed, and the Chromium owner
  settings journey. Live OpenRouter and Meta delivery require configured
  credentials and a pilot conversation.

## Responsive workspace review — 2026-11-15

- Updated the shared Portfolio shell, business directory, plan catalog, billing
  forms and dashboard. Support navigation uses the desktop sidebar and mobile
  More menu, with the active business and read-only status in the banner.
- The production-build Playwright checks exercised business search, plan creation,
  subscription assignment, payment recording, switching businesses, mobile
  support calendar navigation and owner profile editing. The billing layout was
  checked from 320 to 1920 px in Chromium, Firefox and WebKit with deterministic
  API fixtures.
- The clinic Chromium regression run passed 101 cases. Three cases passed on
  rerun after correcting the account-action test and restoring the clinic
  sign-in layout. The local baseline capture and Portfolio-only test were skipped
  in clinic mode.
- Lint, typecheck, unit tests and the production build passed. All 43 PostgreSQL
  migrations applied to a fresh test database. Database integration passed 13
  tests and API integration passed 245 tests.
- Live Meta signup, WhatsApp delivery and registration email remain open for
  provider acceptance.

## Local stabilization — 2026-11-15

- Resolved production build and TypeScript failures in the admin workspace and API test fixtures.
- Fixed lint and formatting failures across the affected portfolio and shared code. The Firebase legacy clinic provisioning path still requires an explicit slug.
- Verified deterministic WhatsApp fallback copy, business directory filtering, stylesheet ownership, and the owner profile journey in its dedicated browser mode.
- Workspace build, lint, typecheck, unit checks and formatting passed. Desktop and mobile Chromium business profile journeys passed with a mocked API.
- All 43 migrations applied to a fresh local PostgreSQL database. Database integration passed 13 tests and API E2E passed 6. API integration originally passed 244 of 245 tests. The remaining legacy patient-portal assertion had hardcoded daylight-saving times; after correcting the expected local times, all 6 tests in that suite passed on rerun.
- Backed up the local preview database, applied the business-commerce migration and rebuilt the API and admin preview. Both endpoints returned HTTP 200.
- P-008 remains open for live Meta delivery and registration email acceptance. Local Docker preview workers remain disabled for live sends.

## Current branch snapshot — 2026-11-10

Branch `feature/portfolio-release-hardening`, based on fetched head
`835a5d9fc44cd86c20119afcb60ceec6ae034d84`. Historical milestones below
record older branch checkpoints and are not acceptance evidence for this branch.

- P-001/P-002: Business shell, profile and explicit owner activation. The new
  additive activation migration preserves previous routing for existing portfolio
  tenants. Tenant-facing legacy controllers reject activated business tenants.
- P-003/P-004: One-owner booking and approval, stable WhatsApp selections,
  current-policy overlap checks, atomic owner rescheduling, FAQ ordering and
  deterministic matching. Business confirmation uses date and time.
- P-005/P-006: Owner dashboard, inbox, agenda and settings. Inquiries have
  status, notes, inbound history and a tenant-scoped link to the source thread.
- P-007: Outbox staging and worker claim are serialized with meeting changes.
  Approval and window checks use the existing outbound path. Replay uses the
  linked message ID and provider evidence controls delivery state. The owner can
  sync and assign Meta-approved utility templates in WhatsApp settings.
- Follow-up in the main D: checkout adds customer booking lookup,
  cancellation and instant rescheduling, owner handoff for approval-mode
  changes, guided inquiry intake, keyset pagination and in-app owner alerts.
  Regression cases are written and execution remains pending.
- Owner onboarding now supports verified self-registration, owner-created
  workspaces, provider provisioning and read-only platform support. Owner Meta
  signup reuses the platform service with tenant authorization. Inbox adds
  approved inquiry follow-up with owner-confirmed consent.
- P-008: Open. Production acceptance still requires live mail and Meta verification. See
  [BUSINESS_RELEASE_CHECKLIST.md](BUSINESS_RELEASE_CHECKLIST.md) for P0/P1
  evidence, unresolved scope, manual approval and deployment gates.

## Local Docker verification — 2026-11-11

Application commit `ef0fc00` built in Docker for the Next.js admin and Nest API.
The local PostgreSQL preview was backed up and Prisma applied
`20261110190000_business_self_signup`. The updated app and API readiness routes
returned HTTP 200. Existing owner sign-in, membership lookup and authenticated
business profile reads passed. Invalid registration returned 400 and unauthenticated
workspace creation returned 401. The preview ran with message workers disabled.

Full automated suites, browser journeys, live email verification and the separate
number Meta pilot remain open on this commit. P-008 remains open.

## Current milestone

P-002 — Business profile foundation. **Implemented and verified locally. Branch-wide CI acceptance remains open.**

- Owners can edit business identity, public contacts, address and time zone in Settings. The responsive editor previews changes, validates fields, preserves drafts after failed saves and supports discard.
- The PostgreSQL API checks tenant membership and owner role for reads and writes. Partial updates and the corresponding audit record commit together. The additive location migration preserves existing profiles.
- Local verification passed for all 36 PostgreSQL migrations, the five-test tenancy API suite, the four-test Firebase business profile emulator suite, and desktop and mobile Chromium profile journeys. The browser journeys use an API fixture. The tenancy suite exercises the actual PostgreSQL-backed API, including concurrent partial saves, staff and foreign-tenant denial, and audit persistence.
- The production dependency audit reports zero high or critical findings. Five moderate and two low findings remain.
- Branch-wide acceptance still requires green repository checks and GitHub Actions on the updated branch. The checkpoints below are historical.

## Owner workspace redesign

- The owner workspace now uses WhatsApp Portfolio branding and four destinations: Today, Inbox, Calendar and Settings. The business profile and WhatsApp connection are the owner-facing settings.
- Today uses the tenant-scoped summary API. Calendar uses the tenant-scoped meetings API and displays owner decision controls for eligible meetings.
- The local Docker preview passed desktop and mobile checks for sign-in, navigation, live overview counts, the calendar empty state, inbox search, unsaved-change confirmation, and profile persistence after reload.
- Booking availability setup and the end-to-end customer WhatsApp booking flow are still open.

## Completed

- [x] P-001 product identity and non-AI scope
- [x] Reviewed the imported Receptionio folder map and reusable infrastructure
- [x] Created dedicated work packages and replaced root-level clinic instructions
- [x] Added shared business-profile input/output contract and validation tests
- [x] Added scoped owner-only business GET/PATCH route and Firebase service with audit
- [x] Added owner-only Business Profile section in Settings
- [x] Added emulator integration test covering persistence, isolation, owner role and HTTP authorization (CI proof still pending)

## In progress

- [ ] Verify P-002 against Firebase emulators and shared API contract in GitHub Actions
- [ ] Format new files, resolve lint/typecheck/build errors and run browser acceptance
- [ ] Expose business information in public deterministic WhatsApp menus (P-004)
- [ ] Simplify the owner workspace and onboarding (P-006)

## Not started

- [ ] P-003: single-owner scheduling and booking modes
- [ ] P-004: complete business-facing WhatsApp menu
- [ ] P-005: structured business inquiries and lead management
- [ ] P-006: four-tab owner workspace, onboarding and responsive E2E
- [ ] P-007: business reminders, handoff, recovery
- [ ] P-008: end-to-end security/reliability/live pilot

## Verification

- Base source: imported code was tested historically in Receptionio; this is **not** a validation of the new product.
- GitHub draft PR: #1.
- Earlier formatting failure was addressed in `76c12ef`; latest CI progressed past formatting to lint.
- The `76c12ef` validation run completed with two blockers: admin strict ESLint errors and one business handoff emulator test failure (`AUTOMATION_REPLY_INVALID`; 856 of 857 tests passed). Browser jobs passed.
- Corrected strict admin event-handler lint rules in `a0badf1` and centralized the business handoff acknowledgement with explicit, hash-checked provider authorization in `8679eaa`–`d57a320`. The subsequent `3a4f366` run failed because `bot-reply.service.ts` contained an unclosed handoff predicate and Prettier flagged two changed files. Fixed the predicate in `8fbe25a` and normalized UI/workflow formatting in `b300405` and `673c524`. Fresh CI/emulator proof is pending; do not mark P-002 complete until green.
- Firebase emulator-proof job passed its initial lint/typecheck/build/unit steps and was running emulator tests; backend integration and browser proof were still pending.
- WhatsApp menu fixture compares against the provider-truncated 24-character label (`bc0f5dd`). Business handoff now shares canonical text with strict reply authorization; integration recheck pending.
- No independent local emulator or browser execution in this run; GitHub Actions is the source of validation evidence.
- Live Meta and production Firebase: not tested. Never show CONNECTED based only on local fixture.

## Latest verification checkpoint

- On `3a4f366`, admin-browser and hosting-browser passed. Main CI failed formatting due to a TypeScript parse error and component formatting; Firebase emulator-proof stopped at lint with the same parse error. The emulator integration suite did not run on that commit.
- Corrective commits `8fbe25a`, `b300405`, and `673c524` require a new CI run. No phase acceptance claimed.

## Next

Finish P-002 verification. Then provision exactly one booking resource per tenant and convert deterministic menu to owner/business language before building the inquiry pipeline.

## Latest run checkpoint (2026-11-10)

- Checked PR head `0edf8f4`: CI `42701042539` failed formatting in `bot-reply.service.ts` and `conversation-workflow.ts`; Firebase `42701042517` failed typecheck because `job.origin.contentHash` was referenced inside a callback without a stable discriminated-union narrowing. Admin and hosting browser jobs passed.
- Fixed callback authorization to compare the already-validated receipt hash in `be89778`, preserving strict matching to the two permitted handoff acknowledgement messages. Normalized the conversation contract import formatting in `202d835`.
- Fresh CI and emulator proof for these corrections is pending. P-002 remains incomplete; do not start P-003 until all required checks pass.

## Verification checkpoint — 2026-11-10 05:16 IST

- PR head `b962970`: Firebase migration spike `42714275715` passed, including emulator-proof and hosting-browser jobs. Main CI `42714275750` failed only at formatting in `apps/firebase-functions/src/whatsapp/conversation-workflow.ts`; admin-browser passed.
- Normalized the business handoff ternary formatting in commit `0dd0376`. Fresh CI and emulator verification on this commit is pending. P-002 remains in progress until the latest head passes all required acceptance checks; P-003 has not started.

## Verification checkpoint — 2026-11-10 06:14 IST

- PR head `01967ab`: Firebase migration spike `42723295069` **passed** both `emulator-proof` and `hosting-browser`; main CI `42723295077` passed `admin-browser`, formatting, lint, typecheck, build and unit tests but **failed** the `pnpm audit --prod --audit-level high` security gate.
- Audit found 10 production dependency advisories (2 low, 5 moderate, 3 high). High-severity packages: `zod` (<4.6.6; patched >=4.6.6), transitive `body-parser` (>=2.0.0 <2.4.0; patched >=2.4.0), and transitive `multer` (>=2.0.0 <2.5.0; patched >=2.5.0). These are dependency/lockfile remediation tasks; do **not** suppress the audit or mark P-002 complete.
- Next: update compatible dependency resolutions and pnpm lockfile, verify `pnpm install --frozen-lockfile`, rerun the audit and all CI/emulator/browser checks, then confirm P-002 contract and owner-isolation acceptance. P-003 remains blocked until proof is green. No deployment or merge.

## P-003 code-first checkpoint — 2026-11-10

- User explicitly requested implementing P-003 code before running tests. Added the single-owner booking-policy Zod contract in `packages/contracts/src/business-booking.ts` and exported it from the contracts package (`927e41d`, `cabe403`). It defines three approval modes, meeting types, seven-day working hours, breaks, closed dates, buffers, and lead-time limits, with validation against overlaps and duplicate IDs.
- This is **contract groundwork only**, not a completed scheduling feature. Booking-policy persistence, owner-only API, transaction-safe single-resource setup, calendar UI, collision/approval behavior, tests, and CI verification remain outstanding.
- P-002 security audit is still unresolved; do not mark P-002 or P-003 complete. No merge, deployment, or AI integration.

## Storage decision — 2026-11-10

- Owner requested PostgreSQL instead of Firebase for new portfolio development. Confirmed the repo already has `apps/api` (NestJS), `packages/database` (Prisma/PostgreSQL) and Docker PostgreSQL infrastructure. Updated the implementation plan in `8216f26`.
- The previously committed P-003 Zod booking-policy contract is database-neutral and remains reusable. **No PostgreSQL booking migration, API, or UI has been implemented or tested yet.** Existing Firebase functionality must remain intact until PostgreSQL replacement is verified.
- P-002 and P-003 remain incomplete. No merge or deployment.

## PostgreSQL code-first progress — 2026-11-10

- Added booking-policy unit test cases (`packages/contracts/src/business-booking.spec.ts`) and an explicit integration/E2E acceptance matrix (`docs/portfolio/POSTGRES_BOOKING_TEST_MATRIX.md`). These tests have **not been run**.
- Added additive Prisma `PortfolioCalendar` (one row per tenant) and `PortfolioMeeting` models, and a PostgreSQL migration using a tenant-scoped foreign key, unique idempotency key, and GiST exclusion constraint preventing overlapping **confirmed** meeting intervals even under concurrent writes. Pending meetings do not reserve confirmed slots.
- Still missing: authenticated NestJS booking endpoints, business policy persistence services, calendar UI, timezone-aware slot generation, booking state transitions and executable PostgreSQL integration/E2E tests. This is partial implementation, not phase acceptance.
- Per user instruction, no CI, Firebase emulator, or PostgreSQL tests were run in this code-first pass. Do not merge or deploy.

## PostgreSQL API code-first checkpoint — 2026-11-10

- Added NestJS `PortfolioBookingModule`, authenticated `GET/PUT /api/v1/business/current/booking-policy`, and `PortfolioBookingService` backed by Prisma/PostgreSQL. The service enforces owner-only writes, ignores caller-selected business identity, validates IANA timezone, locks the clinic row during upsert, and refuses policy replacement with future confirmed portfolio meetings.
- Added unexecuted service unit cases for defaults, non-owner rejection, malformed timezone, identity override, upsert and confirmed-booking protection.
- Still incomplete: meeting creation/approval/rejection/cancellation APIs, timezone-aware slot computation, dashboard calendar UI, PostgreSQL integration/E2E and test execution. Do not claim acceptance; per owner request, CI and tests were not run.

## P-002 PostgreSQL implementation checkpoint — 2026-11-10 09:05 IST

- Checked draft PR #1 at `6f2caa5`. CI run `42748231185` and Firebase migration spike `42748230996` both report failure; individual validation, browser and emulator jobs all failed. GitHub job log download returned `BlobNotFound`, so root cause cannot be reliably asserted from available logs.
- Per the owner's newer explicit architecture decision, added a PostgreSQL `PortfolioProfile` model and additive migration, NestJS `GET/PATCH /api/v1/business/current` endpoints, owner-only updates and tenant-scoped profile service. Legacy Firebase implementation remains untouched.
- Added unit tests for existing tenant defaults, owner authorization, body-supplied tenant override rejection, HTTPS validation, tenant-scoped upsert and partial update behavior. These are **written but not executed** per the owner's code-first instruction.
- P-002 is **not complete**: PostgreSQL migration and generated Prisma client have not been exercised, cross-tenant integration/browser proof is missing, and CI/security audit remains red. P-003 groundwork previously added remains unverified; do not advance phases on this basis.
- No deployment, merge, or AI integration.

## P-002 wiring correction — 2026-11-10

- Found a concrete implementation gap at PR head `242b893`: PostgreSQL business profile controller/service existed but had no NestJS module and were not imported into `AppModule`, making their endpoints unavailable.
- Added `PortfolioProfileModule` and registered it in `AppModule` (commits `0ecbf80`, `124f1ad`). Existing auth and tenancy guards remain on the endpoints. No legacy Firebase code was changed.
- Code committed, **not tested**. PostgreSQL integration/tenant-isolation verification and CI/security audit remain required before P-002 acceptance.

## P-002 code-first correction — 2026-11-10 10:18 IST

- Checked draft PR #1 head `1bbfe10` and changed-file list. GitHub Actions CI `42757576643` and Firebase migration spike `42757576687` both failed; their jobs report failure but step summaries were unavailable, so the exact cause is **not established**.
- Corrected PostgreSQL profile PATCH to avoid writing an empty `clinics` update when only portfolio-specific fields change. First-time profile setup now uses a newly supplied business name as the owner-name default rather than the stale clinic name.
- Updated unexecuted service unit cases to cover no-op clinic writes, explicit shared-field writes and first-time owner-name defaults (commits `9c862b4`, `f960f23`).
- Existing `packages/contracts/src/business-profile.spec.ts` already covers tenant override, partial updates, insecure websites and invalid email; no duplicate test file was added.
- **Not verified**: latest-head CI, database migration, tenant-isolation integration tests, and browser proof. P-002 remains incomplete; P-003 must not be accepted. No deployment/merge.

## P-002 code-only checkpoint — 2026-11-10

- Added three PostgreSQL profile service unit cases covering authenticated-tenant reads, tenant-scoped writes and preservation of existing fields on partial update (`84e383e`).
- Per owner instruction **do not execute tests, CI, emulator or database migrations in this pass**. Test files are written only; no passing status is claimed. P-002 code implementation is in place, but acceptance remains unverified. Existing Receptionio/Firebase remains unchanged. No merge or deployment.

## P-003 code-only meeting API checkpoint — 2026-11-10

- Added PostgreSQL-backed meeting request/list/owner decision service and authenticated tenant-scoped endpoints at `/api/v1/business/current/meetings`, including request idempotency, weekly hours/break/closed-date validation, minimum notice/advance limits, buffers, owner approval/rejection/cancellation, and confirmed-slot overlap handling (`7e4064e`, `884a11a`, `d3e354f`).
- Removed duplicate profile controller registration from booking module; profile has its own module. Added six meeting service unit cases (`23962a5`), **written but not executed**.
- Outstanding before P-003 code-complete: calendar UI, broader scheduling edge-case tests (DST/concurrency), public customer identity/WhatsApp integration and availability listing. No tests, CI, emulator, migration, merge or deployment run per owner's code-first instruction. No acceptance claim.

## P-003 availability code checkpoint — 2026-11-10

- Added `GET /api/v1/business/current/meetings/slots?meetingTypeId=<uuid>&date=<YYYY-MM-DD>` (authenticated/tenant-scoped) and PostgreSQL-backed slot enumeration. UTC candidates are converted to the configured IANA timezone to handle DST transitions; working hours, breaks, closed dates, lead time, advance horizon and existing confirmed reservations filter results. Added three unexecuted slot tests.
- Corrected meeting duration boundary comparison to use the exclusive end minute rather than incorrectly adding one minute.
- **Code-only pass:** no tests, CI, emulator or migration executed. Calendar owner UI, additional concurrency/DST tests, and WhatsApp customer flow are not complete. P-003 is not verified or accepted. No merge/deployment.

## Parallel independent workstreams — 2026-11-10

Per owner request, independent foundations are now being developed in parallel while P-003 booking remains unfinished.

- **P-004:** pure deterministic WhatsApp business menu and unit cases (not wired to existing verified webhook yet).
- **P-005:** added PostgreSQL tenant-scoped inquiry model and additive migration, authenticated owner inquiry list/detail/update APIs, inbound persistence adapter and six unit cases. Existing WhatsApp webhook integration and durable per-message dedup are still pending; no new webhook was created.
- **P-007:** added standalone reminder eligibility/schedule planning and four unit cases; outbound queue and persisted reminder delivery are pending.
- **P-006:** UI work awaits inspection of existing design system and app routes; not claimed started.
- **P-008:** acceptance criteria already documented; verification intentionally deferred.

**Owner instruction:** write code and test cases only. No tests, CI, emulator, migrations, deployment or merge were executed in this pass. None of these workstreams is verified or complete.

## Additional parallel code checkpoint — 2026-11-10

- P-006 started: responsive four-tab React owner shell, authenticated PostgreSQL dashboard summary endpoint, tenant-scoped query service, and two unit cases. The shell is **not yet connected** to existing authenticated navigation.
- P-004: fixed main-menu interactive reply identifier.
- P-008: added `PARALLEL_PHASE_ACCEPTANCE.md` with explicit pending integration/security criteria.
- P-003, P-004, P-005, P-006, P-007 remain incomplete; code and test cases have not been executed or verified.

## P-002 earliest-incomplete-phase checkpoint — 2026-11-10 11:15 IST

- Confirmed draft PR #1 head `42acab4` before changes. Latest-head GitHub Actions: main CI run `42763288329` **failed** (validate and admin-browser); Firebase migration spike `42763288278` **failed** (emulator-proof and hosting-browser). The GitHub job-step endpoint returned no steps, so the failing commands and root causes are not yet established. These are **not** passing verification results.
- Followed the plan's earliest-incomplete-phase dependency rule: resumed **P-002**, rather than adding more unverified P-003–P-008 functionality. Added profile PATCH unit cases for explicit website clearing and strict rejection of empty/unknown-field requests; normalized the unit suite formatting.
- The owner previously instructed **write code and tests but do not run tests/CI/emulators/migrations**. No validation was initiated in this run. Existing CI results above were read only. P-002 is **not accepted** until migration, isolation, formatting, security audit and browser/emulator checks are green on the same head.
- No merge, deployment or AI integration.

## P-002 legacy profile compatibility — 2026-11-10

- Reviewed draft PR #1 changed files, implementation plan, PostgreSQL profile service and existing profile tests. The last inspected CI run `42763288329` and Firebase migration spike `42763288278` both failed; GitHub's step-summary API returned empty step arrays, so failure causes are still unconfirmed. These are historical runs, not fresh proof on this commit.
- Fixed a concrete PostgreSQL profile read compatibility edge case: existing clinic rows containing empty/whitespace-only phone or email values now return `null` to satisfy the business-profile contract (`b210958`).
- Added a unit regression case for those legacy values (`c1a7d21`). **Written only; not executed**, following the owner's latest explicit code-only/no-test instruction.
- P-002 remains incomplete until dependency audit, migrations, tenant-isolation, and CI/browser/emulator verification pass on the same head. P-003 is partially coded but cannot be accepted or advanced under the dependency plan. No merge, deployment, AI, or changes to legacy Firebase behavior.

## Business profile P0/P1 hardening — code-only checkpoint, 2026-11-10

Working branch: `feature/portfolio-profile-p0-p1-hardening`. This is an implementation checkpoint, **not an acceptance, test or deployment report**.

- **P0 implemented in branch:** `REQUEST_ONLY` refuses new meeting reservations and no longer advertises bookable slots; the owner meeting-request route requires `CLINIC_UPDATE` plus `OWNER` instead of allowing a read-only user to create reservations; the owner can edit the complete weekly booking policy and meeting types in Settings.
- **P0 timezone consistency:** clinic/business profile/calendar policy are updated in one transaction. A timezone change is blocked while there are future confirmed meetings, avoiding silent changes to customer appointments.
- **P1 fixed in branch:** one registration of the owner-summary controller; local-day summary uses a bounded indexed UTC window rather than loading unlimited confirmed-meeting history.
- **P1 inquiry model:** duplicate webhook event IDs persist once per tenant, inbound messages are recorded as case events, owner notes/status are preserved, and a new case can be opened after WON/LOST. The additive PostgreSQL migration also backfills existing initial event IDs.
- **No meeting provider:** confirmation/rejection/cancellation copy gives the exact business-local date/time and timezone, with no link. The owner calendar offers Copy customer message. No new runtime packages or AI integration have been added.
- Updated unit test cases were written for timezone guard/sync, request-only booking, inquiry lifecycle, summary query limits and local meeting messages. **No tests, lint, typecheck, CI, migrations, browser checks or GitHub Actions were executed by this change.**

### Still open — do not mark the product complete

1. **P0 end-to-end WhatsApp:** bridge the deterministic business menu and inquiry persistence to the signed, tenant-resolved webhook processor; implement stateful customer meeting-type/date/slot selection and idempotent request creation. The pure menu is not an operational bot without this.
2. **P0 customer delivery:** queue WhatsApp confirmation messages through the existing authorized, policy-compliant outbound path; persist delivery/failed states and avoid falsely claiming delivery. Copy-to-clipboard is not automatic WhatsApp sending.
3. **P1 reminders:** durable persisted reminder scheduling, send/retry behavior and delivered-status tracking have not been implemented.
4. **P1 inherited UI copy:** inspect remaining clinic-specific owner-facing terminology and legacy flows during the complete integration pass.
5. **Acceptance:** apply/review the new database migration in an isolated environment, then run the repository tests, tenancy/security checks, browser journeys, accessibility checks and workflow acceptance when the owner authorizes verification.

No merge, deployment, PR or additional workflows should be initiated until those constraints are resolved.

## Existing WhatsApp pipeline integration — code-only checkpoint, 2026-11-10

Branch: `feature/portfolio-profile-p0-p1-hardening`. This section supersedes the older “menu not connected” P0 entry **for source-code implementation only**.

- Reused the existing Meta verified webhook parser, deduplicated webhook events, persisted conversation, patient lookup, handoff state, `OutboundMessageService.stageAutomationMessage`, BullMQ outbound dispatch and provider status handling. No second webhook, third-party meeting SDK, new npm dependency or AI model was added.
- A separate deterministic portfolio automation branch activates only if the tenant has a portfolio profile or calendar row; unrelated legacy clinic tenants retain the existing appointment automation.
- Business WhatsApp flow: welcome/menu, published meeting types, local date, PostgreSQL available slot enumeration with paging, customer name, transaction-scoped/idempotent booking. Instant-mode bookings get a confirmed date/time message; approval-mode requests explicitly say they are pending. Inquiry-only mode offers owner contact but does not reserve a meeting.
- The signed webhook transaction now appends inbound portfolio message events even during human handoff, using the existing customer conversation and tenant-resolved provider ID. The inquiry migration is still required before deployment.
- Owner approve/reject/cancel reuses the existing outbound message service to enqueue customer date/time notices. Repeated owner decisions are no-op transitions, preventing duplicate messages through the normal endpoint. The UI distinguishes QUEUED from DELIVERED, and exposes manual follow-up when a WhatsApp conversation is absent, the service window is closed, or enqueuing fails.
- Wrote separate business conversation and notification test cases for clinic isolation, deterministic flow, idempotency, 24-hour window handling and link-free copy. These are **written only, not executed**.

### Remaining P0/P1 and acceptance gaps

- **P0** Out-of-window owner notifications require an approved Meta utility template and parameter mapping. The existing 24-hour rule is intentionally not bypassed. Business profile/calendar opt-in must be automatic at tenant onboarding for accounts that never save settings.
- **P1** A durable meeting-specific notification outbox/replay mechanism is needed to close the crash window between a decision commit and queue creation; status-specific delivery receipts should be surfaced on the meeting card.
- **P1** Persisted reminder schedule/delivery/reties and remaining clinic labels still need implementation.
- **Validation** No tests, typecheck, build, CI, emulator, migration execution, real WhatsApp send or deployment was performed. All new routes and Prisma schema changes require authorized acceptance before production use.

## Business-only dashboard redesign — code-only checkpoint, 2026-11-10

Branch: `feature/portfolio-profile-p0-p1-hardening`.

- Replaced the portfolio owner’s placeholder **Today** view with a complete responsive **Dashboard**: hero and next confirmed meeting, confirmed meetings today, pending approvals, new inquiries, active meeting types, upcoming schedule, request queue, recent customer inquiries and business readiness.
- All cards use existing tenant-scoped business APIs. Added optional status/upcoming/limit query filters to the existing PostgreSQL meetings GET endpoint. No extra provider SDK, meeting URL, AI model or third-party package was introduced.
- The business navigation now exposes only **Dashboard** (owner), **Inbox**, **Calendar**, and eligible **Settings**. Every non-platform portfolio membership uses this guarded business shell; clinic/doctor/patient/service pages are neither menu destinations nor valid deep-link targets. Unrelated clinic-mode screens remain untouched.
- Dashboard retry, loading, empty and API-error states are implemented. Schedule uses the configured business timezone and shows confirmed **date and time only**; no meeting-link generation or delivery is involved.
- Added code-only regression tests for tenant-scoped meeting filters and invalid query rejection. **No tests, lint, build, CI, GitHub Actions, real WhatsApp send, migration or deployment were executed**, per owner request. Production acceptance remains open.

## Universal business questions & WhatsApp options — code-only checkpoint, 2026-11-10

- Added one owner-managed **Questions & replies** panel in portfolio Settings, with editable welcome and fallback messages, up to 25 enabled FAQ answers, up to eight published custom menu options, keyword aliases and a live text preview. Owners choose their own questions, offers, terms and policies for any industry.
- Persisted assistant configuration in an additive PostgreSQL `portfolio_assistants` table keyed by authenticated business ID. GET/PUT API are owner-only, tenant-scoped, validated and audited. Publishing this panel also creates a default portfolio profile if one does not exist so a business can activate the deterministic automation without first saving an unrelated booking calendar.
- Extended the **existing signed Meta webhook / locked conversation / outbound queue** business branch. Core option 1 remains meeting scheduling (meeting type → date → time → name); 2–4 remain services, business info and human contact. Options 5–12 are configurable answers. Customers may type their own question, and normalised exact/keyword phrases respond using owner-authored text. Unmatched messages keep their original inquiry/inbox persistence and receive a truthful fallback instead of a fabricated answer.
- Added schema, ownership, tenant isolation, matching, reserved-command, custom-number and no-match code-only tests. Existing clinic-mode automation remains gated by portfolio profile/calendar; no change was made to WhatsApp webhook verification, delivery, conversation handoff or booking transaction logic.
- No new npm dependency, AI model, third-party meeting provider or meeting URL. **Tests, typecheck, lint, build, migration, CI/Actions, real WhatsApp delivery and deployment were deliberately not run.** The new PostgreSQL migration and Prisma client generation must be completed before the new code is started in a real environment.

## P0–P3 integration baseline — 24 November 2026

Branch `codex/portfolio-full-architecture-completion` inherits all four sequential phase branches; no main merge or deployment. See root `FINAL_IMPLEMENTATION_REPORT.md`, `MASTER_ISSUE_REGISTER.csv` and `FINAL_ACCEPTANCE_MATRIX.csv` for the current integration scope. Local migrations, unit/integration/API E2E and Portfolio Chromium baseline checks now execute successfully. Formatting/lint and dependency issues were corrected without weakening rules. Production durable-turn routing, complete memory erasure, central provenance, RLS deployment, provider identity verification, measured multilingual/live acceptance and release rollout remain incomplete. Hosted CI is blocked before execution by the GitHub account billing/spending setting.

### Outbound recovery checkpoint — 24 November 2026

Production reconciliation now classifies stale `SENDING` attempts even if Redis lost their jobs, without blindly resending. The final send boundary checks attempt ownership and bot automation revision/mode; known pre-provider database failures can safely retry. The inbox exposes uncertainty at desktop/mobile sizes. Actual affected PostgreSQL integration passed 72 tests and focused Portfolio browser journeys passed three tests. The additive index migration is applied only to the disposable test database (62 migrations); its non-root migration image also ran successfully. These results do not complete P0 or P-001–P-008. See the root report for exact log names, earlier-versus-current verification scope, in-flight limits and open acceptance work.

### Unmatched receipt and correlation checkpoint — 24 November 2026

The existing ingress recovery timer now replays scoped, now-correlatable unmatched receipts even after job loss or connection failure. Shared live/recovery correlation prevents opaque-ID wrong-recipient/channel acknowledgment and provider-ID rebinding. Known provider IDs still reconcile after a number change, and scoped purge references retire receipts without recreating messages. Affected integration passed 97 tests; the refreshed webhook suite passed 26 including actual competing callbacks. Recovery unit tests passed 17; changed-file lint and API typecheck passed. The index-only migration is applied to the new disposable database (63 total). Full sequential checks are active and all P0–P3/P-001–P-008 release gaps remain tracked. T103 acceptance was corrected to NOT_RUN because the existing configuration-reset test does not prove RLS row isolation.

### Receipt checkpoint broad verification completed

Source `39fd8bc` passed the sequential fresh-database run: API unit 875, admin unit 234, PostgreSQL API integration 328 plus database integration 16, API E2E six, workspace build nine tasks, and lint 16 tasks. Cached tasks are disclosed in the root report. These results verify the recovery/correlation checkpoint, not complete P0–P3 acceptance. Production V2 orchestration, erasure, restricted-role RLS, live providers/pilot, hosted CI and deployment verification remain open.

## Connected V2 runtime checkpoint — 25 November 2026 (committed as 533d2b8)

This section supersedes earlier descriptions of all turn/context components as disconnected. The worktree now connects the existing signed ingress to explicit V2 admission, PostgreSQL grouping recovery, admitted-only fenced claims, ContextBuilder and scoped SQL historical retrieval, metered analyzer/independent verifier, atomic current-span obligations and exact-text frozen reply/outbox, the existing outbound processor with transactional pre-send provenance/revision validation, and monotonic receipts that resolve obligations and complete fully delivered turns. No second webhook or sending adapter was added. Existing tenants remain on V1 unless a persisted routing pin selects V2; only synthetic fixture tenants were pinned during these tests.

Actual local evidence includes 111 integration tests across webhook/outbound/turn suites before the latest history additions, 12 turn/model tests including multiple-envelope completion, five valid/invalidation frozen-reply cases, and 17 history/turn tests after SQL retrieval integration. Provider/model responses are deterministic fixtures; no live model quality, Meta pilot, production role isolation or production cutover is established. Whole-workspace sequential verification is active and this source is not yet a committed release candidate.

P1/P2 remain incomplete: typed actions and explicit booking confirmation, full evidence-backed memory writes/corrections, complete legacy erasure, historical references/quotes/objective disambiguation, bounded partial repair, owner obligation management, operational-copy approval, preview parity, RLS roles/gateway and safe drain/cutover are open. P3 held-out multilingual/live performance/cost and rollout acceptance also remain open. The pipeline currently supports a verified informational reply vertical slice and accountable deferral; this does not replace the full requested scope.

## Owner request visibility — 26 November 2026 (worktree; acceptance pending)

The existing authenticated conversations API now exposes an owner-only, tenant-scoped ledger of response obligations. Shared Zod contracts validate pagination and serialize the bounded response. Ten HTTP integration tests pass, including persisted deferred requests, pagination, staff denial, cross-tenant rejection and query validation. The Portfolio inbox reads this ledger with source excerpts, timezone timestamps, delivery states and loading/error/empty/refresh/pagination states. This is read-only visibility; explicit owner resolution and recovery authorization remain open.

Workspace lint passed 16 tasks; typecheck passed 18 tasks after fixing an incorrect browser-fixture helper. The current broad unit run has reported a patient-creation accessibility failure outside the changed feature and is still running; no broad pass is claimed. Earlier focused Chromium error/retry/empty handling passed; final presentation checks and screenshot review remain pending. No real tenant has been activated and full P0-P3 acceptance is incomplete.

Owner visibility verification update: the complete admin unit suite passed unchanged with one worker (234/234, 54 files; .codex-completion-obligation-admin-serial.log). The final Chromium request-ledger journey passed including mobile width validation; its mobile screenshot was inspected. PostgreSQL confirms migration 66 creates the tenant/conversation/createdAt DESC/id DESC pagination index. API unit/build verification is still pending; earlier broad failures remain recorded separately.

Owner visibility checkpoint verification completed: 346 API PostgreSQL integration tests, 16 database integration tests and six API E2E tests passed on the staged source with migration 66. API/admin units (875/234), current build, lint, scoped formatting and focused Chromium request-ledger journey passed as recorded in completion-owner-visibility-evidence.json. The earlier failed parallel admin run remains preserved. This accepts the local read-only ledger checkpoint only; owner resolution/recovery controls and full P0-P3/live acceptance remain incomplete.

## Owner resolution checkpoint — 26 November 2026 (worktree; broad verification pending)

The existing authenticated conversation API now accepts explicit owner resolution against a delivered/read manual reply written by that owner in the same tenant/conversation, after the source request. Staff, read-only support, inbound/bot replies, undelivered replies, older replies and other-conversation evidence are rejected. The owner confirms semantic coverage; a model cannot authorize this mutation. Request state, resolution evidence, audit and completion of fully resolved turns commit together under lane/obligation locks. Replays retain the first resolution evidence/audit. The UI requires a delivered-reply selection and explicit checkbox and supports errors/retry. Resolution sends no message.

Twenty-five affected PostgreSQL integration tests passed, including concurrent duplicate submissions and completing a turn only after all source requests resolve (.codex-completion-owner-resolution-adversarial.log). Seven frozen-reply cases passed, including owner resolution invalidating an already queued automatic envelope with zero provider calls and preserving RESOLVED after dispatch suppression (.codex-completion-resolution-frozen-gate.log; other tests excluded by the focused filter were not reported as passes). Two Chromium ledger/resolution journeys passed (.codex-completion-owner-resolution-browser.log). Initial API/admin typecheck and lint passed before the final lock-order refinement. Full current verification is running. Automatic recovery authorization, owner capture/task linkage and full P0-P3/live acceptance remain incomplete.

Owner delivered-reply resolution checkpoint verified: current full PostgreSQL API integration 347/347 (41 files), database integration 16/16 and API E2E 6/6 passed. Together with 875 API, 234 admin and 158 contracts unit tests, build, lint, typecheck, scoped formatting and browser/accessibility evidence, this supports the local resolution checkpoint. Automatic recovery, owner task capture, full memory/erasure, typed V2 booking actions, RLS, live benchmarks/pilot and complete P0-P3 release acceptance remain open. No production migration, tenant activation, model spend or deployment occurred.

## Connected analysis and availability reads — 26 November 2026 (worktree; broad verification pending)

The real V2 model adapter now requires the generic dynamic analysis contract alongside answer units and checks source/evidence/capability references against server context. Unsupported/action-bearing requests cannot be passed off as informational answers. READ_AVAILABILITY now reuses the existing single-owner scheduling service in a short lease/revision-fenced PostgreSQL transaction with database time. It returns public slots only and creates no reservation. Conditional composition uses those server results and a separate verifier checks the exact composed text; ordinary informational turns retain two model calls, availability turns may use three, all metered under a 6,500-completion-token reservation and shared deadline. No paid calls occurred; model responses are fixtures.

Cited read results are frozen with the reply, bounded to 30 seconds and re-read at commit and immediately before provider dispatch. Tenant/turn binding, policy/timezone, active meeting type, complete slot-set equality, expiry and correspondence to the committed server result are required; a recomputed digest alone grants nothing. Only cited reads participate in dispatch validation, so an unused read does not invalidate an unrelated informational reply. Availability is never represented as a confirmed appointment.

Twenty-four PostgreSQL turn/model tests passed, including a three-call structured-output fixture, usage accounting, unchanged/busy/forged/expired/cross-tenant reads and UTC/Kolkata/New York local-date/time projection (.codex-completion-availability-timezones.log). Nine signed-webhook/frozen-dispatch cases passed, including one delivered availability reply and zero provider calls when another reservation is committed before dispatch (.codex-completion-availability-dispatch-integration.log; 28 other tests were excluded by this focused filter). An initial synthetic calendar omitted policy updatedAt; fixture setup was corrected without relaxing policy validation. Workspace lint/typecheck passed before the final timezone-test additions; broader current checks remain active. V2 booking mutations/confirmation, full memory, semantic coverage/partial repair, approved recovery, RLS and live acceptance remain incomplete.

Availability checkpoint verification completed: full API PostgreSQL integration 358/358 (41 files), database integration 16/16 and API E2E 6/6 passed. API units 875/875, workspace build nine tasks, lint/typecheck and final API test checks/scoped formatting passed, with cached tasks disclosed in completion-availability-evidence.json. These results verify local dynamic analysis and public availability reads through frozen dispatch; they do not complete V2 booking mutations, semantic quality, memory/erasure, approved recovery, RLS, pilot or full P0-P3 acceptance. No paid calls, production activation or deployment occurred.

## WhatsApp appointment conversation — 27 November 2026

Free-text appointment requests now go straight to the date step when the business has one bookable meeting type. Businesses with several types still ask the customer to choose. The same entry decision is used in owner preview. Free-text questions during date selection use the current date prompt as part of the verified workflow, and an availability search with no results clears the old date preference. Resuming after a customer skips name collection now parses the original request, including its date preference.

The reproduced Hinglish conversation and owner approval submission are covered by the PostgreSQL outbound integration test. It checks that the chat continues through date, slot and intake, then persists one pending request with its purpose. The model and Meta transport are fixture-backed. Live WhatsApp behavior and production deployment are separate from this checkpoint.

Verification passed for 314 focused unit checks, 119 PostgreSQL webhook/outbound/V2 booking integration tests, six API E2E checks and two Chromium assistant-preview journeys. The complete API unit run passed 895 tests before the final targeted test additions and preview adjustment.

A follow-up removes the extra availability confirmation when a natural booking request already includes a date. The live flow and owner preview use the same availability lookup on entry and after a meeting type is selected. Changes to the requested date start on the first page of results. Conflicting date references require clarification, and repeated local clock times show their UTC offsets. Selecting an offered slot still requires an explicit customer reply.

The follow-up passed 902 API unit tests, 119 PostgreSQL integration tests, six API E2E checks and two Chromium owner-preview journeys at desktop and mobile widths. The PostgreSQL replay shows the offered 3 PM slot in the first reply, checks that availability creates no appointment, then verifies a single pending request after intake.

A follow-up for the live screenshot repairs common misspellings of “tomorrow” only in date parsing and keeps the exact inbound text for verification. The booking instructions now explicitly tell the model to use the calendar’s offered options for a date it has already resolved. The outbound regression replays the screenshot wording through the booking flow with fixture providers. The cause of the earlier live fallback on the correctly formed meeting request is not established by local tests.

## First-person contact name lookup — 28 November 2026

“Do you know my name?” and “Do you know me?” now use a scoped name result for the current contact. The verifier receives the saved name or a missing-name statement without prior chat or provider identity. The send authorization rechecks that the result is current. A lookup does not fill a booking field or reset the booking step. The local outbound replay covers saved and missing names and checks that neither successful lookup creates an owner case.

## Project reference follow-ups — 28 November 2026

The customer can give a named reference in an English or Hinglish project request before sharing a company name. The intake records the original requirement with its inbound message ID and asks which aspect matters most. Pricing questions still use the business-answer flow. Local webhook-to-outbound tests replay each screenshot follow-up after a clarification with the contextual planner disabled and fixture providers. They check the sent reply, saved requirement, one inquiry event on worker retry, and zero meetings. Production delivery and the original production fallback reason remain unverified.

## Contextual routing for AI-enabled WhatsApp businesses — 28 November 2026

V1 now uses the contextual planner by default for eligible free-text messages from AI-enabled businesses. Setting `PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED=false` still disables it. The planner interprets requests using recent turns and saved context. The application validates the resulting actions and resolves recalled project requirements from the current customer's saved state. A budget reservation for planning leaves an attempt available for the reply within the existing attempt limits. Provider failures and replies that fail verification can still use the configured owner fallback. Local verification uses fixture providers. Live model accuracy and production delivery remain to be verified.

Verification passed for 917 API unit tests, 121 PostgreSQL integration tests, six API end-to-end checks, and two Chromium owner-preview journeys. API formatting, lint, type checking, and build passed.

## WhatsApp workflow reply recovery — 28 November 2026

The signed inbound workflow can authorize recovery for a saved requirement, customer-specific recall, owner request, or booking and inquiry step. If OpenRouter is unavailable or its wording fails verification, the outbound worker can send that exact application result after the existing freshness, tenant, configuration and messaging checks. Unanswered business questions stay on the owner fallback path. A preferred or offered time still requires the existing booking workflow to complete and recheck availability. The local outage replay uses the reported ecommerce, project recall, owner-request and appointment messages. Production WhatsApp delivery remains unverified.

Verification passed for 920 API unit tests, 122 PostgreSQL integration tests, six API end-to-end checks, and two Chromium owner-preview journeys. API formatting, lint, type checking, and build passed.

## Booking follow-up and saved contact details

When the preferred day has no openings, WhatsApp and the owner preview check up to seven later calendar dates and offer the first day with real bookable slots. When all checked dates are unavailable, the reply asks for a different date. In WhatsApp, slot selection uses a valid saved customer name and asks for email next. The purpose prompt omits the company-name question when the customer already shared it. Owner-approval bookings still send a pending receipt after the purpose is supplied. Instant-booking confirmations use the separate Meta utility template outbox, which requires an approved, configured status template.

Local checks passed for 920 unit tests, 122 PostgreSQL integration tests, six API end-to-end checks and two Chromium owner-preview journeys. The booking replay verified the later offered date, name reuse and one pending receipt. Live delivery for the screenshot remains unverified.

Customer-facing acknowledgements now thank customers for the project details and ask one clear follow-up. The AI composer can still see the saved requirements, and the WhatsApp reply does not need to repeat the customer’s raw wording.

WhatsApp accepts partial month names in booking dates, including “30 nove 1 pm”. A customer answering a pending booking date question within 24 hours can resume a fresh availability lookup. Existing slot selections and confirmations retain their interactive expiry. Local routing tests replay the 1 PM request and a date-only answer after 183 minutes. Live WhatsApp delivery for these messages remains unverified.

## Plain-language project intake

A customer can start a project conversation with a short English or Hinglish request, including “I am looking for a website”. The booking and FAQ workflows continue to handle their own questions. After the project prompt, a short description such as “An online store” can supply the project type and lead to a question about features. Local tests cover the greeting, project intake and provider-outage delivery. Live WhatsApp acceptance remains pending.

## Final audit M05 — 29 November 2026

M08 release review: root formatting/lint/typecheck/units/build and API E2E passed;
API units executed 993 tests. API and migration images built and ran non-root;
local isolated readiness passed and 67 migrations had none pending. Initial broad
integration failed 3/415 API tests; the affected file passed 31/31 in isolation
without changes. The full sequential rerun passed API 415/415 and database 16/16;
the earlier intermittent failures remain documented risks in the persistent
report. Hosted CI again failed before recorded steps. All eight
requested reports exist; real-model, live Meta, full reconstruction/privacy and
remaining acceptance are incomplete. Production remains BLOCKED.

M07 checkpoint: 266 review cases now enter the mandatory corpus digest and
paired acceptance gate. Offline policy/integrity checks passed 55/55; no actual
model outcomes or independent reviews for this corpus are claimed. Paid calls
remain unauthorized. M07 is PARTIAL, not accepted; see the root
FINAL_250_SCENARIO_TEST_REPORT.md for category counts and execution limitations.

M06 checkpoint: signed-admission post-booking worker crash recovery preserves
one meeting, one durable notice and one OPEN request, without new AI calls or
duplicate actions. The durable reason now explicitly identifies required action
recovery. Affected integration 65/65 and focused recovery/authorization units
15/15 passed. Full response reconstruction remains incomplete and production
BLOCKED; see the persistent audit report for the journal root cause and risks.

Expired singleton memory can now be replaced atomically by a new verified
post-expiry customer statement. Expired name memory cannot reappear through the
contact label. Historical source replay, live conflicts, correction authority,
tenant isolation and erasure fences remain enforced. Actual local verification:
37 PostgreSQL integration tests across complete memory/turn-store files,
993 API unit tests, API strict typecheck and build passed. Full storage erasure,
provider-time privacy chronology and live conversation quality remain open.
Production remains BLOCKED. See FINAL_ENGINEERING_AUDIT_PROGRESS.md for evidence.

## AI routing for project and capability questions

The contextual planner can retain the stated project while sending the business question to the published-answer workflow. An accepted knowledge intent takes precedence over local project extraction in the menu. Planner output and its completion-token reservation share the same limit, and diagnostic events identify the proposed intent or failed planning outcome. Live verification requires the running release and production turn outcome.

## PR #17 final verification — 30 November 2026

Corrected the two optional-chain lint findings in booking rescheduling and the two void-expression findings in messaging-policy assertions, without changing business behavior. Changed-file formatting and 28 focused messaging-policy/recovery unit tests passed. API lint and typecheck passed after regenerating the local Prisma client and rebuilding database types for the new lead epoch; the initial stale-client errors are not source regressions. The full API unit suite was not repeated locally. Booking-action PostgreSQL integration and migration `20261130150000_portfolio_retry_metering_lead_epoch` require the new CI run; the preceding CI run skipped both after lint failed.

PR remains production blocked by the existing remediation report's release gates, including outstanding acceptance, RapidRouter privacy approval and old-plan drain/reconciliation. No VPS deployment or main merge occurred. The existing redeploy script runs forward migrations before recreating API/worker, preserves environment files and database volumes, and retains application-image rollback commands; it does not create a PostgreSQL backup. Verify backup/PITR and restore evidence before deployment; application rollback must use schema-compatible images and does not reverse migrations.

## PR #17 PostgreSQL failure remediation — 30 November 2026

CI run 46393417678 passed formatting, lint, typecheck, unit tests, dependency audit, browser journeys and migration deploy, including `20261130150000_portfolio_retry_metering_lead_epoch`, then failed 63 API integration cases in four files. The failed integration gate skipped subsequent API E2E and builds; CI was not green.

The outbound suite's first failure expected unverified direct handoff text to be authorized; the test now asserts rejection and separately verifies manual recovery using an exact published answer. Its early exit had left the shared connection unavailable for later cases. Calendar tests now require the competing request's atomic rejection and durable notice. Memory recovery tests require exactly one tenant-bound escalation task after terminal failure while retaining all memory, erasure and no-replay assertions. The expiry fixture derives its age from the actual read lifetime. Concurrent webhook replays use one bound test server, and the booking fixture scopes processing to its own lane so pending negative-case retries cannot consume another case's model responses.

Historical acknowledged calendar offers remain references to what the customer saw. Filtering out newly busy offers during context construction lost the customer's referent and bypassed the executor's explicit SLOT_UNAVAILABLE result. Booking mutations still revalidate live availability and overlap in the existing transaction; no historical offer reserves or confirms a slot.

In a new isolated synthetic PostgreSQL database, all migrations applied and the complete outbound (72), memory-erasure (28) and calendar (4) integration files passed (.codex-pr17-integration-fix.log). The first booking rerun caught an incorrect fixture field lookup; after correction, its complete file passed 96/102 (.codex-pr17-booking-fix.log). Overall, 200/206 affected integration tests passed across these runs. Six remain failing: the HTTP 503 retry test's global scanner consumes other pending fixture lanes, and five invisible-offer rejection cases still expect immediate OPEN obligations while the new retry path leaves no obligation row at that checkpoint. These require further diagnosis and verification; no passing CI or complete fix is claimed. API lint/typecheck and changed-file formatting passed, including API typecheck after the fixture correction. Work stops at the requested two fix/verification cycles. No full unit rerun, live provider call, deployment or merge occurred.

## PR #18 final verification — 30 November 2026

At d44d234f, dedicated API verification and browser CI passed, while full CI run 46416972616 stopped on formatting in turn-timing-reliability.spec.ts before lint, PostgreSQL migration/integration, API E2E and builds. Applied the exact Prettier correction. Local database pool regressions passed 7/7: empty and whitespace-only DATABASE_POOL_MAX use 20, a trimmed valid value is honored, and invalid nonblank values fail closed. Local timing, action-authorization and retry-budget unit checks passed 37/37. Prisma generation and database-package build passed to refresh local types for migration 20261130170000_v2_retry_burst_accounting.

Full verification is delegated to CI on the corrected revision; no passing integration, E2E or production readiness is claimed yet. The PR description's structural intake-authorization concern, existing production privacy acceptance, backup/restore evidence and live acceptance remain distinct release considerations. No VPS deployment or PR #18 merge occurred at this checkpoint.

The next full CI attempt (46424228093) passed formatting and exposed the database pool expression's prefer-nullish-coalescing lint error. Local API lint also identified optional-chain, void-expression and acknowledgement fallback expression findings. Corrected all four without changing blank-value handling or acknowledgement behavior. The existing conditional-consent integration case reproduced the PR's intake concern: a START_BOOKING proposal advanced to SELECT_DATE despite a rejecting independent authorization fixture. Restored the established independent authorization path for all mutations; structural span membership no longer grants consent. Added missing/denied-consent unit coverage for START_BOOKING, RECORD_MEMORY, CREATE_INQUIRY and UPDATE_INQUIRY. Timing, retry accounting, stale-reply suppression, memory executors, booking transactions and fallback delivery remain in place.

Actual focused verification after correction: 40 API timing/authorization/budget units, 7 pool configuration units and the conditional-consent PostgreSQL integration case passed (101 other booking cases excluded, not claimed as passes). All forward migrations, including 20261130170000_v2_retry_burst_accounting, applied to a fresh synthetic database. API/database typechecks, database lint and changed-file formatting passed. API lint and complete CI verification are pending at this checkpoint. No live provider calls, deployment or merge occurred.

Final functional revision f6cd091e6f1ae418e867891cec4e29aaaed758b8: dedicated API CI 46425077607 passed typecheck and 1,145 units (95 files). Full CI 46425077661 passed formatting, lint, workspace typecheck, unit tests, dependency audit, forward migrations (including 20261130170000_v2_retry_burst_accounting) and database integration 16/16. API PostgreSQL integration failed 49/512 (463 passed; three failed files, 40 passed). Failures are in p2-booking-actions.integration-spec.ts, p2-memory-erasure.integration-spec.ts and webhook.integration-spec.ts; API E2E and downstream builds were skipped. Representative blockers: duplicate-ingress completion assertion at booking test line 917; new acknowledgement envelopes where recovery/erasure and disabled-recovery tests require no envelope (memory test line 1176; webhook test line 2279); further booking crash/pending-stage recovery and retry-isolation failures. These results do not establish whether every failure is a changed policy expectation or an application defect; assertions were not relaxed. Browser CI was still installing Edge when the integration blocker was reported. Stop per the requested genuine-blocker rule. PR #18 remains draft, unmerged and not production ready; no deployment occurred. This final record changes documentation only and does not change the tested application revision.

## PR #18 recovery and queue-order corrections — 30 November 2026

Resumed on the owner's request to fix the remaining failures. Terminal operational acknowledgements now respect the existing recovery opt-in and are limited to a fresh turn without committed actions, preserving owner disablement, stale-reply suppression, journal recovery and the separate durable booking notice. Positive default-acknowledgement webhook coverage verifies one send, an OPEN obligation after delivery, and suppression if the owner disables recovery before dispatch. The existing no-send and no-duplicate-action assertions remain intact.

Retry requeue now persists idempotent OPEN source obligations in the same fenced transaction, using the same source-obligation writer as terminal deferral. The retry regression verifies the same obligation identity becomes PLANNED after successful recovery and confirms the backoff prevents an early call. Its fixture advances only its own conversation; unrelated pending negative cases no longer consume its model responses.

Both stale-reply comparison and pending-turn claim order now use persisted Meta receipt time (with message creation time only for non-provider fixtures), matching the established grouping order. Provider timestamps have only second precision, while transaction-start timestamps can reverse staging order under contention; neither random UUID ties on provider timestamps nor transaction-start order is a reliable queue sequence. Existing claimed work still takes precedence and database-clock lease/fence checks remain authoritative. A deterministic signed-ingress regression reverses staging timestamps and proves receipt-first claiming plus rejection of a competing live lease.

Focused evidence: timing/recovery units 32/32; first affected-file replay 165 passed and eight booking failures; the subsequent full booking file passed 101/102, followed by 3/3 targeted receipt-order/concurrent-ingress cases after the final claim-order correction (100 unrelated booking cases excluded from that targeted run). The test migration applied successfully to an isolated synthetic PostgreSQL database. API typecheck, changed-file lint and formatting passed after the final claim-order correction; complete hosted CI is required on the resulting commit. See PR #18 checks for the current complete verification result. No live provider call, VPS deployment or merge is claimed by this checkpoint.

## PR #18 approval-fixture correction — 30 November 2026

Subsequent CI 46443679683 passed 477/515 API integration tests; all 38 failures were in the shared outbound suite. Its first failure selected an earlier superseded message with the same published answer rather than the newly staged manual-recovery message, then left shared connection state behind. Restricted the lookup to the current conversation and excluded all message IDs captured before staging, retaining the exact failure-code assertion. Complete local outbound integration passed 72/72 (.codex-pr18-outbound-final.log); changed-file formatting passed. Full CI is required on the resulting revision. No deployment is running and no merge was performed.

Full CI 46441421015 passed formatting, lint, typecheck, 1,146 API units, migration deploy and database integration 16/16. API integration improved to 511/515; all four remaining failures originated in one newly added fixture attempting recovery_enabled=true with no approved version/text/time, violating portfolio_assistants_recovery_approval_check. The next three cases inherited its unfinished setup. Corrected the default-wording fixtures to persist the same complete owner approval required for custom copy; the approval constraint and production behavior are preserved. Their asserted outcome is the established approved-recovery COMMITTED path, with one provider send, an OPEN obligation after delivery and suppression after recovery disablement. The policy unit fixture now uses a valid approved state as well. Local verification after correction: complete webhook integration file 45/45 and timing/recovery-policy unit file 7/7 passed. Complete CI remains the acceptance gate for the resulting revision. Per the latest owner instruction, stop after verification for owner review; do not merge or deploy automatically.

## PRs #22–#24 final verification checkpoint — 2 December 2026

PR #22 passed its hosted validation and browser checks and merged as f76c90a28bbc055e273488aefa06ed31110519c7. PR #23 incorporates that main revision. Legacy credential rotation accepts a repeated active key version only when the decoded key bytes match in constant time; conflicting keys and noncanonical version aliases still fail closed. Empty optional key/version/previous-key settings and worker concurrency retain safe defaults. Focused cipher/concurrency units passed 20/20, and the complete settings-onboarding PostgreSQL integration file passed 10/10 against a fresh synthetic database after forward migrations. Hosted PR #23 validation has passed formatting, lint, typecheck, units, PostgreSQL integration and API E2E at this checkpoint; remaining container/browser gates are pending.

PR #24 keeps request-tracking expansion under owner control rather than asynchronously reopening the panel, preserving reading/composer space and avoiding a click race. Failed replies remain visible in the collapsed summary. Both previously failing inbox Playwright scenarios passed locally without changing assertions. The migration image retains a non-root user while owning the workspace it must read; CI now builds the migration image from a restrictive workspace-manifest mode to cover the observed VPS EACCES incident. The MilesWeb script retains immutable application images, the previous source revision and private configuration snapshots for rollback, applies forward migrations before starting new application containers, validates and reloads Nginx, and checks API readiness. Shell syntax, changed-component lint and focused browser checks passed; complete combined-code CI is still required before merging #24. No production deployment occurred.

These changes do not complete the original master audit. Paid model corpus execution and independent review (previously 0/266), live Meta/pilot acceptance, physical erasure/retention across raw records and providers/backups, full worker-chaos/unmocked acceptance, operational drain/schema-compatible rollback rehearsal and appropriate non-owner database-role/RLS rollout still require their own evidence. Older reports' hosted-CI statements describe their historical revisions; current PR checks must be evaluated on their actual head commits. The script preserves database volumes and performs no backward migration, but does not create or prove a restorable database backup/PITR checkpoint. Operators must verify backup/restore evidence, schema compatibility and provider privacy acceptance before production rollout. No live conversation-quality or production-readiness certification is claimed.

Focused reconciliation of the PR #23 audit list: current source includes tenant/status-conditional replay claims, transaction-scoped PostgreSQL advisory locking for retention, retained spent refresh hashes and JWT/Meta signing-key overlap. Those implemented controls should not be reported as missing based only on the original PR description. The default throttler remains process-local, non-owner database-role/RLS rollout remains an operator prerequisite, and implementation does not certify multi-instance chaos or full rotation/pilot acceptance.

PR #23 final hosted verification completed successfully: CI 46914229093 (validate and admin-browser) and dedicated API 46914229120 passed on caaeff8432cab0d01c136853a259e960fe0c761d. It merged after #22 as 6e0b782f2f1a18f99d7db311ad091690a7263711. PR #24 now incorporates that main revision; conflicts retain all three branch CI selectors, Meta verify-token and previous signing-secret settings, worker concurrency, quiet/max-wait timings and migration database override. Complete combined-code CI is the remaining merge gate.

Combined CI 46917062230 passed validate on 08413315f191b505d1ba15ab3a903ba68d32a92a: formatting/lint/typecheck, 1,210 API units, 239 admin units, 523 API and 16 database PostgreSQL integration cases, six API E2E cases, workspace/container builds, migration execution as non-root with a restrictive workspace-manifest mode, and API readiness. Browser CI exposed an existing resolution journey's automatic-open assumption and transient contrast during disabled-to-enabled button color interpolation. The journey now explicitly expands the owner-controlled panel while retaining all delivery-evidence, consent, conflict/retry and accessibility assertions. Portfolio contained buttons change text/fill together, retaining only shadow/border transitions. All four affected inbox/handoff/resolution/redesign Playwright cases passed locally (53.7s); formatting passed. Hosted checks are required on this final correction before #24 merges. No additional application behavior or production data changed.

## Booking merge verification — 3 December 2026

Reviewed the two booking commits based on 0e53c31. Corrected all 16 new workflow-suite TypeScript errors using explicitly typed payload capture assertions with runtime null checks retained. Completed informational QUESTION/NO_ACTION turns no longer consume the latest relevant offer; other, uncertain or legacy transitions remain significant and fail closed. This uses persisted typed analysis, not customer keywords or business-specific replies. The instant-booking PostgreSQL journey now answers two published-information questions between the visible offer and short confirmation, checks the actual model workflow after both interruptions, and retains single-booking/repeated-confirmation assertions.

Independent local verification: API typecheck, changed-file ESLint, whole-repository formatting and 1,223 API unit tests passed. Forward migrations applied successfully to a fresh isolated booking_merge_verification_test database. Five of six P1/P2 PostgreSQL workflow cases passed on the first run; the 28-turn case hit its existing 60-second timeout while parallel unit verification was consuming resources. One isolated retry of only that case passed (19.55 seconds test time, 26.24 seconds overall); the original timeout is retained in .codex-booking-merge-focused.log. Together the runs cover all six cases, not six first-attempt passes. Full hosted workspace/integration/E2E/browser/container verification is required on the final pushed commit before merge. No paid model calls or live WhatsApp tests were authorized or executed, and no production deployment occurred. Deterministic model/provider fixtures are not proof of live language accuracy. Existing master-audit acceptance gaps remain open.
