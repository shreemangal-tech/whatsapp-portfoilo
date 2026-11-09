# Shared headers and typography — 2026-10-11

## Changes

The shared clinic and platform header now pairs a small workspace context with
a stronger module title. Clinic membership selection has a compact bordered
surface, while platform clinic management keeps the clinic name and an outlined,
single-line All clinics action. The account area has its own divider and bounded
text, so long names cannot push actions outside the header. Narrow layouts stack
context deliberately; the existing avatar and Sign out action remain reachable.

The font stack is now explicitly defined in base CSS, with Segoe UI followed by
local system sans-serif fonts. Tailwind and MUI reference the same token. No
font download, external asset or CSP change is required. The previous compiled
Tailwind theme also included its font variable; this change makes token ownership
explicit and selects one consistent local font rather than assuming Inter exists.

Shared page titles use a less compressed line height and letter spacing, while
section labels have calmer tracking and weight. MUI body, heading, subtitle and
caption variants use the same size/line-height hierarchy. The patient portal
brand header uses the shared hierarchy and divider as well. Feature-specific
calendar, chat and data layouts retain their own presentation rules.

Following the user's latest readability feedback, desktop header titles are 24px,
phone titles are 20px, and workspace/context labels and clinic names are 16px.
Account names are 16px and account role text is 14px. Shared captions outside
the header retain their existing scale. The account area becomes avatar/action-only below 1280px, giving clinic
context enough room without widening the existing sidebar rail breakpoint.

Navigation, clinic switching, platform return, logout, dirty-close guards, APIs,
permissions and domain logic are preserved. ADR 022 still applies; no architectural
deviation, OpenAPI update or persistence integration is needed.

## Verification

- New browser checks cover owner, doctor and platform header geometry and fonts
  at 320, 390, 768, 1101 and 1440px.
- A long-name platform clinic check verifies non-overlap and the single-line
  All clinics action, then returns to administration.
- Login and public portal checks verify the explicit sans-serif font.
- Existing responsive, drawer, module layout and accessibility reviews cover
  the shared changes across the application.
- Root lint: 10 tasks pass. Strict typecheck: 12 tasks pass, including the Admin
  production build. All 208 Admin unit/component tests pass.
- Windows Chromium: all 71 applicable cases are covered by the 70-case passing
  review and the final corrected header rerun. The original doctor header test
  omitted the catalog API fixtures and expected the navigation label as a page
  heading; it now loads the doctor workspace and checks its real heading.
- Linux Chromium: all 22 applicable cases are covered by 21 passing visual/header
  checks and the corrected 5-case header rerun. Firefox and WebKit each pass the
  same 5 final header checks.
- The final Windows Chromium/Edge header run passes all 10 checks, including
  the earlier 20px/18px title and 14px context-label size assertions. The latest
  readability follow-up updates those assertions to 24px/20px and 16px.
- Windows and Linux Chromium visual baselines are intentionally refreshed for
  larger text and the shared header changes; screenshot tolerances are unchanged.
- The latest readability follow-up passes all 16 Windows Chromium/Edge header
  and field cases after rerunning one Edge case interrupted by a suspended network.
  Six dashboard/appointment visual cases pass with the updated Windows baselines;
  the same six Linux baselines are refreshed for the intentional header sizes.
  Root formatting, lint, strict typecheck/build and all 474 unit tests pass with
  the patched dependencies recorded in the field/CI report.
- Linux Firefox and WebKit pass all 18 header, field and navigation boundary
  checks with the final sizes. The rendered evidence below is refreshed from
  the Firefox run.

Browser screenshots and API fixtures contain synthetic records only.

## Rendered evidence

- [Platform desktop](header-typography/platform-desktop.png)
- [Managed clinic on tablet](header-typography/clinic-tablet.png)
- [Managed clinic on phone](header-typography/clinic-phone.png)
