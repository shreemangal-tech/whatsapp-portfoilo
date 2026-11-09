# MUI and Tailwind implementation review

Date: 2026-10-10
Branch: `codex/mui-app-ui`
Scope: review and recommendations requested by the user, before further UI changes.

This is the initial review. The subsequent authorized image-first corrections
are recorded in [the refinement report](MUI_REFINEMENT_2026-10-10.md). Several
foundation findings below have since been corrected; retain this document as
the rationale rather than a description of the final implementation.

## Conclusion

MUI is integrated across the presentation layer, but the migration primarily
substitutes controls while preserving the existing CSS and interactions. It does
not yet give the app a coherent MUI-based design system. Tailwind is configured,
but existing layouts still rely mainly on custom stylesheets. The next work
should establish clear ownership, then improve one complete workflow at a time.

## Evidence and limits

- Inspected root layout/provider, theme, native adapters, shared design system,
  modal manager, specialization combobox, Services table/filter implementation,
  appointment workbench and relevant shell/dashboard/feature CSS.
- The root imports 18 application CSS files, totaling 14,033 source lines.
  `globals.css` alone has 4,057 lines. These counts indicate maintenance scope;
  they do not measure shipped CSS size or prove all rules are redundant.
- The theme repeats palette/font values already defined in global CSS. There is
  no `@theme` bridge, explicit MUI CSS-variable configuration, or shared
  breakpoint configuration in the inspected foundation.
- Reviewed saved MUI browser captures for Dashboard at 1440px, Appointments at
  390px, and Inbox at 1440px. These use deterministic test fixtures and mostly
  empty states. They are not evidence of current production records or a fresh
  live-browser review of every screen.
- Consulted current official MUI integration/component documentation and MDN
  cascade documentation. This review changes no application behavior and reruns
  no tests; earlier migration verification remains separate.

## Findings

### High: CSS ownership obscures both libraries

`material-provider.tsx` enables the MUI CSS layer and `globals.css` declares the
documented Tailwind layer order. That integration foundation is appropriate.
However, most legacy application rules remain outside named layers. Normal
unlayered author declarations outrank normal layered declarations, including
MUI and Tailwind utilities. Adding a utility does not necessarily make it win.

Move styles incrementally into explicit ownership: base rules for document
defaults, MUI theme for control appearance, components layer for exceptional
workflow styles, utilities for layout. Do not wrap all legacy CSS in one pass:
changing cascade precedence across the app requires screen/state verification.

### High: adapters restrict useful MUI contracts

`MaterialButton` exposes native button attributes, not MUI variant/color/size
or loading options. Shared `Button` maps primary/secondary/danger to CSS class
names instead of MUI props. `MaterialInput` is an InputBase with a
`display: contents` root; labels/help/errors are implemented separately in
`Field`. This preserves existing DOM/ref/event contracts but keeps most MUI
field composition and state styling unused.

Create deliberate application primitives that expose supported MUI contracts:
AppButton, AppTextField, AppSelect, SearchField, StatusChip and FormSection.
Map existing business-facing variants to MUI variants/colors. Integrate
React Hook Form at the boundary, retaining Zod validation, names, refs,
onBlur, submit behavior and accessible error associations. Retain native
date/time/select controls where they serve the workflow well; choose per field.

### High: design values have multiple authorities

Palette and fonts are repeated between `material-theme.ts` and `globals.css`.
The theme uses one 10px shape radius while CSS distinguishes control/card/dialog
radii. Shell and feature media queries use several independent thresholds.

Establish one semantic token source for colors, typography, spacing, radii,
elevation, motion, z-index and breakpoints. Expose it to MUI and Tailwind. MUI
CSS variables plus Tailwind `@theme inline` are a documented bridge; alternatively
generate both from shared typed tokens. Choose one approach and test SSR before
adopting it. Preserve clinic timezones and backend formatting contracts.

### Medium: custom interactions remain after the migration

Shared Tabs still implement keyboard navigation over MaterialButton. The
specialization combobox still implements filtering, active options, blur timing
and keyboard selection manually. ModalSurface wraps the existing custom
focus/inert/scroll-lock manager in Box and Paper.

Evaluate MUI Tabs, Autocomplete, Menu, Dialog and Drawer where they remove
duplicated interaction infrastructure. This is a controlled replacement, not an
instruction to nest MUI behavior inside the existing manager. Use one focus
manager, preserve dirty-exit confirmation, alias matching, Escape ordering,
nested-modal behavior and focus return. Autocomplete portals must be tested
inside drawers/dialogs so options do not become inert or unreachable.

### Medium: visual consistency has not improved workflow density enough

The saved Dashboard capture has a tall empty upcoming-appointments panel and
two large empty conversation/failure panels. The phone Appointments capture
stacks doctor summary, date navigation, view mode, search, filters and refresh
above the results. This is an opportunity to reduce work before the user reaches
the main content, rather than merely change component styling.

Dashboard: compact empty states, prioritize actionable items, use consistent
metric cards, avoid decorative charts without useful authoritative data.
Appointments: emphasize booking/date/results, move secondary filters into a
phone filter sheet, retain visible active-filter summary and timezone context.
Inbox: preserve its task-specific conversation layout, make handoff/reply/window
and delivery state easy to distinguish, and test populated/long-message states.

### Medium: tables need a shared operational pattern

Services and Appointments now use MUI Table elements, while toolbars, filtering,
row actions and density remain feature-specific. Element replacement alone does
not add sorting, pagination, sticky headers or better phone presentation.

Build a reusable table pattern with accessible headers, loading/empty/error
states, permission-aware actions and explicit server/client paging ownership.
Use phone cards when they fit the job. Consider community Data Grid only for
directories with a measured need for grid interactions or virtualization. Do
not fetch an entire tenant dataset to implement client paging, and do not
silently change API sorting/filtering behavior. Verify licensing for each
chosen MUI X feature; advanced offerings include commercial tiers.

### Medium: documentation and acceptance lag the migration

Implementation Status still describes the earlier custom UI package. Current
MUI changes are uncommitted, and cross-browser/Linux visual acceptance remains
pending from the migration. Update the status and migration evidence before
calling the app-wide work complete. Existing screenshot passes confirm tested
appearance, not that the app now makes full use of MUI.

## Responsibility model

| Concern                                                      | Owner                              |
| ------------------------------------------------------------ | ---------------------------------- |
| Button/input/menu/dialog appearance and interaction          | MUI through application primitives |
| Grid/flex layout, gaps, responsive arrangement               | Tailwind using shared tokens       |
| Brand, typography, spacing and breakpoints                   | One shared token source            |
| Calendar/queue/chat behavior and exceptional presentation    | Focused feature modules/CSS        |
| Booking rules, permissions, tenancy, requests and validation | Existing domain/services/contracts |

Use theme variants/overrides for repeated control styling; Tailwind for layout;
`sx` for genuinely component-specific dynamic styles. Avoid assigning the same
property to all three. A professional clinic app should retain its identity and
task-specific workflows while using the libraries consistently.

## Recommended implementation order

1. **Foundation:** shared tokens, explicit cascade ownership, MUI-aware primitive
   contracts and a states gallery. Acceptance: primary/secondary/danger/loading
   buttons, invalid/disabled/read-only fields, status chips, keyboard focus and
   SSR appearance are consistent at phone/tablet/desktop sizes.
2. **One representative vertical slice:** Services directory plus create/detail
   drawer. It exercises search, filters, table/cards, validation, status,
   permissions and dirty exit. Compare behavior and visuals before expanding.
3. **Shell and forms:** navigation, auth, Doctors and Settings adopt the proven
   primitives; replace redundant interactions individually with focused tests.
4. **Operational workspaces:** Appointments and Inbox improve content density
   and phone workflows while preserving existing booking/handoff contracts.
5. **Remaining surfaces:** Dashboard, Patients, doctor workspace, platform
   administration and Portal. Use appropriate density per audience.
6. **Completion:** remove proven-unused CSS, measure production route payloads,
   refresh intentionally changed snapshots, complete browser/accessibility
   checks, and update implementation status and acceptance evidence.

For each slice, exercise populated, empty, loading, failed, read-only, long-text
and permission-restricted states; keyboard use; 320/390/768/1440px layouts;
relevant unit/component tests; critical E2E; lint; strict typecheck; and build.
Do not call cross-browser acceptance complete until the required runtimes run.
No backend/schema/API change is proposed by this review.

## References

- [MUI with Tailwind CSS v4](https://mui.com/material-ui/integrations/tailwindcss/tailwindcss-v4/)
- [MUI theme components](https://mui.com/material-ui/customization/theme-components/)
- [MUI TextField](https://mui.com/material-ui/react-text-field/)
- [MUI Autocomplete](https://mui.com/material-ui/react-autocomplete/)
- [MUI Dialog](https://mui.com/material-ui/react-dialog/)
- [MUI X licensing](https://mui.com/x/introduction/licensing/)
- [MDN cascade layers](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@layer)
