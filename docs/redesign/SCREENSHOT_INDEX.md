# Secure UI Redesign Screenshot Index

## UI correction follow-up — 2026-10-09

Seven reviewed synthetic captures cover populated Inbox, the short phone
composer, plan/doctor/service/payment drawers and tablet Settings. See the
[UI correction report](UI_CORRECTIONS_2026-10-09.md#reviewed-synthetic-captures).

## Premium review candidate — 9 October 2026

See [scope, ownership and current evidence](PREMIUM_UI_2026-10-09.md). Files below
use intercepted synthetic data and fixed time. Before files represent main
`9c96bff`; after files represent the premium branch. Candidate appearance still
needs stakeholder approval. Empty Inbox and invalid Portal captures are not
evidence of populated threads or valid patient-link acceptance.

| Surface               | Before / After at 1440px                                                                | Before / After at 768px                                                                     | Before / After at 390px                                                                     |
| --------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Auth                  | [Before](premium/before/Auth-1440.png) / [After](premium/after/Auth-1440.png)           | [Before](premium/before/Auth-768.png) / [After](premium/after/Auth-768.png)                 | [Before](premium/before/Auth-390.png) / [After](premium/after/Auth-390.png)                 |
| Dashboard             | [Before](premium/before/Dashboard-1440.png) / [After](premium/after/Dashboard-1440.png) | [Before](premium/before/Dashboard-768.png) / [After](premium/after/Dashboard-768.png)       | [Before](premium/before/Dashboard-390.png) / [After](premium/after/Dashboard-390.png)       |
| Appointments          | Before failed overflow gate / [After](premium/after/Appointments-1440.png)              | [Before](premium/before/Appointments-768.png) / [After](premium/after/Appointments-768.png) | [Before](premium/before/Appointments-390.png) / [After](premium/after/Appointments-390.png) |
| Inbox (empty)         | [Before](premium/before/Inbox-1440.png) / [After](premium/after/Inbox-1440.png)         | [Before](premium/before/Inbox-768.png) / [After](premium/after/Inbox-768.png)               | [Before](premium/before/Inbox-390.png) / [After](premium/after/Inbox-390.png)               |
| Portal (invalid link) | [Before](premium/before/Portal-1440.png) / [After](premium/after/Portal-1440.png)       | [Before](premium/before/Portal-768.png) / [After](premium/after/Portal-768.png)             | [Before](premium/before/Portal-390.png) / [After](premium/after/Portal-390.png)             |

Stable fail-on-diff assertions and separate Windows/Linux baselines live under
`apps/admin/e2e/premium-ui.spec.ts-snapshots/`; each report retains screenshots
and traces on failure. Updating baselines is an intentional review action.

## Historical redesign evidence

All images under `baseline/before/` were generated from the guarded local synthetic fixture at source commit `544550f3177e6aa1df65d672336bb094eb79c4b0`. They contain no production patient records or secrets. The after column deliberately remains pending until the corresponding module phase is approved and implemented.

| Module / role                            | Desktop before                                           | Phone before                                          | After                                                        |
| ---------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------ |
| Authentication                           | `before/A01-auth-desktop-1440x900.png`                   | `before/A01-auth-phone-375x812.png`                   | pending P02/P03                                              |
| Owner dashboard                          | `before/D01-dashboard-desktop-1440x900.png`              | `before/D01-dashboard-phone-375x812.png`              | pending P03                                                  |
| Appointments, booking, details and queue | `before/P01-appointments-desktop-1440x900.png`           | `before/P01-appointments-phone-375x812.png`           | P04/P05/P08 complete; booking/detail phone evidence attached |
| Inbox                                    | `before/I01-inbox-desktop-1440x900.png`                  | `before/I01-inbox-phone-375x812.png`                  | P06/P07 complete; responsive behavior covered by regression  |
| Patients                                 | `before/U01-patients-desktop-1440x900.png`               | `before/U01-patients-phone-375x812.png`               | P09 directory and detail phone evidence attached             |
| Doctors                                  | `before/R01-doctors-desktop-1440x900.png`                | `before/R01-doctors-phone-375x812.png`                | P10 working-hours desktop evidence attached                  |
| Doctor My Work                           | `before/R06-doctor-my-work-desktop-1440x900.png`         | `before/R06-doctor-my-work-phone-375x812.png`         | P10 role-scoped tablet evidence attached                     |
| Services                                 | `before/S01-services-desktop-1440x900.png`               | `before/S01-services-phone-375x812.png`               | P11 directory/edit phone evidence attached                   |
| Settings / WhatsApp / staff              | `before/T01-settings-desktop-1440x900.png`               | `before/T01-settings-phone-375x812.png`               | P12 WhatsApp phone evidence attached                         |
| Platform clinics                         | `before/O01-platform-clinics-desktop-1440x900.png`       | `before/O01-platform-clinics-phone-375x812.png`       | P13 searchable tablet master/detail evidence attached        |
| Platform plans                           | `before/O02-platform-plans-desktop-1440x900.png`         | `before/O02-platform-plans-phone-375x812.png`         | P13 component and browser-shell coverage complete            |
| Platform billing                         | `before/O03-platform-billing-desktop-1440x900.png`       | `before/O03-platform-billing-phone-375x812.png`       | P13 component and browser-shell coverage complete            |
| Patient portal invalid/expired boundary  | `before/V01-patient-portal-invalid-desktop-1440x900.png` | `before/V01-patient-portal-invalid-phone-375x812.png` | P14 invalid-link and 320px token evidence attached           |

## Reproduction

Use a disposable or local development database only.

```powershell
$env:BASELINE_FIXTURE_PASSWORD='<local synthetic password of at least 16 characters>'
pnpm --filter @clinic/api exec tsx ../admin/e2e/fixtures/seed-redesign-baseline.ts
pnpm --filter @clinic/admin baseline:capture
pnpm --filter @clinic/api exec tsx ../admin/e2e/fixtures/seed-redesign-baseline.ts --cleanup
```

The fixture command also needs the repository `.env` values in the process environment. Never run it with production configuration. The script independently refuses production mode and non-loopback database hosts.

## P02–P14 automated after evidence

The deterministic Playwright report attaches these synthetic-data screenshots on every successful browser run:

| Evidence                             |  Width | Coverage                                            |
| ------------------------------------ | -----: | --------------------------------------------------- |
| `design-system-desktop`              | 1440px | P02 tokens and shared components                    |
| `design-system-phone`                |  375px | P02 responsive primitives                           |
| `owner-patients-desktop`             | 1440px | P03 desktop shell and grouped navigation            |
| `owner-patients-tablet-rail`         |  900px | P03 tablet rail and authorized deep link            |
| `owner-dashboard-phone`              |  375px | P03 phone top bar and four-plus-More navigation     |
| `owner-mobile-more-navigation`       |  375px | P03 expanded More destination menu                  |
| `booking-time-slot-review-desktop`   | 1440px | P04 existing-patient fixed-time review              |
| `booking-token-queue-review-phone`   |  375px | P04 new-patient token-queue review                  |
| `appointment-held-detail-desktop`    | 1440px | P05 held-state actions and activity detail          |
| `appointment-cancelled-detail-phone` |  375px | P05 finalized cancelled state and reason            |
| `patients-directory-phone`           |  375px | P09 responsive patient cards and search             |
| `patient-details-phone`              |  375px | P09 detail drawer and Inbox cross-link              |
| `doctor-working-hours-desktop`       | 1440px | P10 explicit Doctor tabs and schedule editor        |
| `doctor-my-work-tablet`              |  768px | P10 role-scoped Doctor workday navigation           |
| `services-directory-phone`           |  375px | P11 responsive service cards                        |
| `service-edit-phone`                 |  375px | P11 details save and Doctors tab                    |
| `settings-whatsapp-phone`            |  375px | P12 mobile section picker and connection state      |
| `platform-clinics-tablet`            |  768px | P13 clinic search/detail and lifecycle confirmation |
| `patient-portal-token-phone`         |  320px | P14 queue status and allowed patient actions        |
| `shell-boundary-320`                 |  320px | P15 minimum-width phone shell                       |
| `shell-boundary-767`                 |  767px | P15 final bottom-navigation width                   |
| `shell-boundary-768`                 |  768px | P15 first tablet-rail width                         |
| `shell-boundary-1279`                | 1279px | P15 final compact desktop width                     |
| `shell-boundary-1280`                | 1280px | P15 first full-sidebar width                        |
| `shell-boundary-1440`                | 1440px | P15 target desktop shell                            |

These are CI/local test artifacts under the Playwright report rather than
committed production-data images. P15 retains the remaining cross-browser,
physical-device and staged product sign-off work.
