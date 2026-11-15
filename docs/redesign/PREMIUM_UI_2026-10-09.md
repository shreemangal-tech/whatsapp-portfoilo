# Premium UI implementation — 9 October 2026

## Baseline and scope

Branch: `codex/premium-clinic-ui`, created from local `main` at
`9c96bff4fd311110ff857a690effcec31330aa0b`. The original checkout's uncommitted
scroll/space changes are preserved and are not part of this branch. Local
`544550f` is an ancestor of main; this does not prove a particular PR merge.
P00 contains 48 distinct surface IDs. Its historical capture remains valid
historical evidence, not current release acceptance.

The user's implementation request authorizes development. The supplied plan's
read-only disclaimer describes the prior review; it does not override that
request. Existing P02–P14 primitives and workflows are reused. No new UI library,
external font, API call, payload, schema, permission or domain behavior is planned.
No deployment or live customer/Meta operation is part of local implementation.

## G0 evidence and design candidate

`premium-ui.spec.ts` captures Auth, Dashboard, Appointments, Inbox and the invalid
Portal boundary at 1440, 768 and 390px using only intercepted synthetic API
fixtures and a fixed date. Before files are under `premium/before/`; after files
are under `premium/after/`. Empty Inbox/invalid Portal evidence does not prove
populated threads, real message delivery or valid portal acceptance. Existing
focused component/browser suites protect those states.

Baseline findings: the six-track appointments toolbar overflows the 1440px
viewport (1494px document width); page-title sizing is inconsistent; numerous
module metadata labels are under 12px; operational success shares the brand
wash; Portal uses a decorative gradient and oversized heading/shadow. The
candidate follows Quiet Clinical Precision: dark teal navigation, neutral
surfaces, restrained shadows, 28–30px desktop titles, readable metadata and
distinct green operational success. Stakeholder visual approval remains open.

## CSS ownership (root import order)

| Stylesheet                    | Owner / permitted scope                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| globals.css                   | Semantic tokens, compatibility aliases, reset, legacy shared controls/auth/dashboard/platform  |
| design-system.css             | `ds-*` shared primitives and isolated development preview                                      |
| desktop-architecture.css      | `patients-*`, `patient-*`, `desktop-drawer-*`, shared directory/drawer patterns                |
| appointments-architecture.css | `appointments-*`, `schedule-*`, `token-*`, detail/calendar patterns                            |
| appointments-unified.css      | Unified appointment board, doctor selector, booking mode presentation                          |
| doctors-architecture.css      | `doctors-*`, `doctor-*`, Doctor My Work                                                        |
| meta-review.css               | Meta review workspace                                                                          |
| meta-review-dialog.css        | Meta registration review dialog                                                                |
| platform-setup.css            | Platform setup, plan and billing supplements                                                   |
| inbox-architecture.css        | `inbox-v2-*` list/thread/composer structure                                                    |
| inbox-v3.css                  | `inbox-v3-*` operator hierarchy and v2 scoped refinements                                      |
| settings-architecture.css     | `settings-v2-*` sections/forms and responsive picker                                           |
| owner-dashboard.css           | `owner-dashboard-*` readiness/metrics/dashboard actions                                        |
| services-architecture.css     | `services-*`, `service-*` directory/editor                                                     |
| doctor-forms.css              | Doctor schedule/leave form supplements                                                         |
| patient-portal.css            | `portal-*` privacy-safe patient presentation                                                   |
| shell-v2.css                  | Desktop/tablet/phone shell, collapsible navigation, drawer sizing and shared decorative canvas |
| record-deletion.css           | Deletion previews, password confirmation, restoration and record management                    |
| portfolio-workspace.css       | Portfolio workspace and owner navigation                                                       |
| portfolio-dashboard.css       | Portfolio dashboard, readiness and owner actions                                               |
| booking-flow.css              | Guided booking, patient combobox, review/footer                                                |

The root imports retain their declared order. Ownership is incremental: legacy
shared selectors are acknowledged, not globally deleted or moved to new cascade
layers. Compatibility aliases remain until every consumer is traced.

## Implementation slices and regression gates

1. G1: semantic tokens, contrast, shared controls, namespace/ownership guard.
2. G2: shell/auth/dashboard typography and focus visibility; role/history/dirty parity.
3. G3: responsive appointment toolbar and queue/booking presentation; stale 409,
   fixed-time/queue distinction, keyboard and pending-state parity.
4. G4: Inbox hierarchy and Patients directory readability; existing takeover,
   cursor/window/reconnect and patient creation tests retained.
5. G5: Doctor/Services metadata/forms; own-scope, schedule and fee tests retained.
6. G6: Settings/Platform/Portal token discipline; permission, dirty state and portal
   step-up/CSRF/prepare-commit tests retained.
7. G7: local lint/typecheck/unit/build, browser boundaries, accessibility, visual
   comparisons and disposable persistence tests. Record actual results below.

No contracts/OpenAPI update is needed for presentation-only changes. Runtime
requests and server authorization remain unchanged. No architectural deviation
or extra dependency requires an ADR.

## Rollback and external acceptance

Revert individual presentation commits or redeploy the prior immutable main image.
There is no migration or API compatibility change. Staging operators must still
record prior/candidate image tags, exact SHA, timestamps, smoke and rollback
duration as required by P15; local Git reversion is not proof of staging rollback.
Hosted exact-head CI, physical Android/iPhone keyboard checks, screen reader
spot checks, stakeholder design review, clinic pilot and staging rollback remain
external acceptance requirements. No local result signs them off.

## Verification

Root lint, typecheck, unit and build pass. Root formatting passes after normalizing
the isolated checkout's CRLF files to LF and formatting two inherited audit
documents; line-ending normalization produces no unrelated source diff.
There are 463 passing unit tests, including 197 Admin tests in 48 files.
All 31 migrations applied to a new disposable PostgreSQL 18 database; 13 database
integration and 6 API E2E tests pass. Real clinic services on 5432/6379 were not
used: disposable services use 5549/6389.

Admin Chromium journeys and axe checks pass with fixed synthetic time, locale and
timezone: 43 passed and one optional capture skipped on both Windows and Linux.
The final UI code/snapshot candidate is `193ede1`; subsequent commits record review
evidence, formatting and pinned browser CI configuration. Screenshot capture hides the Next development
badge through test-only screenshot styles, without changing application rendering.
The screenshots are review candidates, not stakeholder-approved
designs. Twelve critical-surface snapshots and three shared-primitive snapshots
are committed for each of Windows and Linux; normal test runs compare with
`toHaveScreenshot()` and a 0.1% maximum differing-pixel ratio. Snapshot generation
is distinct from a subsequent verification run. Keep Linux comparisons in the
documented pinned Playwright runtime and review intended diffs rather than
automatically updating baselines in CI. Inbox reconnect labels are inspected by
behavior checks/attachments rather than unstable pixel assertions.

Ten shell boundary widths pass in Chromium/Edge and in Firefox/WebKit using
`mcr.microsoft.com/playwright:v1.63.0-noble`. The populated appointments toolbar
also has bounding-box reachability checks at all ten widths and a landscape
booking focus/dismissal test. Docker browsers run against their own localhost
Next server; attempting to use the host's dev server through a different hostname
was blocked by Next's existing dev-origin checks. No CSP or origin rule was widened.

The workflow now runs Admin E2E in the same pinned Playwright noble image as the
Linux baselines. API E2E remains in the backend validation job; the combined jobs
retain root E2E coverage. `actionlint` validates the workflow. Local execution of
the browser command is evidence of that command, not a hosted Actions run.
See [the completion audit](PREMIUM_ACCEPTANCE_AUDIT_2026-10-09.md) for every ticket,
all 48 surface groups and the remaining acceptance evidence.

The initial API integration run has 218 passing and four failing tests in unchanged
backend code: three cascading schedule assertions and the reminder-entitlement
assertion in `outbound-message.integration-spec.ts`. Schedule setup relies on
default `INHERIT_CLINIC` while attempting to save custom ranges/breaks without
clinic hours; the outbound reminder plan lacks a required transitive dependency.
The schedule failure is reproducible independently. A repeat broad run under
heavy host load also timed out the two-clinic simulation; its isolated rerun
passes (one test), as does the five-test permission-boundary suite. These results
do not make the full integration gate green. The UI branch leaves backend
production code, API tests and permission/entitlement policies unchanged.
Test-only fixture repair was presented to the user as separately scoped work.

Hosted exact-head CI, physical Android/iPhone keyboard/safe-area acceptance,
manual screen reader and 200% zoom checks, stakeholder approval, staging/pilot
and rollback proof remain open. Historical P15 claims are not fresh evidence.

## Reproduction

```powershell
pnpm install --frozen-lockfile
pnpm --filter @clinic/contracts --filter @clinic/ui build
pnpm db:generate
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
$env:ADMIN_E2E_PORT='3119' # optional: isolate from another checkout's dev server
pnpm --filter @clinic/admin test:e2e
```

Windows Firefox/WebKit launcher limitations can be verified using the pinned
Linux image with the same source and lockfile, installed Linux dependencies and
its own localhost server. Do not mount Windows pnpm junctions as Linux dependencies.
For intentional screenshot regeneration, run the focused premium suite with
`--project=chromium --update-snapshots`, inspect each image, then rerun without
that flag. `UI_CAPTURE_PHASE=after` additionally writes the review gallery images.

The before gallery contains 14 captures. The 1440px appointments capture failed
its overflow gate, so no successful before image exists for that surface/width;
the 1494px overflow measurement is the recorded baseline finding. The after
gallery contains all 15 captures. Populated booking, details, directory, Settings,
Platform and token Portal evidence remains in the existing browser report
attachments; the review gallery intentionally does not imply valid Portal or
populated Inbox coverage from their privacy-safe empty/invalid captures.
