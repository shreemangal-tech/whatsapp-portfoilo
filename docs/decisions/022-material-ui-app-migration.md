# ADR 022: MUI presentation with preserved native control contracts

Status: Accepted by the user's explicit request to implement MUI throughout the app.

## Context

The earlier UI plan retained custom primitives. The user subsequently requested
Material UI across the application and explicitly required preserving existing
functionality. This request changes the presentation-library decision, while
ADR 021 and all domain, permission, tenancy and API contracts continue to apply.

## Decision

- Pin MIT-licensed `@mui/material` and `@mui/material-nextjs` at 9.4.0, with
  Emotion React/cache 11.14.0 and styled 11.14.1. Their installed peer contracts
  support the existing Next.js 16 and React 19 versions.
- Use the official Next.js 16 App Router cache provider to stream Emotion styles
  into the head. Enable the `mui` CSS layer and declare Tailwind's layer order.
  Document defaults live in `base`, MUI owns shared control appearance, and
  existing workflow CSS lives in `components`. Tailwind utilities follow those
  layers and can own responsive arrangement without an unlayered override.
- Apply one clinic-colour theme at the root, including login, staff workspaces,
  Platform Owner and patient portal. Keep the local system font stack, existing
  Lucide icons, responsive layouts and reduced-motion policy; add no font/CDN
  requests and do not relax CSP.
- Expose MUI palette CSS variables with the `clinic` prefix to semantic CSS
  aliases and Tailwind `@theme inline`; share the font and breakpoint values.
  Map primary, secondary and destructive actions to MUI variant/color props.
  Preserve exceptional calendar/chat/card styling in focused feature CSS.
- Replace screen buttons, inputs, native selectors, textareas, cards and tables
  with MUI-backed controls. InputBase and NativeSelect preserve native browser
  date/time/select semantics and form-library refs. Checkbox/Radio retain native
  input names, values and change events. Hidden inputs remain native metadata.
- Preserve all handler bodies, permissions, state transitions, API calls,
  native labels/roles/validation, dirty-close and focus-restoration behavior.
  ModalSurface uses MUI Paper/Box while retaining its tested focus/inert manager;
  do not introduce a second Dialog focus trap or portal.
- Keep UI primitives inside Admin. Do not add paid MUI X components or move
  React components into the framework-neutral contracts/UI packages.

## Verification and rollback

Use the existing component, booking, queue, permission, handoff and portal tests;
add native-control adapter regression tests and run the 36 viewport reviews.
Review and intentionally regenerate visual baselines when appearance changes,
without weakening thresholds. Run lint, strict typecheck and production build.
Measure dependency/client bundle impact in the migration report.

Rollback is a Git revert of this isolated migration package and its lockfile.
No database migration, data repair or API rollback is required.

Official integration reference:
<https://mui.com/material-ui/integrations/nextjs/>.
