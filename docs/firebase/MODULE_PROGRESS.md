# Firebase backend module progress

Firebase is an additional backend. PostgreSQL is preserved. “Locally verified”
means code and relevant local checks pass; it does not mean production deployment,
live provider acceptance, frontend integration or complete backend acceptance.

The [2026-10-23 verification record](LOCAL_TEST_VERIFICATION_2026-10-23.md)
documents the complete local audit, the repaired maximum webhook batch, fresh
115-case repair regression, 598 unit cases, SQL/POC persistence, four-browser
journeys, static Hosting and the exported Functions runtime on Node24. It also
preserves the initial full-audit failure/rerun scope and the one unpublished
development-tool dependency fix. Cloud, real frontend/API sessions and live
providers remain commissioning gates.

| Module                                                 | Current code status                                                                                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Firebase foundation, rules and transaction safety      | Locally verified                                                                                                                                                                     |
| Login, sessions, passwords and access control          | Locally verified; all nine auth operations, owner invitations/recovery and staff credentials audited under ADR065                                                                    |
| Clinic provisioning and administration                 | Locally verified                                                                                                                                                                     |
| Plans, subscriptions and limits                        | Locally verified                                                                                                                                                                     |
| Staff accounts, roles and doctor linkage               | Locally verified                                                                                                                                                                     |
| Clinic settings and opening hours                      | Locally verified                                                                                                                                                                     |
| Doctors and services                                   | Locally verified                                                                                                                                                                     |
| Schedules, exceptions and availability                 | Locally verified                                                                                                                                                                     |
| Patient records and operational history                | Core plus scoped archive/restore and password-confirmed durable permanent removal locally verified under ADR080/081                                                                  |
| Staff appointment lifecycle                            | Locally verified                                                                                                                                                                     |
| Doctor appointment actions                             | Locally verified                                                                                                                                                                     |
| Token queue operations                                 | Locally verified                                                                                                                                                                     |
| WhatsApp connection, webhooks, templates and transport | Core, Inbox/live, test-send and retained completed template setup/refresh contracts locally verified; real provider acceptance pending                                               |
| Deterministic WhatsApp receptionist                    | Booking, appointment, information and handoff flows plus signed ordered consumer/recovery locally verified under ADR069                                                              |
| Patient portal session and viewing APIs                | Locally verified                                                                                                                                                                     |
| Patient portal OTP and appointment actions             | OTP, cancellation and slot/queue rescheduling locally verified                                                                                                                       |
| Automatic confirmations, reminders and portal links    | Confirmations, portal links and scheduled reminder delivery locally verified under ADR064/068                                                                                        |
| Dashboard, owner overview and appointment analytics    | Locally verified against real persistence and retained SQL contracts under ADR072; clinic calendar dates, queue sessions, RBAC and bounded history reads                             |
| Offline payment recording and ledger                   | Retained platform create/list/detail APIs, atomic audit and clinic-scoped idempotency locally verified under ADR073                                                                  |
| Clinic audit summary and export                        | Retained APIs, current permissions/plan checks, safe legacy adaptation and credential redaction locally verified under ADR074                                                        |
| Operational failure visibility and recovery            | All five retained APIs locally verified under ADR075–079, including dedicated reminder replay and audited raw-payload retention                                                      |
| Retained API coverage and production setup             | All 153 retained routes/success statuses match; permanent removal, private metrics and template completion locally verified under ADR081–083; frontend/cloud/live acceptance pending |

Current work proceeds module by module. Detailed test evidence and limitations are
in `docs/IMPLEMENTATION_STATUS.md` and the `NATIVE_PORTAL_*.md` documents here.
Module counts and OpenAPI route counts are not weighted completion percentages.

Use [the current retained API comparison](CURRENT_API_PARITY.md) for the exact
missing routes and unresolved processing contracts. The current report has none:
153 retained/shared routes and 167 native operations. That inventory measures
route/success-code coverage; production deployment, frontend/browser and live Meta
acceptance remain separate. Earlier module counts are not weighted product
completion percentages.
