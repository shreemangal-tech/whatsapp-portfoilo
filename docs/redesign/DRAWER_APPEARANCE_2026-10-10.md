# Drawer and app background refinement

Implemented on `codex/mui-app-ui` at the user's request.

## Behavior

- Wide desktop navigation switches between the labeled sidebar and an icon rail.
  The choice survives navigation between modules. Accessible names, selected-page
  semantics and permission-filtered destinations remain available in either view.
- Tablet navigation retains its compact rail; phones retain the existing bottom
  navigation and More menu.
- The navigation size toggle is icon-only, with an accessible name and hover
  tooltip. Its desktop hit target remains at least 44px.
- Shared detail/create drawers expose Expand drawer and Restore drawer width on
  tablet and desktop. Expansion preserves form values, pending operations, nested
  confirmation dialogs, Escape handling and focus restoration. Phone drawers
  remain full width and omit the resize action.
- A local original SVG of hospital, clinician, stethoscope, first-aid case and
  communication outlines supplies
  the light background across the authenticated canvas, login, patient portal,
  drawer bodies and Inbox history. Cards, inputs and tables keep clear surfaces.
  There are no remote images, extra image dependencies or business-data fixtures
  in production code.

## Implementation

`ClinicWorkspace` owns the navigation presentation state. `ModalSurface` owns the
drawer width state and augments the existing direct drawer header without adding
a second modal, focus trap or portal. Existing focus/inert/dirty-close logic remains
in place. The existing `shell-v2.css` owns shared appearance; the root cascade
still has 18 imports. `public/clinic-pattern.svg` is a decorative CSS background.
This package changes no API requests, domain rules, permissions, database schema,
contracts or OpenAPI definitions; no architectural deviation is required.

## Button and background follow-up

The user reported buttons rendering as plain text and requested a more visible
medical background. A fresh local browser load rendered MUI controls correctly;
the specific cause in the user's existing tab was not reproduced. Shared static
CSS now preserves MUI button variant colours, borders, sizing, disabled states
and focus affordances when generated Emotion styles are unavailable. A browser
regression deliberately removes Emotion style elements and checks the primary
fill, white text, secondary border and password-recovery action.

The medical outlines use a 300px tile and slightly thicker strokes. After reviewing
the 24% opacity version, the user requested the earlier light appearance: stroke
opacity is now 10%, retaining all medical icons and the corrected button styles.

Follow-up checks: root lint (10 tasks), typecheck (12 tasks), Admin production
build and 208 component tests pass. The complete Windows Chromium suite passes
91 cases with one optional capture skipped, including booking, permissions,
drawer state, recovery, keyboard navigation, module reviews and axe checks.
Linux Chromium passes 19 visual, SSR, control and responsive tests; the missing
generated-style regression also passes separately in Edge, Firefox and WebKit
(3 cases). Windows/Linux visual baselines are intentionally refreshed without
changing their tolerances. The screenshots below show the revised pattern and buttons.

The later opacity-only adjustment passes root lint, typecheck, Admin build,
2 CSS architecture unit checks and all 3 drawer/background browser journeys.
Rendered previews are updated to the preferred light appearance.

## Icon toggle cleanup (2026-10-11)

2026-10-11 cleanup: removed the visible navigation caption and its unused span
styling. A TypeScript import/reference scan of Admin app/components/lib and a
repository text search confirmed `components/api-health.tsx` had no callers; it
was removed along with its obsolete hosting-guide entry. Other application
modules remain in use. No API or domain behavior changed.

Cleanup verification: root lint and strict typecheck pass, including Admin build;
8 control/CSS unit tests and 3 drawer/navigation/background browser journeys pass.
Persistence integration and OpenAPI changes are not applicable to this cleanup.

## Sidebar header refinement (2026-10-11)

The icon-only navigation toggle now sits beside the clinic logo and text within
one header row. The divider follows the complete header; a 1rem gap leads into
navigation. The collapsed desktop rail stacks the logo and toggle, while tablet
and phone navigation retain their existing behavior. Accessible names, keyboard
focus and expand/collapse state are preserved.

A browser geometry regression checks vertical alignment and prevents overlap
with branding. Four Chromium journeys pass, covering responsive navigation,
accessible collapse/expand, drawer edits and shared backgrounds. Lint, strict
typecheck, Admin production build and 8 control/CSS unit tests pass. Persistence
integration, API contracts and an architectural deviation are not applicable.

[Expanded sidebar preview](drawer-appearance/expanded-navigation.png)

## Initial drawer verification

- Root lint: 10 tasks pass.
- Root strict typecheck: 12 tasks pass, including the Admin production build.
- Admin unit/component tests: 208 pass across 50 files, including drawer value
  preservation and omission of the resize control on phones.
- Windows Chromium workflow/visual suite: 88 pass, one optional baseline capture
  skipped, and one Settings 320px review timed out under concurrent browser load.
  A final single-worker run passes that review and all three new drawer/background
  journeys (4 pass). The aggregate covers all 90 applicable current test cases.
- Linux Chromium: 20 pass, covering new controls/background loading, public and
  authenticated visual review, axe, appointment toolbar boundaries and landscape.
- Linux Edge, Firefox and WebKit: 9 pass with one worker, covering each browser's
  navigation boundaries and both drawer/navigation state journeys. An earlier
  concurrent run timed out during page loading/login; the isolated rerun resolves
  those failures without weakening assertions or timeouts.
- Windows/Linux desktop Dashboard and Appointments baselines intentionally
  refreshed. Existing screenshot tolerances remain unchanged.
- Changed source/document formatting and `git diff --check`: pass.

Database integration is not applicable to this presentation-only package; real
domain persistence was not changed. Browser tests use isolated deterministic API
fixtures and do not exercise production WhatsApp or clinic data.

## Rendered evidence

Screenshots use synthetic test clinic records. Source-native SVG decoration is
shared by every clinic and platform workspace, and the public portal. Clear
headers, cards, input surfaces and footer actions remain readable.

| View                                     | Screenshot                                            |
| ---------------------------------------- | ----------------------------------------------------- |
| Collapsed navigation and Services canvas | [Preview](drawer-appearance/collapsed-navigation.png) |
| Expanded drawer with an unsaved edit     | [Preview](drawer-appearance/expanded-drawer.png)      |
| Login canvas                             | [Preview](drawer-appearance/login-background.png)     |
| Portal unavailable state                 | [Preview](drawer-appearance/portal-background.png)    |
