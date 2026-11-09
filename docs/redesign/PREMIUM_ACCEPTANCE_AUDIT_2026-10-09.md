# Premium UI completion audit — 9 October 2026

This audit applies the supplied UI development plan to `codex/premium-clinic-ui`.
The branch starts at main `9c96bff4fd311110ff857a690effcec31330aa0b`.
The working tree is isolated from the user's existing layout changes.
Local implementation does not constitute product approval or release acceptance.

The user subsequently clarified the active task as UI correction only. The
[follow-up review](UI_CORRECTIONS_2026-10-09.md) adds populated Inbox, platform
forms, mobile drawer/field and keyboard coverage and fixes the resulting UI
findings. The release audit below is retained separately; its backend fixture
repair and rollout gates do not expand the clarified UI task.

## Exact work-package gates

| Ticket   | Current evidence                                                                                                                                                           | Remaining acceptance                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| UI-G0-01 | Main ancestry verified; P00 corrected to 48 IDs; 18 CSS owners documented; fresh local test results recorded                                                               | Current deployment/staging version inspection and hosted exact-head CI                                    |
| UI-G0-02 | Auth, Dashboard, Appointments, Inbox and invalid Portal review captures at 1440/768/390; before/after index committed                                                      | Product/design approval; no approved Figma asset or reviewer sign-off is available                        |
| UI-G1-01 | Semantic palette implemented; 15 text/control contrast and alias checks pass                                                                                               | Human review of actual states and intentionally approved visual diffs                                     |
| UI-G1-02 | Existing primitives retained; ownership guard and modal/tab component tests pass; Windows/Linux primitive snapshots compare successfully                                   | Independent keyboard/screen-reader review; further CSS cleanup only with a demonstrated defect            |
| UI-G2-01 | Role navigation, tenant context, direct links/history and dirty navigation browser tests pass; ten shell widths covered                                                    | Physical device, zoom and staging role smoke                                                              |
| UI-G3-01 | Booking, queue, stale-slot, pending review and workbench browser checks pass; fresh appointment concurrency/queue integration suites passed in the initial integration run | Full integration gate remains red; independent critical journey acceptance                                |
| UI-G4-01 | Inbox cursor/reconnect unit tests and handoff integration coverage pass; font, status and focus changes preserve existing requests                                         | Physical iOS/Android composer keyboard; populated Inbox visual approval                                   |
| UI-G4-02 | Patient phone cards, search, detail and Inbox-link browser journey passes; duplicate handling covered by existing tests                                                    | Independent directory review at required widths                                                           |
| UI-G5-01 | Doctor own-scope, tabs, schedule helpers and service editor tests pass                                                                                                     | Three schedule integration assertions fail in unchanged fixtures; manual schedule/leave/date-input review |
| UI-G6-01 | Settings permissions, staff, provider state and embedded-signup component tests pass; fresh permission integration suite passes                                            | Staging setup/error-state review using synthetic data, without live Meta credentials                      |
| UI-G6-02 | Platform isolation, plan and immutable payment component/integration coverage passes                                                                                       | Staging Platform Owner and billing acceptance                                                             |
| UI-G6-03 | Portal masked/token browser journey, step-up component and mutation-security integration coverage pass                                                                     | Physical portal keyboard/safe-area and independent security/UX acceptance                                 |
| UI-G7-01 | Local build/checks and four-browser automation; pinned Linux browser CI job configured and workflow linted                                                                 | Hosted run, all external acceptance signatures, pilot and actual staging rollback proof                   |

The plan requests one scoped PR per package. This local branch has focused commits;
no pull requests or hosted review approvals have been created. Commit separation
does not prove PR acceptance. G0 mock approval was not obtained before coding;
the user's development request permitted implementation, but does not supply
that visual approval retrospectively.

## All 48 surface IDs

The exact source, actions and required state inventory remains in
[P00](P00_BASELINE_INVENTORY.md). These groups account for all 48 IDs; a passing
parent journey is evidence for its tested states, not proof of every nested state.

| IDs     | Inspected current tests/evidence                                                                                                       | Coverage limitation                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A01–A04 | `login-panel.spec.tsx`; browser AUTH-01/02 and P03; premium Auth snapshots                                                             | Runtime route error/loading/404 are identified in P00, without a new induced-error visual capture            |
| D01–D02 | `dashboard-runtime.spec.ts`; premium Dashboard snapshots; priority-card ordering                                                       | Not every aggregate partial-failure/long-data variant has a visual baseline                                  |
| P01–P06 | Browser P04/P05; appointment runtime tests; availability, appointments and concurrency integration suites                              | Manual cancel/reschedule review and physical keyboard/zoom remain open                                       |
| Q01–Q02 | `token-queue-panel.spec.tsx`; queue API/domain and inherited-clinic integration suites                                                 | No fresh physical-device or stakeholder queue capture acceptance                                             |
| I01–I05 | `inbox-runtime.spec.ts`; conversation-handoff/outbound/live-events integration suites                                                  | Review gallery is empty Inbox; reminder outbound fixture fails; populated composer/device acceptance is open |
| U01–U03 | `patients-accessibility.spec.tsx`; browser P09; catalog/operations integration suites                                                  | Same-data captures for every width are not independently approved                                            |
| R01–R06 | Doctor drawer/schedule-helper/My Work component tests; browser P10; doctor-identity integration                                        | Schedule fixture failures prevent broad schedule persistence acceptance                                      |
| S01–S03 | Service runtime/drawer tests; browser P11; catalog integration                                                                         | Physical date/input and visual review is not recorded                                                        |
| T01–T09 | Settings runtime/permissions/staff/provider and embedded-signup tests; browser P12; onboarding/permissions/clinic-settings integration | No live Meta operation or complete staging provider setup is claimed                                         |
| O01–O04 | Platform workspace/plans/billing tests; browser P13; plans/payments/provisioning integration                                           | Independent operator and staging acceptance pending                                                          |
| V01–V04 | Portal component/runtime/actions; browser P14; portal and mutation-security integration                                                | Premium gallery uses invalid Portal; physical cancellation/reschedule and safe areas pending                 |

## Commands and evidence boundary

- Frozen install uses pnpm 11.16.0; local Node 26.7 and pinned browser runtime
  Node 24.20 satisfy the declared Node >=24 requirement. No global Corepack
  reconfiguration was needed to use that exact pnpm version.
- Root formatting, lint, typecheck, unit and build pass. Unit total is 463.
- All 31 migrations applied to a disposable test database; database integration
  passes 13 tests and API E2E passes six tests.
- Initial full API integration is 218 passed / four failed. Three schedule
  assertions and one reminder entitlement fixture fail. Assertions have not
  been removed, production code has not been changed, and the gate is not waived.
- Chromium journeys/axe/snapshots pass on Windows and pinned Linux: 43 passed,
  one optional baseline capture skipped on each. Edge/Firefox/WebKit ten-width
  boundary checks also pass locally. The new CI browser job uses the same pinned
  Playwright 1.63.0 noble image as the Linux snapshot baseline.
- The workflow runs API E2E in `validate` and Admin E2E in `admin-browser`.
  Together these preserve the root E2E task coverage; Admin visual acceptance
  runs independently even if a backend validation step fails.
- No API, contracts, database, message adapter, RBAC or state-machine source
  changes are included. No new UI dependency, font request or CSP relaxation.
- Reduced motion is enabled in automated browser configuration; this does not
  prove manual keyboard, screen reader, 200% browser zoom or real soft keyboard.

## Actual findings and release decision

The baseline appointments toolbar hid right-hand controls at 1440px: document
width was 1494px. This frequent-operation obstruction was corrected through
the existing two-row toolbar breakpoint. Ten-width bounding-box checks and the
landscape booking focus/Escape check pass. Small metadata, brand/success colour
sharing, decorative surfaces and inconsistent heading emphasis were addressed
as presentation refinements. No unverified backend behavior was changed.

Full completion remains unproven. Test-only backend fixture repair needs the
separately requested scope decision. Hosted exact-head CI, stakeholder review,
physical Android/iPhone acceptance, manual accessibility/zoom, synthetic staging
smoke, authorized pilot and timed rollback proof require external evidence.
The prior and candidate immutable image tags, operator, timestamps and rollback
duration have not been supplied; a Git revert procedure is not that evidence.
