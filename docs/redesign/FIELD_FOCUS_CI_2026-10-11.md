# Input/select focus and CI formatting — 2026-10-11

## Problem and change

The reported clinic search showed a square outline on the inner input within an
already bordered rounded search surface. Existing searches and number/unit
fields could combine a feature-level focus shadow with the global input outline.

All three shared MUI adapters now mark text inputs, selects and textareas with
`clinic-text-control`, retaining caller classes, native refs, values, constraints,
events and labels. Hidden inputs and checkbox/radio adapters retain their existing
behavior. Composite controls use `clinic-field-frame`: a single 3px rounded focus
outline encloses the icon/input or number/unit surface. Inner controls have no
extra border, outline or shadow. Standalone controls retain their own visible 3px
focus indicator, with consistent 2px spacing and no extra focus shadow. Invalid
fields retain the red border and focus indicator.

Composite field coverage includes platform Clinics/Plans/Billing searches,
Patients, Doctors, Services, Inbox and Appointments searches, booking patient
lookup, doctor service search, service fee/duration/unit inputs, booking-rule
number inputs and the shared clinic picker. Login, recovery, portal, ordinary
forms and drawer fields use the same adapter focus styling.

No business logic, API contract, permission rule, persistence or data migration
was changed. ADR 022 continues to apply. Keyboard focus is verified on the
actual visible field or its composite surface, never merely removed.

## GitHub failure evidence

[CI run 37665377146](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/actions/runs/37665377146)
failed its **Check formatting** step on `main` commit
`9c96bff4fd311110ff857a690effcec31330aa0b`. The Lint step was skipped.
The failing files were `docs/PERMISSION_PLAN_FIXES_DEEP_AUDIT_REPORT.md` and
`docs/UI_UX_RESPONSIVE_AUDIT_REPORT.md`. Both reports are correctly formatted on
the current branch.

The Windows checkout additionally reported 60 formatting failures from CRLF
line endings. Repository formatting was applied, and `.gitattributes` now uses
automatic text detection with LF endings to keep Windows and Linux consistent.
Binary assets retain binary handling. No lint, formatting, test or CI gate was
removed or weakened.

## Verification

- Local repository formatting, lint, strict typecheck, build and unit suites pass.
- Adapter checks preserve existing classes as well as the shared marker and
  native form contracts; checkbox/hidden input behavior is preserved.
- The existing 36 module viewport reviews now inspect every visible text/select
  field for visible focus and reject duplicate inner borders/outlines in framed
  fields. Reviews include add/details drawers, doctor schedule tabs, five Settings
  sections, plan creation, payment entry and Inbox composition.
- Dedicated browser regressions cover the reported clinic search at
  320/390/768/1440px, working search filtering, standalone login inputs/password
  toggle and error-border focus.
- Windows Chromium: 64 module/layout/visual checks pass, plus 3 dedicated field
  regressions. Edge passes the same 3 field regressions. Linux Chromium, Firefox
  and WebKit pass all 9 dedicated field checks. Existing visual baselines pass
  without changing tolerances or refreshing images.
- The CI local-only fixture TypeScript check and changed-source formatting pass.

[Desktop focus preview](field-focus/clinic-search-desktop.png) ·
[Phone focus preview](field-focus/clinic-search-phone.png)

Browser screenshots and fixtures use synthetic records. Database integration
and OpenAPI updates are not applicable to this presentation/checkout package.
Live hosted CI verification is available in
[review PR #29](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/pull/29).

## CI follow-up

Run 38117455196 passed formatting, lint, strict typecheck and unit tests, then
reported production dependency advisories. Same-major patch upgrades pin Next.js
and its ESLint config at 16.3.8, fast-uri at 3.1.7, proxy-addr at 2.0.8,
source-map-js at 1.2.2 and sharp at 0.35.5. The production audit now exits
successfully with no high or critical findings; three moderate findings remain.
No audit threshold is changed. API dependencies are covered by the repository
tests and hosted persistence/API integration checks.

The same run passed all Chromium journeys and WebKit/Edge boundaries, but
Firefox could not launch: `/github/home` belonged to pwuser while Actions ran
as root. The browser step now assigns that directory to its current UID/GID
before running the unchanged four-browser suite. No browser, assertion or
retry gate is removed.

Hosted run 38119261203 then exposed stale integration fixture setup: a schedule
replacement omitted `scheduleMode: CUSTOM`, so it correctly preserved inherited
hours; a reminder-only plan omitted the required appointment capabilities.
The fixtures now specify custom mode and derive the reminder feature dependencies
from the shared contract. All original success, invalid-replacement, tenant,
audit and delivery assertions remain. No production service or permission rule
changes. All 25 affected integration cases pass against a separate local test
database populated with the existing migrations.
