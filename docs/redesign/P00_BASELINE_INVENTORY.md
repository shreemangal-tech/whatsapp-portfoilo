# Secure UI Redesign — P00 Baseline Inventory

## Baseline record

- Branch: `codex/secure-ui-redesign-v2`
- Source commit: `544550f3177e6aa1df65d672336bb094eb79c4b0`
- Captured: 2026-09-24, Asia/Kolkata
- Admin stack: Next.js 16.3.3, React 19.2.8, Tailwind CSS 4.3.3
- Browser evidence: Playwright 1.63.0, Chromium 153, 1440×900 desktop and 375×812 phone
- Data boundary: local PostgreSQL only, using `@example.test` identities and synthetic clinic, doctor, patient, appointment, and message records
- Fixture lifecycle: created for capture and removed from the local database after evidence generation
- Production data, Meta credentials, access tokens, temporary credentials, and portal verification codes: not used or captured

The fixture creator refuses `NODE_ENV=production`, refuses non-loopback database hosts, requires an explicit password of at least 16 characters, and does not print the password. It creates a tenant named **Redesign Baseline Clinic** with `LEGACY_FULL_ACCESS` only in the local development database. Production application behavior does not depend on this fixture.

## Application entry points and role matrix

| Entry | Roles               | Initial view       | Navigation source                                   | Authorization source                                                                |
| ----- | ------------------- | ------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `/`   | Owner               | Dashboard          | `clinic-workspace.tsx`                              | `/tenancy/memberships`, `/tenancy/context`, server permissions and plan entitlement |
| `/`   | Receptionist        | Appointments       | `clinic-workspace.tsx`                              | Same server-derived clinic context; no client clinic-ID authorization               |
| `/`   | Doctor              | My work            | `clinic-workspace.tsx`, `doctor-self-workspace.tsx` | Server-linked Doctor profile and own-scope endpoints                                |
| `/`   | Platform Owner      | Clinics            | `clinic-workspace.tsx`                              | `platformRole=PLATFORM_OWNER`; platform endpoints enforce the role                  |
| `/a`  | Patient link holder | Appointment portal | `patient-portal/patient-portal.tsx`                 | Hash-only grant/session, verification, CSRF, expiry, and narrow privacy projection  |

The authenticated shell uses a `?view=` URL parameter and browser history. Clinic switching reloads server-derived context. Dirty settings, doctor, service, plan, billing, and Doctor self-service areas participate in the current unsaved-change guard.

## Complete visible-surface inventory

The table enumerates **48 distinct surface IDs**: 4 authentication, 2 dashboard,
6 appointment, 2 queue, 5 Inbox, 3 patient, 6 doctor, 3 service, 9 Settings,
4 platform and 4 portal surfaces. Earlier status prose incorrectly reported 47.

Status values in this baseline are `identified`, `captured`, or `identified / module capture` when the nested state is represented by its parent module screenshot and existing focused tests rather than a destructive UI action.

| ID  | Surface and source                                        | Existing actions that must remain                                  | Required states already identifiable                                 | Baseline evidence                               |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------- |
| A01 | Sign-in, `clinic-workspace.tsx`                           | Sign in, show password                                             | loading, invalid, unauthorized, ready                                | captured desktop + phone                        |
| A02 | Recovery/activation/forced change, `clinic-workspace.tsx` | forgot/reset, resend activation, change password                   | invalid/expired token, pending, success, generic failure             | identified / A01 module capture                 |
| A03 | Clinic selector and shell                                 | select clinic, navigate, sign out, Back/Forward                    | no membership, restricted plan, permission load failure, dirty guard | captured through every role                     |
| A04 | `error.tsx`, `loading.tsx`, `not-found.tsx`               | retry, back/home                                                   | loading, route miss, recoverable runtime error                       | identified; no error was induced in capture run |
| D01 | `dashboard-workspace.tsx`                                 | date move, refresh, open appointment/Inbox, setup links            | empty, counts, long data, fetch error                                | captured desktop + phone                        |
| D02 | `dashboard/owner-dashboard-overview.tsx`                  | open alerts/setup destinations                                     | ready, partial setup, unavailable aggregate                          | captured with D01                               |
| P01 | `appointments-page-v2.tsx` list                           | date/day/week/upcoming, search, doctor/status filters, refresh     | empty, populated, inactive doctor, all statuses                      | captured desktop + phone                        |
| P02 | Same, doctor workbench                                    | select all/one doctor, date navigation                             | slot/queue modes, no availability, multi-doctor                      | captured with P01                               |
| P03 | Same, booking sheet                                       | choose/create patient, service, doctor, date/slot/queue, submit    | validation, loading, 409, offline, success                           | identified / P01 module capture                 |
| P04 | Same, inline patient                                      | validate and create patient                                        | duplicate, invalid phone, pending, API error                         | identified / P01 module capture                 |
| P05 | Same, appointment detail                                  | confirm, complete, cancel, no-show, replacement link               | pending, forbidden, queue unavailable, delivery states               | identified / P01 module capture                 |
| P06 | Same, history/reschedule                                  | load slots, select and commit                                      | stale slot, 409, cancelled/completed history                         | identified / P01 module capture                 |
| Q01 | `token-queue/token-queue-panel.tsx`                       | call next, complete, no-show, refresh                              | empty, waiting, current, all complete, stale/conflict                | identified / P01 module capture                 |
| Q02 | Same, selector                                            | change doctor/date/session                                         | pending session change, stale response                               | identified / P01 module capture                 |
| I01 | `inbox-workspace-v2.tsx`, `inbox-list.tsx`                | search, filter, select, paginate                                   | empty, 100+, unread, selected removed                                | captured desktop + phone                        |
| I02 | `inbox-thread.tsx` header                                 | assign, handoff, resume bot, patient context                       | permission, mode, assignment error                                   | identified / I01 module capture                 |
| I03 | `inbox-message-thread.tsx`                                | load earlier messages                                              | mixed payloads, failed message, equal timestamps                     | identified / I01 module capture                 |
| I04 | `inbox-thread.tsx` composer                               | send text or approved starting message                             | reply window open/closed, pending, failure                           | identified / I01 module capture                 |
| I05 | Inbox live state                                          | reconnect and recover selection                                    | disconnected, reconnecting, out-of-filter, stale request             | identified / I01 module capture                 |
| U01 | `patients-workspace.tsx` directory                        | search, select, paginate                                           | empty, duplicate names, blocked, long data                           | captured desktop + phone                        |
| U02 | Same, add modal                                           | validate/create/close                                              | duplicate, invalid, pending, error, focus restore                    | identified / U01 module capture                 |
| U03 | Same, detail                                              | inspect appointments, open linked Inbox                            | no appointment/chat, restricted action                               | identified / U01 module capture                 |
| R01 | `doctors-workspace.tsx`                                   | search/filter/select/add                                           | empty, inactive, unready, long data                                  | captured desktop + phone                        |
| R02 | `doctors/add-doctor-drawer.tsx`                           | create identity/services/schedule                                  | validation, inherited/custom hours, save failure                     | identified / R01 module capture                 |
| R03 | `doctors/doctor-drawer.tsx`                               | overview/edit/tabs/activate                                        | permission, inactive, dirty close                                    | identified / R01 module capture                 |
| R04 | `doctor-schedule-panel.tsx`                               | edit hours/breaks/save                                             | overlaps, inherited/custom, pending/error                            | identified / R01 module capture                 |
| R05 | `doctor-leave-panel.tsx`                                  | add/delete exception                                               | conflict, invalid range, dirty close                                 | identified / R01 module capture                 |
| R06 | `doctor-self-workspace.tsx`                               | My Day/Appointments/Queue/Patients/Availability                    | unlinked doctor, empty, queue unavailable                            | captured desktop + phone                        |
| S01 | `services-workspace.tsx`                                  | search/select/add                                                  | empty, inactive, long data                                           | captured desktop + phone                        |
| S02 | `services/add-service-drawer.tsx`                         | validate/create                                                    | currency/fee/duration errors, pending                                | identified / S01 module capture                 |
| S03 | `services/service-drawer.tsx`                             | edit/status, doctor assignments                                    | no doctors, overrides, conflict, dirty close                         | identified / S01 module capture                 |
| T01 | `settings-workspace-v2.tsx`                               | choose section                                                     | partial load failure, permission-hidden sections, dirty switch       | captured desktop + phone                        |
| T02 | `settings-clinic-details.tsx`                             | edit/save profile                                                  | long address, invalid timezone, save error                           | identified / T01 module capture                 |
| T03 | `settings-clinic-hours.tsx`                               | open/close/copy/edit/save ranges                                   | overlap, copied conflict, pending/error                              | identified / T01 module capture                 |
| T04 | `settings-booking.tsx`                                    | update lead/horizon/reminders                                      | numeric bounds, unavailable capability, save error                   | identified / T01 module capture                 |
| T05 | `settings-whatsapp.tsx`                                   | inspect/connect/validate/register/disconnect                       | provider outage, invalid input, disconnected                         | identified / T01 module capture                 |
| T06 | `whatsapp-embedded-signup.tsx`                            | start/complete Meta signup                                         | popup blocked/cancelled/expired/retry                                | identified / T01 module capture                 |
| T07 | `provider-message-setup.tsx`                              | refresh/select/submit template                                     | no approved template, permission error, pending                      | identified / T01 module capture                 |
| T08 | `settings-staff.tsx`                                      | add/edit/disable/reset staff                                       | role/link validation, secret reveal, clipboard fallback              | identified / T01 module capture                 |
| T09 | `settings-permissions.tsx`                                | select member, toggle and save permissions                         | immutable Doctor boundary, forbidden, error                          | identified / T01 module capture                 |
| O01 | `platform-workspace.tsx`                                  | search/select/create clinic, edit pending owner, resend, lifecycle | empty, 100+, delivery failure, permission denial                     | captured desktop + phone                        |
| O02 | `platform-plans-workspace.tsx`                            | search/create/edit/archive plan                                    | empty, validation, dirty guard, pending/error                        | captured desktop + phone                        |
| O03 | `platform-billing-workspace.tsx`                          | select clinic, create/update subscription                          | no subscription, quota, lifecycle, error                             | captured desktop + phone                        |
| O04 | Same, payment drawer                                      | validate/record offline payment                                    | duplicate submit, currency/date/range errors                         | identified / O03 module capture                 |
| V01 | `patient-portal/patient-portal.tsx`                       | load/logout/retry                                                  | valid, invalid, expired, slow                                        | invalid-link desktop + phone captured           |
| V02 | `portal-actions.tsx` verification                         | request/submit code                                                | incorrect/expired/rate-limited                                       | identified / V01 module capture                 |
| V03 | Same, cancel/reschedule                                   | prepare, choose target, commit                                     | no slots, stale slot/409, CSRF/expiry                                | identified / V01 module capture                 |
| V04 | Portal token status                                       | poll queue status                                                  | waiting/current/completed, slow connection                           | identified / V01 module capture                 |

## Major action contracts

This is the P00 contract boundary. Exact DTOs remain defined in `@clinic/contracts`; the redesign must reuse them. All authenticated clinic calls continue to use the central in-memory-token API client and server-derived clinic context.

| Area         | Read actions                                                                                 | Mutation actions                                                                                               | Existing authority and safety boundary                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Auth/shell   | `POST /auth/refresh`, `GET /tenancy/memberships`, `GET /tenancy/context`                     | login, logout, forgot/reset/change password, resend activation                                                 | access token remains in module memory; no token in URL/storage; membership and context are server resolved                     |
| Dashboard    | analytics dashboard and owner overview                                                       | navigation only                                                                                                | permission and feature checks precede rendering; destination rechecks access                                                   |
| Appointments | appointments, doctors, services, patients, availability, queue snapshots, notification state | create patient/appointment/queue booking; confirm/complete/cancel/no-show; reschedule; replacement portal link | server validates IDs and transitions; booking/reschedule recheck overlap transactionally; queue result is server authoritative |
| Inbox        | conversation list/thread/history/assignees/templates plus SSE events                         | assign, handoff/resume bot, text/template send                                                                 | server RBAC and clinic scope; bot stops in HUMAN mode; messaging-window/template policy is server enforced                     |
| Patients     | patient list/detail/history                                                                  | create patient                                                                                                 | clinic scope from auth context; duplicate phone enforced server-side                                                           |
| Doctors      | doctors/services/schedules/exceptions                                                        | create/update/status, schedule/break/leave writes                                                              | `DOCTOR_WRITE`; linked Doctor self-service uses `/doctor/me`, never a client-selected Doctor ID                                |
| Services     | services/doctors/assignments                                                                 | create/update/status, assign doctors and overrides                                                             | `SERVICE_WRITE`; server validates same-clinic Doctor/Service relations                                                         |
| Settings     | clinic, connection, team, permissions, catalog                                               | clinic/hours/booking, provider setup, staff/reset/permissions                                                  | per-section permissions and plan features; credentials remain server-side/encrypted; temporary secret is not logged/persisted  |
| Platform     | clinics, plans, subscriptions, payments                                                      | create/update clinic/owner invitation/lifecycle, plan create/edit/archive, subscription and payment writes     | platform-owner-only server guards; clinic context selection does not grant tenant membership                                   |
| Portal       | narrow appointment/queue projection                                                          | verification, cancel/reschedule prepare and commit                                                             | hash-only grant/session, Origin and CSRF checks, step-up, one-use intent, idempotency, expiry and transactional mutation       |

## Known baseline risks

1. The Admin E2E script previously ran Vitest with `--passWithNoTests`; a browser could therefore fail to launch while CI still passed. P01 now has a real Chromium smoke test and no zero-test escape hatch.
2. Seventeen global/root stylesheet imports and later repair/polish layers create cross-module cascade risk. P02/P15 must establish layers and remove obsolete overrides module by module.
3. `appointments-page-v2.tsx`, `clinic-workspace.tsx`, and Inbox orchestration remain large presentation/runtime files. Split presentation only after behavior tests protect their contracts.
4. Inbox history pagination needs the separately scoped composite-cursor correctness change described as P06; visual work must not hide that behavior change.
5. The staff CSP currently permits `unsafe-inline` scripts and broad staff `connect-src https:`. This is pre-existing and must not be widened for visual libraries; tightening requires a separate compatibility-tested security change.
6. Mobile navigation currently exposes more than four destinations and uses legacy responsive rules. P03 needs an approved per-role destination decision before markup changes.
7. Booking, queue, WhatsApp reply, provider signup, temporary credentials, and patient portal are high-risk workflows. Their irreversible states must never render success before the server response.
8. Automated screenshots cover representative ready/empty top-level module states. Destructive actions, temporary credential revelation, Meta signup, and valid patient portal data are intentionally excluded from screenshot capture and must use isolated fixture-driven tests in their module phases.
9. Current browser evidence is Chromium-only. Firefox, WebKit/Safari, Edge, Android Chrome, and iOS Safari remain P15 release evidence.
10. Product/receptionist approval, high-fidelity mock approval, real-device testing, and staging/production rollout are external sign-offs and are not represented by this repository baseline.

## P00 exit decision

- Every current visible surface in the v2 plan is mapped to its active source and preserved actions.
- Every top-level role/module has synthetic desktop and phone evidence. The intentionally privacy-safe patient portal baseline records only the invalid-link state at both widths.
- No production or existing clinic record was opened.
- Known security, behavior, responsive, data, and rollout risks are recorded above.
- The screenshot index is maintained in `docs/redesign/SCREENSHOT_INDEX.md`.
- P01 remains the next work package: expand the real browser suite with deterministic per-state fixtures, axe checks, CI artifacts, and critical journeys.
