# UI correction follow-up — 9 October 2026

The user clarified that the task is to correct the UI. This follow-up stays on
`codex/premium-clinic-ui` and changes only Admin presentation, accessibility,
keyboard interactions and UI tests. Backend fixture repair and release rollout
are separate work, not blockers for this UI correction package.

## Issues found and corrected

- The phone clinic selector used 14px text. Directory searches and Settings
  fields also defeated their mobile sizing through CSS specificity. The actual
  controls now render at 16px on phones; shared form values use readable 16px
  text on desktop as well.
- The plan editor retained a desktop drawer gutter at 320px and its form fields
  extended past the visible right edge. Shared drawers now fill the phone width,
  constrain grid children and keep footer actions visible with safe-area padding.
- Module CSS suppressed the shared keyboard focus outline on searches and form
  controls. Those overrides are removed so the semantic 3px focus ring applies.
- The Inbox calculated its height separately from the header and phone navigation.
  This could hide Send behind the bottom navigation. Its main area now uses flex
  sizing, reserving the navigation and safe area and allowing history to scroll.
- Long uninterrupted references escaped message bubbles. Message content and
  metadata now wrap within the bubble without changing the stored message.
- Provider-confirmed Delivered and Read labels now use the operational success
  colour instead of the brand accent. A browser regression checks the Read label
  and its success colour against a provider-confirmed fixture.
- Populated message history was not keyboard-scrollable in Safari. The existing
  politely announced message log is now focusable, with an inset focus outline.
  Incoming messages still do not take keyboard focus.
- An empty doctor specialization popup had an invalid listbox child. It now
  exposes a disabled No matches option and an accessible listbox name. Enter
  without a result is consumed, Escape closes the popup before the drawer, and
  the first ArrowDown no longer skips the first available result.
- The application error screen claimed that data had not changed, which a failed
  render cannot prove. Its guidance now asks users to check the result of a save
  before retrying it.

## Review and regression coverage

`ui-layout-review.spec.ts` reviews Patients, Doctors, Services, Settings, populated
Inbox, Clinics, Plans, Billing and Doctor My Work at 320, 390, 768 and 1440px.
It also opens add/detail drawers, doctor hours/date exceptions, every Settings
section, plan creation and the payment drawer. All data is intercepted synthetic
test data; no production feature uses those fixtures.

The 36 cases check actual field bounds, phone text size, keyboard focus, unobscured
drawer footer actions, message wrapping, keyboard history scrolling and axe
serious/critical findings. The 390px Inbox case also checks a 520px-tall viewport
with a retained draft and reachable Send action. A short emulated viewport is
useful regression evidence; it is not physical soft-keyboard acceptance.

Three focused specialization tests protect empty-result Enter, popup-first Escape
and first-result ArrowDown. The existing invitation UI test now waits for the
asynchronously mounted email field before editing it; its request assertion is
unchanged. Existing booking, queue, permission and portal browser checks remain.

## Verification

- Root lint, typecheck and production build: pass.
- Root unit tests: 466 pass, including 200 Admin tests in 49 files.
- Expanded UI review: all 36 viewport cases and the provider Read status case pass.
- Full Chromium journeys, axe and screenshot comparison: 80 pass / one optional
  capture skipped on both Windows and pinned Playwright Linux.
- Ten-width navigation boundaries: pass on Chromium/Edge on Windows and
  Edge/Firefox/WebKit in the pinned Linux runtime.
- Focused Doctor, Inbox and Plans review: 24 cases pass across Firefox and WebKit.
- Screenshot comparisons pass after intentional regeneration of the two changed
  phone-header baselines on each OS; thresholds were not weakened.
- Persistence/domain integration: not applicable; no persistence/domain changes.
  Earlier release integration findings remain separately documented.

A simultaneous Windows/Linux run hit four Linux startup timeouts in existing
tests. The final Linux verification passed separately with two workers, preserving
the existing timeouts, assertions and screenshot thresholds.

No API, OpenAPI, contract or database changes are required. No new runtime
dependency or ADR is needed. These are local UI checks, not a deployment,
physical-device acceptance or production release claim.

## Reviewed synthetic captures

| Surface                   | Capture                                                                         |
| ------------------------- | ------------------------------------------------------------------------------- |
| Populated Inbox at 320px  | [Wrapped messages and visible composer](premium/followup/Inbox-320.png)         |
| Short phone viewport      | [Retained draft and reachable Send](premium/followup/Inbox-390-short.png)       |
| Plan creation at 320px    | [Full-width drawer and contained fields](premium/followup/Plans-create-320.png) |
| Doctor date exceptions    | [Readable phone form](premium/followup/Doctor-exceptions-390.png)               |
| Service creation          | [Phone editor and footer](premium/followup/Service-add-390.png)                 |
| Clinic Settings on tablet | [Form hierarchy and values](premium/followup/Settings-clinic-768.png)           |
| Payment recording         | [Phone drawer and visible footer](premium/followup/Payment-390.png)             |
