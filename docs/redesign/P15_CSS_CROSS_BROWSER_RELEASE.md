# Secure UI Redesign — P15 CSS and Cross-Browser Release

## Local implementation

- Removed the late `desktop-polish.css` and `settings-states.css` cascade
  layers and moved their rules into the owning booking, dashboard, shell, and
  Settings modules.
- Renamed the remaining Doctor and Platform supplements to the focused
  `doctor-forms.css` and `platform-setup.css` modules. A unit guard rejects any
  future root stylesheet containing `repair` or `polish` in its name/import.
- Added executable shell checks at 320, 375, 767, 768, 1023, 1024, 1279, 1280,
  and 1440px. Chromium attaches evidence at the six transition boundaries.
- Added Chromium, Microsoft Edge, Firefox, and WebKit projects. CI installs all
  four engines and runs the complete Chromium suite plus the focused boundary
  matrix in the other engines.
- Added explicit modal return-focus targets for booking entry points so Safari
  and WebKit restore the opener even when pointer activation does not focus the
  clicked button.

## Evidence recorded on 2026-09-25

- Chromium boundary matrix: pass.
- Microsoft Edge boundary matrix: pass.
- WebKit boundary matrix: pass.
- Firefox full deterministic suite: 24 passed in the pinned
  `mcr.microsoft.com/playwright:v1.63.0-noble` Linux runtime. The downloaded
  Windows runtime still cannot start on this host because Windows side-by-side
  activation fails for `mozglue`; a forced reinstall produced the same host
  failure before test execution.
- Chromium full suite: 24 passed and the opt-in baseline capture was skipped as
  designed. Microsoft Edge and WebKit deterministic suites: 24 passed each,
  including the nine-width boundary matrix.
- Repository lint, typecheck, unit, production build and production dependency
  audit: pass. The complete unit run includes 43 Admin files / 162 tests and 37
  API files / 144 tests.
- All 31 migrations applied to disposable database
  `clinic_ui_redesign_p15_test`; 13 database integration, 216 API integration,
  and 6 API E2E tests pass. Existing clinic data was not used or modified.

## Staging and physical-device release checklist

P15 is not releasable until an authorized operator records each item below
against the exact candidate commit. Use synthetic clinic/patient data for every
screenshot or recording.

- [ ] Hosted CI passes the exact candidate commit, including Firefox and WebKit
      (the equivalent pinned Linux Firefox boundary test passes locally).
- [ ] Staging smoke passes for Owner, Receptionist, Doctor, and Platform Owner.
- [ ] Android Chrome at 320/360/390px: bottom navigation, booking, Inbox
      composer with software keyboard, queue actions, Settings, and portal.
- [ ] iPhone Safari at 320/375/390px: safe areas, software keyboard, drawers,
      portal verification, cancel/reschedule, and token refresh.
- [ ] Desktop Edge, Firefox, Chrome, and Safari/WebKit: keyboard navigation,
      modal focus/restore, tables, drawers, printing/zoom where applicable.
- [ ] 200% zoom and reduced-motion checks pass without hidden actions or
      horizontal page overflow.
- [ ] No production patient record, access token, temporary password, portal
      link, or Meta credential appears in evidence.
- [ ] Product owner/reception pilot signs off the booking, Inbox, queue, Doctor,
      Settings, and patient-portal critical journeys.

## Rollback proof required for sign-off

1. Record the candidate image/tag and the immediately previous compatible
   immutable image/tag.
2. Confirm all migrations are forward-compatible with that previous image;
   database rollback remains restore/forward-fix only.
3. Deploy the candidate through the existing readiness-gated route and run the
   critical smoke checks.
4. Exercise the documented application rollback in staging, verify readiness,
   sign-in, booking read, Inbox read, and portal invalid-link behavior, then
   return to the candidate.
5. Attach timestamps, operator, exact commit/images, smoke results, and rollback
   duration to the release evidence. Do not claim rollback proof from this
   checklist alone.
