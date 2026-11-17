# WhatsApp Portfolio — sequential UI/UX phase tracker

- Project: `shreemangal-tech/whatsapp-portfoilo`
- Started: 2026-11-16
- Working branch: `codex/portfolio-ui-sequential-phase1-20261116`
- Pull request: https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4 (draft; not approved to merge)
- Baseline: `main@d302e2d30b6e68a4e033204c7bc1d5737647b87c`
- Status source: read actual files, GitHub CI and required browser/API evidence; do not infer release readiness from this tracker.

## State machine

Only ONE phase is active at a time. A phase is `COMPLETE` only after changes are committed, all of that phase's acceptance items are supported by current evidence, and required CI + relevant tests are green on the reviewed head. Otherwise keep it `IN_PROGRESS` or `BLOCKED`. On each subsequent hourly review, continue the active phase if incomplete; begin the next phase ONLY after the prior phase passes. Never automatically merge failing or unreviewed work. Document exact blocker and continue safe tasks. Do not equate saved tests with executed tests.

| Phase | Status      | Objective                                                                                         |
| ----- | ----------- | ------------------------------------------------------------------------------------------------- |
| 1     | IN_PROGRESS | Business-only navigation, owner dashboard priorities, consistent microcopy, and mobile navigation |
| 2     | NOT_STARTED | Account creation, verification, first-time setup wizard, real readiness                           |
| 3     | NOT_STARTED | Owner Inbox, approved Q&A, AI preview and human handoff                                           |
| 4     | NOT_STARTED | Meeting requests, calendar, simple availability and delivery feedback                             |
| 5     | NOT_STARTED | Platform business directory, subscriptions, billing, read-only support                            |
| 6     | NOT_STARTED | Unified design system, responsive, a11y and localization foundations                              |
| 7     | NOT_STARTED | Real-world browser, integration, cross-tenant and Meta pilot QA                                   |

### Phase 1 — work completed so far (implementation, not verification)

- Owner dashboard: moved optional `My day` planner after customer counts, meeting requests, upcoming meetings, recent inquiries, and business readiness.
- Dashboard metric navigation: `New inquiries` now scrolls/focuses the actual inquiry list instead of opening an unrelated Inbox tab; `Answers ready` opens the Questions & replies settings section directly.
- Platform support navigation: business Dashboard/Inbox/Calendar/Settings now precede Businesses/Plans/Billing in both the mobile bottom bar and desktop sidebar. Access checks remain unchanged.
- Mobile overflow control: added a meaningful accessible label that distinguishes extra destinations from app information; `aria-controls` now points to the menu only while the menu exists.
- Mobile overflow dismissal: clicking outside the expanded More panel now closes it; focus moves to the first available destination, or the panel itself when there are no destinations. The Playwright portfolio platform journey now asserts open/close behavior and uses the current `Switch to automatic mode` action label rather than the obsolete `Return to bot` label.
- Dashboard metric accessibility: screen-reader actions now announce actual destinations (calendar, meeting requests, recent inquiries, published answers), not generic `Open section`. Added a static-render regression assertion.
- Owner conversation: business mode now uses `Automatic mode` / `Automatic mode selected` / `Switch to automatic mode` instead of claiming auto-replies are currently being delivered. It explicitly explains that replies depend on connection, published answers, and messaging rules. Underlying conversation mode and messaging permissions remain unchanged.
- Inbox filter for business mode: `Automatic mode`; legacy clinic mode retains `Bot active`.
- Closed 24-hour window composer: portfolio owners now see `Switch to automatic mode`, consistent with the open-window composer; legacy clinic mode still says `Return to bot`.
- Inbox error text: replaced a clinic-only WhatsApp error with neutral workspace guidance.
- Meeting cancellation dialog: no longer unconditionally promises customer notification; explains attempted delivery and possible manual follow-up.
- Booking-mode-aware empty state: the dashboard now distinguishes inquiry-only, automatic confirmation and owner approval instead of implying every business has pending approval requests; added pure regression checks for all three modes and unavailable policy.
- Pending request metric now uses the actual booking policy to describe approval, automatic confirmation, inquiry-only, or unknown states. Unknown booking mode also gets a neutral requests empty state instead of promising owner approval. Added unit assertions for each mode.
- Business subscription date field: clarifies exclusive end-date semantics with `First day without subscription access`.
- Pending meeting table now has booking-mode-aware accessible names; it no longer announces every pending record as awaiting approval when the business is in automatic-confirmation or inquiry-only mode. Added pure unit coverage for all modes and unknown policy.
- Regression tests were added for dashboard ordering and truthful cancellation dialog wording.
- Inquiry list usability: clarified that inquiries are not synonymous with every WhatsApp message; inquiry row buttons now announce their action to screen readers, and the `LOST` state is visibly labeled `Lost` instead of the ambiguous `Closed` (stored status unchanged).

### Phase 1 — next required work / acceptance gates

- Audit ALL owner and provider business-only navigation, error messages, screen headers, empty states and mobile overflow for medical terminology leaks.
- Improve actionable empty states and one-primary-action hierarchy across Dashboard, Inbox, Calendar, Settings, Businesses, Plans and Billing; do not add decorative metrics with no next action.
- Validate mobile 320/390/768px, desktop 1440px; no clipped content, unreachable actions, dialog trapping, or horizontal scroll.
- Run Prettier, lint, typecheck, unit tests, production build, relevant Playwright browsers; fix failures and record exact commands/results on this branch.
- Check CI `validate` and `admin-browser` on branch PR; main's 2026-11-16 CI run 43912137248 was failing at audit time. Treat the cause as unknown until the logs or locally reproduced errors are available.
- Verify one-business onboarding and logged-in owner screens with real PostgreSQL-backed data. Mark Meta integration blocked if valid credentials/pilot are unavailable; never fabricate proof.

### Later phase acceptance requirements

**Phase 2:** user can register, verify, create business, configure optional meetings, publish approved replies, connect WhatsApp and see what is truly ready, including missing dependencies and recoverable errors.

**Phase 3:** owner can distinguish automated versus human replies, reply safely, test unpublished answers without sending real messages, and see factual source/fallback, delivery, permission and 24-hour-window states.

**Phase 4:** owner can configure one calendar with simple/advanced progressive disclosure, approve/reschedule/cancel meeting requests, avoid double booking, and see truthful delivery/recovery messages.

**Phase 5:** platform operator can create and find multiple isolated businesses, manage prices and subscriptions without confusing business activation with billing/WhatsApp state, and inspect read-only support appropriately.

**Phase 6:** responsive layout, consistent tokens, interaction and content design, no clinic/patient terminology in business mode, keyboard/screen-reader, reduced motion, error states, and localization structure.

**Phase 7:** full CI/build, PostgreSQL integration, idempotency/tenant isolation, browser journeys, cross-browser/mobile, accessibility, recovery/error handling, and a real signed Meta inbound/outbound pilot when configured. If any required credential/test environment is unavailable, status remains BLOCKED rather than COMPLETE.

## Product invariants (every phase)

- Never hardcode customer names, business facts, FAQ answers, industry assumptions, prices, timezone, booking slots, Meta delivery, subscription readiness, tenant IDs, AI output, or runtime statuses. Save and display actual owner-provided, tenant-authorized data from the backend. Neutral UI labels and test fixtures are not runtime facts.
- One bookable business owner/calendar per tenant, but support many isolated tenants.
- PostgreSQL remains the business source of truth. Do not switch to Firebase or introduce an external meeting link.
- Never claim sent/delivered until confirmed; respect WhatsApp windows, templates and opt-in.
- Preserve server-verified permissions, auditability, idempotency and transaction-safe bookings.

## Execution ledger

| Date                 | Phase | Commit / PR                                                                  | Verification                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Result                  |
| -------------------- | ----- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 2026-11-16 23:45 IST | 1     | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4) | Re-read main, branch, repository rules and PR diff. Latest inspected head `b981f185` CI [43916718165](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43916718165) failed in both `validate` and `admin-browser`. Direct job-log downloads returned HTTP 404 `BlobNotFound`, so the failure cause is **not verified**. Additional commits remove misleading automatic-delivery wording. No local lint/typecheck/unit/browser execution claimed. | IN_PROGRESS; CI BLOCKED |

| 2026-11-17 00:42 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), mobile navigation commit `94fd12e4` | Rechecked unchanged main `d302e2d3`, active PR head `a43a1474` and repository instructions. Latest completed CI [43927054634](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43927054634) failed both jobs in approximately 3 seconds; both job-step summaries are empty, and job-log downloads return HTTP 404 `BlobNotFound`. This suggests an early runner/setup issue but **does not prove the root cause**. Read CI workflow configuration; no local test/browser pass claimed. | IN_PROGRESS; CI BLOCKED |

| 2026-11-17 01:35 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `1c7fcfc1`, `d6147884`, `ccf9ca4e` | Re-read current main (`d302e2d3`), PR head (`30ff91f6` before this run), AGENTS rules, phase tracker, source and CI workflow. Latest completed run on the inspected head: [43937023315](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43937023315), both `validate` and `admin-browser` failed; job response has `steps: null` and `logs_url: null`, so root cause unverified. Fixed desktop platform-support nav priority, metric screen-reader action descriptions, and added static-render test. No successful local test/browser/build claim. | IN_PROGRESS; CI BLOCKED |

| 2026-11-17 02:36 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `c1f40936`, `664ef8a0` | Re-read unchanged main `d302e2d3`, PR head `4cf70047` before edits, root/admin AGENTS, tracker, navigation and dashboard source. Latest completed CI [43946275525](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43946275525): both `validate` and `admin-browser` failed; GitHub job API shows `steps: []`, `runner_id: 0`, blank runner name, and jobs completing about one second after creation. This is direct evidence the jobs never received a runner or executed a test step, not proof of a code failure. Root cause (runner provisioning, Actions billing/limits, policy, or GitHub service) is still unknown. Corrected the mobile More control's accessible label and dangling `aria-controls` on the feature branch. No local lint, build, unit or browser test execution claimed. | IN_PROGRESS; CI runner/startup BLOCKED |

| 2026-11-17 03:37 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `5d5cf4d0`, `87c61fd3` | Read unchanged main `d302e2d3`, active PR head `30fc46f0` before edits, both AGENTS files, tracker, mobile navigation, Playwright test and CI YAML. Latest completed head CI [43956885604](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43956885604) failed both jobs with `steps: null` in the GitHub connector response. Job root cause is not proven; no local lint/typecheck/unit/browser pass claimed. Added outside-click dismissal/focus fallback and updated the existing Playwright test to cover it and align with previously changed owner-facing automatic-mode wording. | IN_PROGRESS; CI verification BLOCKED |

| 2026-11-17 04:35 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commit `36390611` | Re-read unchanged main `d302e2d3`, PR head `3126f681` before this run, root/admin AGENTS, phase tracker, CI YAML, owner dashboard and Inbox composer. Latest completed PR-head CI [43967273992](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43967273992) failed both `validate` and `admin-browser`; jobs report `steps: null`, so no passing test execution is demonstrated. Corrected inconsistent owner-facing automatic-mode label in the closed 24-hour window composer. No local lint/typecheck/browser run claimed; post-commit CI pending. | IN_PROGRESS; CI verification BLOCKED |

| 2026-11-17 05:42 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `74bee722`, `723a1387`, `28b9da7b` | Re-read unchanged main `d302e2d3`, current PR head `1e7b0352` before changes, root/admin AGENTS, tracker, booking/dashboard source and CI workflow. PR-head CI [43976290321](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43976290321) failed in `validate` and `admin-browser`; jobs report `steps: null`, `logs_url: null`; direct logs returned 404 `BlobNotFound`. No code-test execution or local lint/typecheck/browser pass verified. Fixed booking-mode-dependent empty-state copy and added regression tests; follow-up CI pending. | IN_PROGRESS; CI verification BLOCKED |

| 2026-11-17 06:42 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `10984f24`, `386ffc46` | Re-read `main@d302e2d3`, PR head `2483f226` before edits, root/admin AGENTS, tracker, dashboard/tests and CI YAML. Latest completed PR-head run [43985858391](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43985858391) failed both jobs; direct GitHub REST jobs API confirms `runner_id: 0`, empty `runner_name`, zero `steps`, and jobs ended in 1–2 seconds. No application test ran in those jobs; exact runner provisioning/billing/policy/service cause remains unknown. Implemented policy-dependent pending-request metric/empty state and regression tests. No local lint, typecheck, unit or browser pass claimed. | IN_PROGRESS; CI runner/startup BLOCKED |

| 2026-11-17 07:38 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `71b64773`, `b8388c5b` | Re-read `main@d302e2d3`, PR head `ffcbc899` before edits, root/admin AGENTS, tracker, dashboard, tests and CI YAML. Latest completed PR-head CI [43993818656](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/43993818656) failed both `validate` and `admin-browser`; direct GitHub REST jobs show `runner_id: 0`, empty runner name, zero executed steps, and jobs completed within 1–2 seconds. Exact infrastructure/policy/billing cause unknown; cannot claim code-test failure or success. Implemented booking-mode-dependent accessible table names and pure regression tests. No local lint/typecheck/unit/browser run claimed; post-commit CI unverified. | IN_PROGRESS; CI runner/startup BLOCKED |

The recurring task must update this file with actual PR/check links, the specific change SHA and completed acceptance evidence after every review. Do not advance phases to satisfy a calendar date.

| 2026-11-17 08:36 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commit `f75c14bc` | Re-read unchanged main `d302e2d3`, PR head `2ac6f205` before edit, root/admin AGENTS, tracker, CI YAML and dashboard code. Latest completed PR-head CI [44000836448](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/44000836448) failed both `validate` and `admin-browser`; job wrapper did not expose step/runner details. Fixed inaccurate inquiries empty-state copy, clarified inquiry action accessibility, and aligned `LOST` dropdown label with its actual persisted status. No local lint/typecheck/unit/Playwright run claimed; new-head CI not verified. | IN_PROGRESS; CI verification BLOCKED |

| 2026-11-17 09:41 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commits `ab9d5cbd`, `318c4284` | Re-read `main` and PR #4 metadata, root/admin AGENTS, tracker, dashboard source and tests. PR head before edits `bd0868e9`; its completed CI [44007875512](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/44007875512) failed both `validate` and `admin-browser`; connector returned null steps/log URLs. Root cause not established. Fixed meeting decision feedback to distinguish SENT, QUEUED/PENDING, FAILED/MANUAL_REQUIRED, and unverified states; added state regression assertions. These tests are written, NOT executed. No local build, typecheck, PostgreSQL or Playwright evidence available. | IN_PROGRESS; CI verification BLOCKED |

| 2026-11-17 10:38 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commit [6739d61b](https://github.com/shreemangal-tech/whatsapp-portfoilo/commit/6739d61b4fe3b4a25dd937c534be18e3f869b760) | Re-read main and active branch AGENTS, tracker, dashboard and regression tests; compare reports main unchanged at d302e2d3, branch 47 commits ahead before edit. Last independently inspected CI run [44007875512](https://github.com/shreemangal-tech/whatsapp-portfoilo/actions/runs/44007875512) has failed validate and admin-browser jobs with null steps/logs. Commit-specific workflow lookup for the new change returned no runs at inspection time; no successful tests, lint, typecheck, build, browser or PostgreSQL execution verified. Corrected the inquiry alert's silent API-error failure: a failed summary request now shows a visible retry action rather than suggesting there are no inquiries. | IN_PROGRESS; CI and acceptance verification BLOCKED |

| 2026-11-17 11:37 IST | 1 | [Draft PR #4](https://github.com/shreemangal-tech/whatsapp-portfoilo/pull/4), commit [e278e5e6](https://github.com/shreemangal-tech/whatsapp-portfoilo/commit/e278e5e64c7a86db9a5d7d53d5b9992c0c0e8ac8) | Re-read current main comparison (unchanged `d302e2d3`, branch 49 commits ahead before edit), both AGENTS files, tracker, dashboard source and tests. Fixed missing 401 session-expiry handling in owner inquiry status update and private note save, matching meeting decision behavior. No successful local tests or browser execution; commit workflow lookup returned no runs at inspection. Acceptance gates still open. | IN_PROGRESS; CI and browser verification BLOCKED |
