# Secure UI Redesign — P01 Browser Safety Net

## Outcome

P01 replaces the former Admin `test:e2e` command, which could succeed with zero browser tests, with a real Playwright 1.63.0 Chromium suite. The suite starts the Next.js Admin application, fails when no tests are discovered, and uploads the HTML report, screenshots, and traces from CI.

The suite is intentionally a presentation-safety boundary. It does not mock or replace production application code, alter backend contracts, change authorization rules, or represent server integration tests as browser tests.

## Deterministic browser environment

- Chromium viewport: 1440×900 by default; explicit 375×812 phone coverage
- Locale: `en-IN`
- Timezone: `Asia/Kolkata`
- Clock: fixed at `2026-09-24T10:00:00+05:30` for deterministic API fixture runs
- Colour scheme: light
- Reduced motion: enabled
- Data: synthetic `example.test` identities and fixed UUIDs only
- API fixture: browser request interception under `/api/v1/**`; unmatched routes fail closed with 404
- Production and local development databases: not used by the CI browser suite

The separate P00 baseline capture remains opt-in and local-only. It is skipped unless `BASELINE_FIXTURE_PASSWORD` is explicitly supplied.

## Executed cases

| Test ID   | Coverage                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Smoke     | Signed-out Clinic Reception entry point renders in a real Chromium process.                                                                                       |
| AUTH-01   | Owner sign-in, server-derived membership/context, URL-backed navigation, Back/Forward, clinic switching, screenshot attachment, and authenticated-shell axe scan. |
| AUTH-02   | Invalid login remains private, authenticated navigation does not render, and generic password recovery succeeds.                                                  |
| NAV-04    | Doctor, Receptionist, and Platform Owner receive role-appropriate navigation; forbidden destinations are absent.                                                  |
| SYSTEM-01 | Signed-out and authenticated shells have no document-level horizontal overflow at 375px; phone screenshot is attached.                                            |
| PORTAL-01 | An invalid patient appointment link fails closed and passes the serious/critical axe gate.                                                                        |

## Accessibility gate

The suite runs axe rules tagged WCAG 2 A/AA, WCAG 2.1 AA, and WCAG 2.2 AA. New critical or serious violations fail the suite.

P02 removed the former three-node sidebar-label contrast exception and corrected the additional brand-mark contrast pairing found by the expanded gate. The browser suite now has no serious/critical axe exceptions.

## CI behavior

CI now:

1. installs the pinned Playwright Chromium runtime and Linux dependencies;
2. runs the root E2E task, including the Admin browser suite;
3. fails if Chromium cannot launch, a browser assertion fails, or no Admin tests are found;
4. uploads `apps/admin/playwright-report/` and `apps/admin/test-results/playwright/` for 14 days, even after failure.

## Commands

```powershell
pnpm --filter @clinic/admin test:e2e
pnpm --filter @clinic/admin exec playwright test browser-safety-net.spec.ts --project=chromium
```

## P01 exit decision

- Real browser execution: complete
- Deterministic auth/clinic/role fixtures: complete
- Critical baseline journeys: complete
- Desktop and phone screenshot artifacts: complete
- Axe baseline and regression gate: complete
- CI browser install and artifact retention: complete
- Zero-test false success: removed

P02 is next: approve and implement design tokens, type scale, contrast corrections, shared status/empty/error components, and one dialog/tab/menu/combobox ownership strategy without moving domain logic.
