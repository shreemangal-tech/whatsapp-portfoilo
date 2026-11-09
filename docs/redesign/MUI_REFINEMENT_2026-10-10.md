# MUI presentation refinement — 10 October 2026

Branch: `codex/mui-app-ui`, primary checkout `D:/Project/New folder`.
The user's scope is to inspect every module's rendered images, correct awkward
UI, and preserve functionality. This package includes the MUI migration and
the subsequent responsive corrections; it does not implement backend work.

## Image-first review

Before refinements, 37 layout-review tests and 15 premium capture tests passed
on Windows Chromium. The retained [before gallery](mui-refinement/README.md)
contains 48 representative images. These cover nine directory/workspace modules
at 320/390/768/1440px, plus Auth, Dashboard, Appointments and the invalid Portal
at 390/768/1440px. Inbox appears in both capture suites and is counted once per
width. Fixtures are intercepted test data and are not used by production UI.

The layout review additionally opens Patient, Doctor and Service create/detail
drawers, Doctor hours/date exceptions, the five Settings subsections, plan
creation, payment entry, and populated Inbox. Its assertions cover actual
native MUI fields, phone font sizes, visible focus, unobscured drawer actions,
page overflow and zero serious/critical axe violations. The short Inbox
viewport check keeps the Send action reachable with a draft.

## Corrections by module

| Module                     | Review result and correction                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth and recovery          | Reduced phone hero height and spacing so sign-in is reached sooner; retained native labels, password visibility, submission and recovery behavior.                                                                        |
| Dashboard                  | Compact empty panels; empty upcoming panel no longer spans two rows; metric contents align left; setup section has its own gap; phone date actions have a stable two-column arrangement.                                  |
| Appointments and booking   | Date navigator occupies its own tablet row; view tabs and Refresh no longer overlap at 768–1024px. Existing booking modes, patient selection, pending review, dirty exit and conflict handling remain.                    |
| Inbox                      | Reviewed populated long messages, failed/read delivery status, staff reply, history keyboard scrolling and short phone viewport. Preserved its task-specific layout and existing handoff logic.                           |
| Patients                   | Crowded tablet table becomes the existing patient-card pattern in two columns; names, phone and counts remain readable and the same detail action is available.                                                           |
| Doctors                    | Corrected checkbox/radio wrappers affected by legacy span/input rules; choices sit beside their descriptions. Preserved specialization aliases and drawer keyboard/dirty-exit behavior.                                   |
| Services                   | Three compact phone/tablet summary cards; tablet table widths reserve room for Manage, with a cell-containment regression. Create/detail editors retain validation, assignments and fees.                                 |
| Settings                   | Section headings wrap deliberately; WhatsApp action no longer squeezes the description into a narrow column. All subsection fields retain permissions and focus styling.                                                  |
| Clinics, Plans and Billing | Summary facts use two columns on narrow layouts, icons sit above phone values to avoid squeezing timezone text, and plan feature tags have consistent compact spacing. Create/edit/confirmation/payment behavior remains. |
| Doctor My Work             | Shared heading can use available width; reviewed own-scope tabs, appointment actions and patient access at phone/tablet/desktop sizes.                                                                                    |
| Patient Portal             | MUI-backed controls keep native fields and allowed actions; invalid-link and populated token-status phone states are reviewed. No portal authority or request changes.                                                    |

## Shared foundation

The additional populated staff-queue review found widely separated desktop
summary/actions and uneven phone stacking. Current/waiting cards now share a
two-column grid, actions are grouped, phone controls fill their row, and entry
metadata stays beside the patient rather than under the token. The gallery
retains the original queue images and final captures at all four widths.
The deterministic browser fixture now supplies the staff session/snapshot
instead of showing a missing-fixture error behind the booking dialog.

- MUI theme owns palette and repeated button appearance. Semantic CSS and
  Tailwind tokens reference the MUI `clinic` CSS variables. Font and breakpoint
  values agree across the two systems.
- All 18 application CSS files use explicit `components` ownership; document
  defaults are in `base`. The order is `theme, base, mui, components, utilities`.
- Native adapters expose MUI button variant/color/size/loading contracts.
  Existing action classes map to explicit MUI primary/secondary/error variants.
  Redundant button appearance declarations were removed from shared CSS.
- Existing native date/time/select semantics, React Hook Form refs, input
  events, HTML validation and FormData behavior are retained. Hidden inputs stay
  native. The existing modal manager remains the single focus/inert authority.
- Screenshot capture now waits for demonstrated interactive hydration before
  injecting caret styles. Public-route SSR/hydration is checked explicitly.
  Layout screenshots reset scroll after keyboard/axe review so sticky headers
  do not appear halfway through a full-page capture.
- The pending-booking assertion holds the fixture response until the disabled
  button is observed, rather than racing a 250 ms timer. This fixes the Firefox
  test timing issue without changing production behavior or removing assertions.
  The compound queue test uses the slow-journey timeout because it performs four
  accessibility audits and image captures; individual expectations keep their
  normal timeouts.

Tailwind is available for incremental layout work. Exceptional calendar, chat
and feature layouts still use focused CSS; this package does not claim every
layout has been converted to utility classes or every custom interaction has
been replaced by a MUI component.

## Functionality and verification

The AST comparisons against `920da41` find 108 unchanged `apiRequest` calls
and 642 unchanged JSX event-handler attributes across 46 changed presentation
files. No API/backend, framework-neutral package,
database schema, authorization, scheduling or reminder implementation changes
are part of this package. OpenAPI/contracts require no update.

- Unit/component: 472 pass (Admin 206; API 150; contracts 83; database 22;
  config 10; UI 1). Admin uses two workers to avoid machine-load timeouts.
- Lint: 10 workspace tasks pass.
- Strict typecheck: 12 workspace tasks pass, including the affected Admin build.
- Admin production build: pass.
- Windows Chromium full suite: 85 pass, one optional historical seeded-database
  capture skipped. The actual UI flows use deterministic browser fixtures.
- Linux Chromium full suite: 85 pass, one optional historical capture skipped.
- Windows follow-ups: 23 affected module/booking/portal reviews, 9 heading/control
  checks, 3 portal/booking checks, 18 stable snapshot/pending-booking checks, and
  6 layout/populated-queue checks pass. The full suites predate the final focused
  corrections; these follow-ups verify the affected current implementation.
- Linux stable baseline/booking checks: 19 pass. The new queue capture test first
  used incorrect accessible button names; those were corrected. Current queue
  review passes on Chromium, Edge, Firefox and WebKit at all four widths.
- Final combined Edge/Firefox/WebKit acceptance: 90 pass (30 per browser),
  including critical journeys, navigation boundaries, SSR/hydration, the five
  responsive regressions, and populated queue review. Earlier pending-state
  timing and compound-test timeout failures were repaired as described above;
  this final combined run has no failures.
- Formatting: all Admin app/component/E2E files, package/lockfile and changed
  review/status documents pass. `git diff --check` passes.
- Persistence integration: not applicable to this presentation-only package;
  no domain/persistence code or resource was introduced or changed.

The current build contains 37 JavaScript files under `.next/static`, totaling
1,688,873 uncompressed bytes in the final production build. This is a
whole-build inventory, not a route download size or a measured performance gain.
No new fonts, CDN requests, paid MUI X packages or production mock data were added.

## Acceptance limits

Automated browser fixtures verify the UI contracts and rendered states. They do
not constitute hosted deployment, live Meta-provider acceptance, production
database testing, physical-device keyboard testing or independent design sign-off.
Earlier backend integration/release findings remain separate from this UI task.

## Completion audit

| User requirement                    | Current evidence                                                                                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inspect module images before fixing | Before runs pass; 48 retained main images and four original populated queue captures precede the corresponding corrections.                                                                     |
| Correct awkward UI across modules   | Module findings above, 48 matched after images, additional drawer/booking/portal/queue captures, viewport/axe checks and five targeted layout regressions.                                      |
| Preserve existing functionality     | 108 API calls and 642 event handlers unchanged; native adapter tests; existing component/domain tests; booking, conflict, dirty exit, queue, permissions, recovery and portal browser journeys. |
| Complete checks and documentation   | Unit 472; lint/typecheck/build/format pass; Windows/Linux Chromium and final 90 cross-browser checks; ADR 022 and Implementation Status updated.                                                |

Local UI scope is complete. Deployment, backend integration repair and independent
physical-device/design acceptance remain separate release work.
