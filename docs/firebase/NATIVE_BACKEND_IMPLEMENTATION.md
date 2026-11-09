# Fresh Firebase backend — active implementation

The user authorized the full fresh Firebase backend alongside PostgreSQL.
See ADR025. PostgreSQL/NestJS/Redis/BullMQ remain intact; no data is imported or
production setting changed. This is the active target, superseding the earlier
recommendation to evaluate only managed PostgreSQL.

## Current retained-backend comparison (ADR067)

Fresh isolated PostgreSQL checks pass 32 migrations, 239 API integration cases,
13 database cases, six E2E cases and 21 dedicated permission/tenant cases. The
existing database is untouched. Firebase now preserves the frontend portal
rescheduling URL and matches 19 retained action success responses; 159 affected
integration cases, native unit/build/lint/typecheck and exported Functions checks
pass. The current inventory has 162 native operations, with two retained routes,
two template-processing contracts still pending. Workflow consumer registration
and ordered recovery are locally verified under ADR069: 75 affected integration
cases, final worker/booking 27/27, workspace checks and exported Function checks
pass. See [workflow runtime](NATIVE_WORKFLOW_RUNTIME.md). Scheduled reminder
dispatch is locally verified under ADR068: 68 affected
integration cases, workspace units and actual exported Function checks pass.
Read acknowledgements and retained connection test-send are locally verified
under ADR070/071; see [read receipts](NATIVE_READ_RECEIPTS.md) and
[test-message API](NATIVE_CONNECTION_TEST_SEND.md).
The three retained analytics routes are implemented under ADR072 with native
integration 13/13 and SQL analytics integration 3/3 on disposable persistence;
see [analytics scope](NATIVE_ANALYTICS.md).
The three offline payment routes are implemented under ADR073, with native
payments/billing 22/22, final payments 12/12 and SQL payments 5/5 passing. See
[offline payment scope](NATIVE_PAYMENTS.md).
The two tenant audit report routes are implemented under ADR074, including
native reports/Inbox integration 22/22 and retained permission/report integration
5/5. See [audit reports](NATIVE_AUDIT_REPORTS.md).
Failure visibility and retained UUID webhook replay are implemented under ADR075:
native operational/webhook integration 26/26 and retained operations 5/5 pass.
Ordinary-message replay is implemented under ADR076/077 with separate accepted
transport attempts and historical callback isolation. Dedicated reminder replay
and raw payload retention are implemented under ADR078/079;
see [operational recovery](NATIVE_OPERATIONAL_RECOVERY.md).
Eight removal inventory/preview/archive/restore routes are implemented under
ADR080, with native integration 20/20, existing catalog/team/billing regression
36 cases and retained SQL deletion 17/17. Permanent deletion remains pending;
see [record removal](NATIVE_RECORD_REMOVAL.md).
See [reminder delivery](NATIVE_REMINDER_DELIVERY.md), [the comparison](CURRENT_API_PARITY.md) and
[verification scope](RETAINED_BACKEND_VERIFICATION.md). These checks do not declare
full backend or production parity.

## Prior Inbox completion (ADR066)

Seven native operations add Inbox list/detail/history, active assignees,
assignment, unread reset and tenant-scoped SSE. The stream uses coalesced durable
clinic invalidation, ongoing authorization checks, periodic token reverification
and bounded connection lifetime. Public history excludes raw provider/credential
payloads and resolves actual staff senders. Affected integration passes 160/160,
final Inbox cases 14/14, workspace unit/build/lint/typecheck and actual exported
Functions history/status/assignment/unread/live refresh plus prior journeys pass.
Native OpenAPI records 139 operations and preserves all prior schemas/operations.
See [Inbox scope](NATIVE_INBOX.md). Real provider/browser/cloud/Node24 acceptance
remains pending. PostgreSQL is preserved.

## Current login and account completion (ADR065)

All nine retained authentication operations, owner activation/recovery and
invitation recovery, staff credentials and linked Doctor provisioning are locally
verified. The previous module tracker was stale; these APIs were implemented
under ADR027–032. Current completion adds profile/claim matching at login and
current email ownership checks for credential confirmation and mail leasing.
Account integration passes 49/49 across six suites (59.27s); native units 65/65,
retained API units 155/155 and contracts 104/104 pass. Native build/lint/typecheck
and actual exported Function login/change/refresh/logout checks pass. The OpenAPI
export is unchanged at 132 operations; no public contract changed. See
[account scope](NATIVE_ACCOUNTS.md). Cloud mail/IAM/Scheduler, browser commissioning
and optional identity import remain separate deployment work. PostgreSQL stays
available.

## Current route coverage (2026-10-20)

Comparing `NATIVE_OPENAPI.json` with the original `S00_OPENAPI_SNAPSHOT.json`
by HTTP method and path (ignoring parameter names) finds 119 native operations:
109 match the original 153 operations, 10 are additional native progress/recovery
routes, and 44 original operations remain absent. This is approximately 71% of
the original route surface, not overall backend completion or workflow parity.
Template setup passes the full 360-case native regression; approved template
staff message dispatch is locally verified under ADR051 (focused 93/93, final
template 32/32 and actual Functions).
The complete backend also needs verified deterministic bot flows, reminder
dispatch, patient portal, Inbox/live updates, reports/analytics, payment records,
deletion/retention, operations recovery and cloud/runtime acceptance. Route counts
do not measure those background dependencies or prove production readiness.

## Implemented and verified locally

- `packages/firestore`: conditional atomic commit adapter, fencing every document
  read (including authorization), update-time/existence preconditions, bounded
  jitter retries, required query gates, operation-size bounds and merged updates.
  No process-local mutex. See ADR026 for semantics and write-cost implications.
- `packages/firebase-poc`: switched the critical experiment to that adapter.
  First complete run 25/25 passed (121.06s). Expanded run **28/28 passed** (96.15s),
  including 100 token allocations across two independent Firestore clients,
  signed webhook/processor replays, reminder duplicates, portal replay, rollback,
  stale permissions, absent-document fencing and query-gate rejection. Earlier
  SDK retry experiments (24/25 and 8/25 with errors) remain failed evidence.
- `apps/firebase-functions`: separate modular gen2 app, fail-closed demo/cloud
  configuration, default-deny Firestore/Storage rules and separate Auth/Firestore/
  Functions emulator configuration. Supported cloud runtime is Node24; this
  Windows emulator used installed Node26 and explicitly warned about that.
- Current real handlers: `/health/live`, `/health/ready`, `/api/v1/auth/me`, using
  the retained health/user contracts and secret-safe stable error responses.
- `FirebaseAccessService`: verified/revocation-checked ID token, current user
  status/revocation epoch, authenticated membership ownership, role/overrides,
  inactive/suspended/deleted clinic denial, forced-password-change and current
  server-only Platform Owner profile. Claims never grant operational privileges.
- Shared role/permission evaluator moved without logic changes into contracts;
  legacy API import path re-exports it. Existing 15 focused API permission tests
  and all 83 contracts tests passed after extraction.
- Native foundation unit tests **2/2** and emulator integration **3/3** passed.
  Integration ran again against its separate 8280/9299 demo emulators and passed.
  A live request to the Functions emulator's `/health/ready` returned 200 with the
  validated health response. No cloud HTTP request or real credentials were used.
- Workspace lint, strict typecheck and build passed (14/18/9 tasks), as did final
  changed-file formatting, frozen install and diff checks. Legacy API unit suite
  154/154 passed. Candidate CI now builds the shared store and repeats both
  independent emulator lanes; hosted CI has not run.

## Core authentication extension

- Added email/loginId password login, Firebase session-bound ID tokens, opaque
  single-use refresh rotation, per-device logout and required password change.
  Shared Argon2 implementation preserves the PostgreSQL API's password behavior.
- Current user/session/membership checks invalidate revoked, expired or disabled
  devices. Business authorization rereads sessions in its transaction. Identity
  lookup claims are also fenced when login commits. See ADR027.
- Added explicit origin checks, strict Secure cloud cookies and durable Firestore
  throttling. Forwarded client IP is not trusted; cloud ingress throttling and
  same-site browser cookies still require staging verification.
- This historical checkpoint recorded seven handlers. Activation/reset/invitation/
  provisioning were implemented later under ADR028–032 and account parity is
  locally verified under ADR065. Existing production accounts are not imported
  and there are no startup seed accounts.

## Fresh initial Platform Owner setup

- `/api/v1/platform/bootstrap` retains its shared contract, secret header and 201
  response. Setup is disabled unless an operator supplies a configured secret.
- Atomic identity claims and singleton gate prevent competing initial owners.
  Pending setup is inaccessible; Firebase Auth failure is recoverable with the
  same authenticated input. Final activation/audit are atomic. See ADR028.
- Native integration now covers 18 cases, including five fresh setup/recovery/
  concurrency cases and HTTP setup followed by login. Native lint/typecheck/build
  and unit tests pass. OpenAPI records eight implemented operations.
- Clinic provisioning/activation/reset/invitations and the complete backend
  remain pending. No production account, cloud resource or live data was changed.

## Remaining implementation (full goal is not complete)

BOT text/interactive response delivery is locally verified under ADR052:
affected integration 122/122 (246.82s), all 26 BOT cases, native units 44/44,
retained API 155/155, workspace checks and actual Functions pass. Internal
transactional preparation uses a real signed input,
immutable reply provenance, null staff identity, current BOT/plan/window/connection
dispatch and shared existing delivery recovery. It does not consume input jobs or
replace the still-required deterministic workflow engine. See
[reply scope](NATIVE_BOT_REPLIES.md).

Durable configured template creation/setup is locally verified under ADR050:
full native 360/360 (746.20s), all 30 setup cases, native units 44/44, contracts
104/104, retained API 155/155, workspace build/lint/typecheck and actual Functions
routes/triggers pass. Provider facts, global account mutation claims, bounded
known-rejection retry and password-confirmed uncertainty resolution preserve
approval authority. Approved staff TEMPLATE dispatch is also locally verified
under ADR051: focused 93/93 (216.11s), final template 32/32 (72.16s), native units
44/44 and actual Functions HTTP/disabled-template trigger pass. The initial missing
catalogue writer fence is fixed in the dispatch lease transaction. Interactive,
BOT/SYSTEM and workflow message delivery remain required next dependencies. See
[setup scope](NATIVE_TEMPLATE_SETUP.md) and [staff sends](NATIVE_TEMPLATE_SENDS.md).

Template catalogue/readiness and durable paged provider refresh are implemented
under ADR049. Full native 330/330 (679.39s), including 26 catalogue cases, native
units 40/40 and actual Functions routes/trigger pass. These five routes bring
native OpenAPI to 114 operations. Approvals come from complete current-account
provider snapshots; explicit operator configuration grants no approval. Approved
workflow template sending and native client polling remain
pending. See [template scope](NATIVE_TEMPLATES.md).

Historical delivery ownership and provisional-receipt recovery are implemented
(ADR048). Per-event immutable routing handles replacement, cross-clinic transfer
and mixed same-phone batches. Leased recovery repairs only unprojected provisional
context after a provider fact arrives, preserving payload/attempts with audit and
no outbound replay. Full native 304/304 (663.19s), focused 78/78 (202.50s), maximum
100-event/25-clinic batching and actual Functions early/historical delivery flows
pass; workspace build/lint/typecheck, native unit 29/29, contracts 104/104 and SQL
API 155/155 pass. There are still 109 public implemented operations. Older native
dataset backfill, coordinated deletion, explicit uncertain-send resolution and
remaining messaging/portal/cloud acceptance remain required. See
[historical scope](NATIVE_HISTORICAL_DELIVERY.md).

Staff takeover/resumption and durable manual TEXT replies are locally implemented
(ADR047). Current authority, connection revision, patient peer, window and mode
epoch are fenced with a durable dispatch lease. Confirmed results recover without
another send; only known 4xx rejections retry. Unknown/5xx/expired sends quarantine,
and signed delivery settles the same job without stale transport downgrades.
Full native 287/287 (607.24s), affected 37/37 (139.85s), native unit 29/29, contracts
104/104 and retained API 155/155 pass. Workspace build/lint/typecheck and actual
Functions takeover/resume/disabled-outbound-trigger/status checks pass. OpenAPI
records 109 unique implemented operations. Historical delivery is covered above;
approved templates, interactive/bot sends, read acknowledgements, downstream
delivery and full Inbox/SSE remain required. See [outbound scope](NATIVE_OUTBOUND.md).

Leased inbound and delivery projection now persist real patient/conversation/
message records and stage eligible workflow/follow-up work (ADR046). Durable
per-conversation lanes fix the initial 100-distinct-message timeout. Full native
268/268, final processor 18/18, focused regression 49/49, native unit 29/29, contracts
104/104 and retained API 155/155 pass, as do workspace lint/typecheck/build. OpenAPI
records 105 unique operations. Actual Functions dual-receipt projection/status/
scoping and release-trigger checks pass; workflows,
outbound and downstream delivery integration remain incomplete. See
[processing scope](NATIVE_MESSAGE_PROCESSING.md).

Callback verification and signed raw-byte webhook receipt are implemented (ADR045).
Focused 17/17, native unit 26/26, retained API 155/155, contracts 104/104 and workspace
lint/typecheck/build and full native 250/250 pass; actual Functions raw signed
receipt/replay, callback audit and Firestore-trigger projection pass.
OpenAPI records 103 unique operations. Pending RECEIVED events are durable work
for the next message/status processor, not fabricated processing success. See
[webhook scope](NATIVE_WEBHOOK_INGESTION.md).

Platform Owner uncertain-operation review and password-confirmed reconciliation
are implemented (ADR044), with explicit settled-effect evidence, revision/lease
fences, durable receipts, credential-version rechecks and forced connection review.
No provider mutation is dispatched by reconciliation. Native integration 233/233,
contracts 104/104 and native unit 23/23 pass; actual Functions review/password
rejection, resolution/replay and audit verification pass. OpenAPI
records 101 unique operations. See [operator procedure](NATIVE_PROVIDER_RECONCILIATION.md).

Embedded Signup adds Platform Owner session/completion/progress APIs, one-use
state/code handling, encrypted token capture, guarded staging and recoverable
registration/subscription orchestration (ADR043). Initial focused 59/59, final full
native 217/217 and native unit 23/23 pass. OpenAPI records 99 unique operations.
Reconnection after key retirement and actual Functions signup authorization,
progress and Firestore-created workflow checks pass. Workspace lint/typecheck/
build, contracts 102/102 and retained API 155/155 pass.
Operator reconciliation, webhook receipt and message/status projection are
implemented above; templates, workflows, outbound messaging/
portal and real Meta/cloud/browser acceptance remain pending. See
[signup scope](NATIVE_EMBEDDED_SIGNUP.md).

Durable provider intent/claim/confirmation/recovery, shared-WABA membership gates,
subscribe/disconnect/status and internal registration are implemented (ADR042).
Native integration 195/195, native unit 20/20, contracts 102/102 and retained API
155/155 pass, as do workspace lint/typecheck/build and the actual Functions
local-disconnect/status/created-worker journey. OpenAPI records 96 unique
operations at that checkpoint. Embedded Signup is implemented above; explicit
templates, signed ingestion, messaging/portal and
cloud acceptance remain pending. See [operation scope](NATIVE_WHATSAPP_OPERATIONS.md).

Encrypted connection storage/claims and read-only credential validation add five
operations (ADR041). Native unit 19/19 and focused connection integration 20/20
pass, along with full native regression 176/176. The actual Functions encrypted
storage/claims/redaction/rotation journey passes. OpenAPI records 93 unique operations. Provider mutation/onboarding,
templates, durable ingestion, workflows/delivery, portal and remaining SaaS/cloud
acceptance remain pending. See [connection scope](NATIVE_WHATSAPP_CONNECTIONS.md).

The provider foundation now shares the retained Meta adapter, transport, parser,
signature checks and event schemas through `@clinic/whatsapp` (ADR040). A native
factory requires explicit configuration and injected emulator transport. Native
unit 14/14, retained API 155/155 and workspace checks pass. No operational native
WhatsApp routes are introduced yet. See [provider scope](NATIVE_WHATSAPP.md).

Staff and Doctor token queues add 14 operations for configured session windows,
real capacity/booking, snapshots, call-first, guarded complete/no-show-and-next
and closure. Counter/entry/appointment/event/audit/reminder writes commit together.
Both backends share session derivation and entry transitions. Rejected attempts
retry changed dependencies without publishing staged writes (ADR039).
See [queue implementation](NATIVE_TOKEN_QUEUES.md).

Current evidence: full native integration 156/156, contracts 102/102, shared
scheduling 18/18, retained API 154/154 and native unit 8/8 pass. Workspace lint,
typecheck and build pass. OpenAPI records 88 unique operations. Original POC
regression passes 28/28; the actual Functions staff/Doctor queue journey passes,
including stale advance denial, closure and reminder cancellation. Portal/bot patient
queue reschedule/status, messaging/delivery, remaining SaaS/deletion APIs and
cloud/browser acceptance remain pending. PostgreSQL is retained. Counts below
are historical evidence for preceding packages.

Doctor own appointments add two operations for listing and complete/no-show.
Current server linkage and appointments entitlement are checked in the same
transaction; foreign cursors/appointments and caller selectors are denied.
The staff query/lifecycle/reminder/event/audit rules are reused (ADR038).

Latest evidence: full native integration 138/138 including six new Doctor cases,
contracts 101/101, retained API 154/154, native unit 8/8 and workspace lint/
typecheck/build pass. OpenAPI records 74 unique operations. Actual Functions
verifies own listing, selector rejection, staff-route denial, completion and
reminder cancellation. Complete queues/Doctor queue actions, notifications/
messaging/portal, remaining SaaS/deletion and cloud/browser acceptance remain
incomplete. No production/SQL schema/data changed. Counts below are historical.

Staff appointments add eight operations: list/get/create/reschedule/cancel and
confirm/complete/no-show. Creation uses fresh gated capacity/current terms;
reschedule and cancellation commit reminder/event/audit changes atomically.
Linked WAITING/CURRENT queue cancellation is also atomic. Both backends share
the deterministic state machine. See [appointment evidence](NATIVE_APPOINTMENTS.md)
and ADR037.

Latest evidence: native integration 132/132, final appointment 18/18, contracts
100/100, retained API 154/154, native unit 8/8 and workspace lint/typecheck/build
pass. OpenAPI lists 72 unique implemented operations. Actual Functions verifies
real create/move/cancel, duplicate denial, stored patient history, availability
and reminder changes, plus existing scheduling and durable triggers. Complete
queues, Doctor own appointment/queue actions, notifications/messaging/portal,
remaining SaaS/deletion and cloud/browser acceptance remain incomplete. No
production or SQL schema/data changed. Counts below are historical.

Patient create/list/detail adds three operations with atomic clinic-scoped phone
claims, retained contact identity, substring search and actual appointment counts,
bounded history and scoped catalog/queue/conversation references. SQL and Firebase
share pure history/presentation rules. See [patient evidence](NATIVE_PATIENTS.md)
and ADR036.

Latest evidence: native integration 114/114 including 14 patient cases, native unit
8/8, contracts 98/98, retained API 154/154 and workspace lint/typecheck/build pass.
OpenAPI lists 64 unique implemented operations. Actual Functions verifies patient
create/search/detail/duplicates and stored history, plus prior scheduling and
durable triggers. Appointment/token/messaging/portal, remaining SaaS/deletion and
cloud/browser acceptance remain incomplete. No production or SQL schema/data
changed. The package counts below are historical.

Scheduling extension adds 11 operations: staff schedule/exceptions, Doctor own
profile/schedule/exceptions and day/earliest availability. Current server linkage
selects the Doctor; own input cannot change mode. Both backends share candidate
slot generation and inherited-break policy. Native availability reads actual
clinic-scoped blockers and discovers real free dates. See
[scheduling evidence](NATIVE_SCHEDULING.md) and ADR035.

Latest evidence: native integration 100/100, final scheduling 18/18, native unit
8/8, scheduling 14/14, contracts 94/94, retained API 154/154 and workspace
lint/typecheck/build pass. OpenAPI lists 61 implemented operations. Actual
Functions verifies staff scheduling, stored blockers/earliest slots and Doctor
own profile/schedule/exceptions with current membership, plus existing durable
triggers. Availability is advisory; appointment/token/messaging/portal,
remaining SaaS/deletion and cloud/browser acceptance remain incomplete. Older
package counts below are historical. No production or SQL schema/data changed.

Doctor/service catalog now adds 13 operations with scoped configuration,
case-insensitive names, current seat limits, booking-mode guards, symmetric
atomic assignments through 500 references and real readiness. The shared
`@clinic/scheduling` engine/terms/readiness preserve SQL compatibility. An explicit
audited import configures specializations without startup seed data. See
[catalog evidence](NATIVE_CATALOG.md) and ADR034.

Latest evidence: native integration 82/82 with final catalog 15/15, native unit
8/8, scheduling 14/14, contracts 90/90, retained API 154/154 and workspace
lint/typecheck/build pass. OpenAPI lists 50 implemented operations. Full Functions
runtime verifies an authenticated create/configure/readiness/unassign journey and
existing entitlement/staff/reminder triggers. No production data or SQL schema
changed. Scheduling APIs, appointments, delivery and all remaining full-goal
items still need implementation/acceptance. Counts below are historical.

Clinic settings extension adds three operations for stored profiles, validated
opening hours and settings updates with audits. Timezone changes are fenced
against concurrent future bookings; reminder flags trigger revisioned bounded
reconciliation using shared SQL/Firebase timing policy. Already sent reminders
remain sent. See [package evidence](NATIVE_CLINIC_SETTINGS.md) and ADR033.

Latest evidence: native integration 67/67 (12 new settings/policy cases), native
unit 5/5, contracts 90/90, retained API unit 154/154 and workspace
lint/typecheck/build pass. OpenAPI lists 37 implemented operations. Runtime smoke
passes actual entitlement, staff identity and reminder-policy Firestore triggers.
Actual delivery, lifecycle integration, Node24/cloud timers/IAM/indexes and complete
browser acceptance remain pending. No production data or SQL schema changed.
The evidence counts below describe earlier packages.

Staff extension adds seven Team operations, strict temporary credentials, scoped
permission changes/recovery, active Doctor linkage and own-scope validation.
Shared email reuse cannot replace credentials; cross-clinic/Owner/Platform reset
is protected. Durable identity jobs recover SDK failure without duplicate users
or losing saved staff. Staff deactivation preserves Doctor history (ADR032).

Latest evidence: native integration 55/55 including 11 staff cases, native unit
5/5, contracts 87/87, retained API unit 154/154 and workspace lint/typecheck/build
pass. OpenAPI lists 34 implemented operations. Full runtime smoke passed the real
staff identity and entitlement Firestore triggers. Node24/cloud timers/IAM/index
and full browser/provider acceptance remain pending. No production data changed.

The commercial/tenancy extension adds ten operations: memberships/context, plan
create/list/update/archive and clinic subscription create/list/get/update. Shared
pure policy preserves SQL behavior while native mutations fence current plan and
subscription state. New clinics stay UNASSIGNED until explicit plan assignment.
Gated aggregate counts, actual staff counts, immutable assigned versions and bounded
reconciliation are implemented; all future domain writers must follow their gates.

Current evidence: native integration 44/44, native unit 5/5, shared contracts 86/86,
retained API unit 154/154, POC unit 4/4 and workspace lint/typecheck/build pass.
OpenAPI now records 27 implemented operations. A separate full-runtime smoke
verified the real Firestore downgrade trigger. Scheduler exports loaded, but timer
execution, real Node24/cloud aggregate/contention and provider acceptance remain
pending. No production data, SQL schema or real email/WhatsApp destination changed.
Earlier counts below remain historical package evidence.

Latest package adds clinic create/list/status and pending owner invitation
resend/email correction. Atomic claims, current Platform Owner/session fencing,
durable onboarding leases/recovery and activation-versus-email-correction races
are covered (ADR030). No sample clinic/doctor/plan data is created.

Native OpenAPI now records 17 implemented operations. Native unit 5/5 and full
integration 34/34 pass, with the final affected provisioning suite 8/8 pass.
Workspace lint/typecheck/build pass; actual Functions readiness returns 200 and
the new platform route rejects unauthenticated requests. Real mail, deployment
indexes/Scheduler/IAM and complete browser acceptance are still pending. Earlier
counts above are historical milestone evidence, not full-backend completion.

1. Password-confirmed sensitive
   operations. Core login/session/refresh/logout/forced-password-change are implemented.
2. Integrate current plan/seat policy into remaining domain writers.
   Own profile/schedule/appointment/queue boundaries are implemented.
3. All 41 Firestore model converters, uniqueness claims, reference checks,
   deletion semantics and complete 153-operation contract parity.
4. Remaining domain controllers without fixture-backed production behavior.
   Patient directory/history and staff/Doctor schedule/availability/queue APIs
   are implemented.
5. Patient portal/bot token queue parity and cross-session
   rescheduling/reminder updates. Staff/Doctor queue operations, time-slot lifecycle, cross-day atomic
   moves and 100-way booking contention are implemented and locally verified.
6. Real Meta provider/onboarding acceptance, templates, downstream delivery and
   deterministic bot workflows, human Inbox and tenant-scoped live projections.
7. Real Tasks/OIDC/outbox/scheduler/retry/reconciliation, uncertain-provider outcome
   handling, reminders and portal-link rotation with operational failure states.
8. Full patient portal grants/session/OTP/CSRF/step-up/replay and appointment commits.
9. Remaining payments/analytics/reports/audit/deletion sagas and plan deletion controls.
10. Standalone deploy packaging, staging IAM/secrets/region/budgets, real-cloud
    contention/cost/security verification, backup/restore and complete browser/API
    parity. Paid deployment and production cutover require explicit approval.

Each module must preserve working legacy behavior and pass its own meaningful
tests before completion. The green 28-case experiment proves those specific local
invariants, not production readiness or a completed full Firebase backend.
