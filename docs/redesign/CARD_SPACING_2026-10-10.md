# Clinic setup card spacing

The pending-owner invitation card touched the WhatsApp connection section;
the following patient-messaging section also had no outside separation. The
detail panel used ordinary block flow, so child padding only separated content
inside sections.

The Platform Clinics detail panel now stacks its sections with a consistent
1.25rem gap and aligns them at the top. The facts grid drops its redundant outer
padding, preserving its existing gaps between individual facts. This covers the
normal and expanded invitation-email views and the connection error state.
The rule is scoped to Platform Clinics; no handler, API, contract, permission,
background or button implementation changes.

## Verification

- Root lint: 10 tasks pass.
- Root typecheck: 12 tasks pass, including the Admin production build.
- Relevant Platform Workspace and CSS architecture tests: 6 pass.
- Chromium: 17 pass across the spacing regression and Clinics, Plans, Billing
  and Settings reviews at 320/390/768/1440px, including their existing axe checks.
- The final spacing regression also passes after using the realistic missing
  Meta configuration error fixture. It checks at least 16px clearance between
  the facts, invitation, connection and messaging sections, including an expanded
  email form, and checks for horizontal page overflow at all four widths.
- Formatting and `git diff --check`: pass.

Persistence integration is not applicable to this CSS-only production change.
No architecture, contract or OpenAPI update is needed.

Rendered screenshots use synthetic records:
[desktop](card-spacing/clinic-card-spacing-1440.png) and
[phone](card-spacing/clinic-card-spacing-390.png).
