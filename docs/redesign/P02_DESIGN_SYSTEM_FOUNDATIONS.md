# Secure UI Redesign — P02 Design-System Foundations

## Outcome

P02 establishes the shared visual and interaction foundation for the remaining redesign phases without changing a domain API, authorization rule, workflow state, or stored record. The foundation is application-local because the current `@clinic/ui` package is a framework-neutral utility package; moving React/Next presentation primitives into it would broaden its runtime and build contract unnecessarily.

## Foundation delivered

### Tokens and typography

`app/globals.css` now defines semantic tokens for:

- page, surface, subtle surface, text, muted text and border colours;
- primary, success, warning, danger and information states with paired tints;
- 12/14/16/20/28px type steps and shared line heights;
- 4/8/12/16/24/32px spacing;
- control, card and dialog radii;
- focus colour and restrained motion timing.

Compatibility aliases keep existing feature CSS working while modules migrate in their planned phases. The operational page background is now the flat cool off-white foundation rather than the former decorative gradient.

### Shared primitives

`components/ui/design-system.tsx` provides:

- `PageHeader` with a single title hierarchy, supporting copy and action area;
- `Button` variants for primary, secondary, quiet and destructive actions;
- `Field` with programmatic label, help, error, `aria-describedby` and `aria-invalid` wiring;
- `StatusBadge` with visible text in every tone so meaning never relies on colour alone;
- `StatePanel` for empty, loading and error presentation with the correct live-region role;
- `Tabs` with a labelled tablist, linked panels, roving tab stop and Arrow/Home/End behavior.

`ModalSurface` remains the single modal/dialog primitive. Its existing modal semantics, Escape behavior, focus trap, body scroll lock and focus restoration now have focused regression tests. Feature-specific custom modal migration remains in P04, where booking behavior can be protected by its complete flow tests.

## Contrast corrections

The sidebar group label now uses a readable 12px token and an opaque muted-sidebar colour. The brand mark uses the stronger primary-hover teal on its light teal background. The P01 axe exception was deleted; authenticated desktop, signed-out phone, patient portal, and the isolated component preview now pass with no serious or critical axe exceptions.

## Isolated preview

`/design-system-preview` renders the complete foundation in development only and returns the application not-found state in production. It loads no API, clinic, patient or appointment data. The browser test records desktop and 375px phone screenshots, checks the approved core tokens, verifies a 44px primary control, exercises keyboard tab navigation, checks phone overflow and runs axe at both widths.

## Verification

- Admin lint: pass
- Admin typecheck: pass
- Admin unit: pass — 38 files, 139 tests
- Admin Chromium: pass — 8 deterministic tests, 1 guarded local baseline capture skipped
- Serious/critical axe exceptions: none
- Admin production build: pass
- Focused formatting and diff check: pass

## P02 exit decision

- Semantic tokens and compatibility aliases: complete
- Type, spacing, radius, focus and motion foundations: complete
- Page header, buttons, fields, statuses, state panels and tabs: complete
- One modal and one tabs strategy: selected and regression-tested
- Development-only isolated preview: complete
- Desktop and phone a11y/visual evidence: complete
- Domain/API changes: none

P03 is next: migrate the application shell and role-aware navigation onto this foundation while preserving server-derived permissions, tenant context, URL history and unsaved-change behavior.
