# Implementation Status

## Current milestone

Current module summary: [Firebase module progress](firebase/MODULE_PROGRESS.md).
The newest checkpoint is first; older entries preserve historical verification
and may list work completed by later packages.

FB-TEST-022A broad local verification and repairs are complete under Node 24.21.0. The full
native audit exercised 843 cases (842 pass, one large-webhook commit-budget
failure); ADR084 fixes that failure without dropping read fences or splitting
receipt acceptance. Fresh affected integration passes 115/115, including seven
new budget/rollback checks. Original Firebase POC integration passes 28/28.
Workspace unit 598 cases, lint 20/20 tasks, typecheck 24/24 and build 12/12 pass,
followed by affected checks. SQL database 13/13, API 239/239, E2E 6/6 and all 32
fresh disposable migrations pass. Browser 104 Chromium plus 15 Edge/Firefox/
WebKit cases pass, as do 24 Hosting checks. Production audit is clean after
patched dependency pins; one unpublished development-only braces fix remains.
The final exported Functions Node24 HTTP/trigger smoke passes with live providers
disabled; all temporary emulators and owned SQL/Redis containers are removed. Full evidence and
rerun limits: [local verification](firebase/LOCAL_TEST_VERIFICATION_2026-10-23.md).

FB-API-PARITY-021 implements all 153 retained API routes alongside PostgreSQL.
OpenAPI has 167 native operations, 153 shared routes, no missing retained routes,
no different success statuses and no unresolved acknowledgement entries. ADR081
adds password-confirmed durable permanent removal/progress/recovery; ADR082 adds
private real-persistence Prometheus metrics; ADR083 completes retained template
setup/refresh bodies and keeps explicit native asynchronous aliases. Final native
removal/billing integration passes 25/25 (91.87s), including all 15 permanent-
removal cases and subscription visibility/counter safety across clinics during
cleanup. The removal/webhook/metrics run passes 36/36 (139.61s). Final affected
template setup/outbound suites pass 73
cases; setup/catalogue passed 62 earlier and archive/restore passed 20 in the
expanded regression. The old expired-authority fixture now persists an actually
expired issue time against the authentication clock, and its full 37-case outbound
suite passes. Cleanup covers real cancelled appointment/reminder/portal/send
history, read-receipt and queue records, corrupt-job recovery, tenant isolation,
credential-change races, expired leases and opaque raw-less inbound IDs.
SQL removal/templates pass 29/29 after all 32 fresh disposable migrations; SQL
health/metrics E2E passes 6/6 with isolated Redis. Workspace unit 17/17 (native 89),
lint 20/20, typecheck 24/24 and build 12/12 tasks pass, followed by final affected
native lint/typecheck/build checks. Six parity guards pass; all 162 earlier native
operations are preserved, operation IDs are unique and all 241 references resolve.
Exported Functions runtime passes authenticated metrics scraping with an ephemeral
token, actual password-confirmed patient purge/absence, the private purge trigger,
and prior booking/portal/reminder/Inbox/provider-recovery journeys. Live providers
remain disabled. Temporary SQL/Redis projects and emulators have been removed;
the existing database is untouched. Cloud/Node24/browser/frontend/provider
acceptance remains separate. Route coverage is not a weighted completion
percentage for the whole product.

FB-DELETION-020A eight retained removal inventory/preview/archive/restore APIs are
implemented under ADR080. Both clinic and platform namespaces use current scoped
authority, protected-owner rules, actual relation counts and canonical catalog/
team/plan mutations. Patient/clinic archive and fresh blockers commit under the
shared clinic gate. Native removal integration passes 20/20 (38.34s), including
booking/archive contention, queue anchors, quota restoration, pagination and both
HTTP namespaces. Existing catalog/team/billing regression passes 36 cases. SQL
deletion integration passes 17/17 (8.12s) after all 32 fresh disposable migrations;
its temporary project was removed and the existing database remains untouched.
Workspace unit tasks 17/17 (native 89), lint 20/20, typecheck 24/24 and build 12/12
pass. Six parity guard cases pass; all 154 previous native operations remain and
there are no dangling references. OpenAPI now has 162 operations, 151 retained
matches, two missing routes and two async template contracts. Exported Functions
runtime passes authenticated patient preview/archive/restore followed by the same
patient's booking/portal journeys, with live providers disabled. Local Node26/cloud
Node24/browser/live acceptance remains separate. Permanent deletion remains required before
the entire deletion module is complete; metrics and template compatibility follow.

FB-OPERATIONS-019C dedicated reminder replay and raw provider retention APIs are
implemented under ADR078/079. Reminder recovery covers pre-transport, known-
rejected and accepted-failure attempts through the existing notification/outbox
pipeline, with current policy/actor checks and historical callback isolation.
Cleanup uses bounded conditional batches, current tenant permissions, actual
counts and audits while preserving minimal signed delivery proof. Final native
reminder/retention/outbound integration passes 71/71 (240.38s); the last malformed
reminder case passes separately (1/1, 8.93s). This covers 22 reminder and 14
retention cases. Prior confirmation and ordinary-message suites passed 66 cases
in the expanded regression; its authority-clock fixture and effective-message
scheduler failures were fixed and their affected suites pass in the final run.
Workspace unit tasks 17/17 (native 89), lint 20/20, typecheck 24/24 and build 12/12
pass. Six parity guard cases pass. OpenAPI has 154 operations, 143 shared retained
routes, 10 missing routes and two asynchronous template contracts. SQL operations
passes 5/5 (6.36s) after all 32 fresh disposable migrations; that temporary project
was removed. Exported Functions HTTP/trigger regression passes, including reminder
replay authentication/missing-resource handling and the authenticated retention
count response with live providers disabled. Positive retry/redaction cases use
the real emulator persistence/worker tests. Local Node26/cloud Node24/browser/live
acceptance remain separate. Deletion/archive and
monitoring APIs are next; existing PostgreSQL is preserved.

FB-OPERATIONS-019B2 retained ordinary-message replay is implemented under
ADR076/077. Demonstrably unsent retries preserve their transport; accepted delivery
failures require processed signed proof and create an isolated message/outbox
attempt, preserving provider routes/history. Current operator/origin/policy checks,
conditional lineage, clinic query fencing and notification recovery pointers
prevent duplicate queues and historical callback settlement of a new attempt.
Affected recovery/outbound/confirmation/portal integration passes 129/129 across
five suites (490.19s). Final accepted recovery, template transport and failure
directory checks pass 59/59 (165.98s), including all 14 accepted-recovery cases.
Workspace unit tasks 17/17 (native 82 tests), lint 20/20, typecheck 24/24 and build
12/12 pass. SQL operations integration passes 5/5 (20.74s) after all 32 migrations
on fresh disposable persistence; that project was removed and the existing
database remains untouched. Six parity guard cases pass; all 151 previous native
operations remain, with no dangling references. Current OpenAPI has 152 operations,
141 shared retained routes, 12 missing routes and two unresolved template contracts.
Exported Functions runtime regression passes with live providers disabled,
including message-replay authentication/missing-resource handling and prior
journeys. Positive retries use direct emulator persistence/worker tests. Local
Node26/cloud Node24/browser acceptance remain separate. Reminder recovery and
retention remain required operational
work; deletion, metrics, frontend/cloud/Node24/live acceptance remain separate.

FB-OPERATIONS-019B1 internal known-unsent recovery foundation is locally verified under
ADR076. It preserves sender/content, captures current operational authority for
dispatch, shares the worker identity validator and queues status/audit/live updates
atomically. The retained message replay endpoint remains unmounted until accepted-
provider failure attempts and historical callback isolation are implemented.
Reminder recovery also remains required. No route or parity gap is marked complete
for this foundation. Affected recovery/outbound/template/notification integration
passes 123/123 (348.86s); final focused recovery passes 9/9 (20.92s). Workspace unit
tasks 17/17, lint 20/20, typecheck 24/24 and build 12/12 pass, as do final native
lint/typecheck checks. Exported Functions regression passes prior journeys with
providers disabled. Foundation recovery is verified by direct persistence/worker
tests; no new public handler is exposed. Local Node26/cloud Node24/browser
acceptance remain separate.

FB-OPERATIONS-019A failure directory and retained UUID webhook replay are
implemented under ADR075. The directory reads real failed/uncertain messages,
failed reminders and failed webhooks with scoped joins; reminder-origin messages
are excluded from ordinary send recovery. Conditional UUID lookup metadata
preserves SHA event deduplication. The existing processor queues retry and audit
atomically, revalidates authority and refuses suppressed/payload-free/counter-
overflow work. Native operational/webhook integration passes 26/26 (89.92s),
including eight new cases; native units pass 82/82. SQL operations integration
passes 5/5 (42.56s) after all 32 migrations on disposable persistence with recording
queue adapters. The temporary project was removed; existing database is untouched.
Workspace unit tasks 17/17 (native 82), lint 20/20, typecheck 24/24 and build 12/12
pass, as do six parity guard cases. Exported Functions runtime passes directory/
UUID replay through the registered trigger, stale-connection suppression without
duplicate inbound messages, and prior journeys with live providers disabled.
Local Node26/cloud Node24/browser acceptance remain separate. OpenAPI has
151 operations; 13 retained routes and two async contracts remain. Operational
message/reminder replay and retention are next; do not mark the whole module done.

FB-REPORTS-018 clinic audit summary/export routes are implemented under ADR074.
Native reports/Inbox persistence/HTTP integration passes 22/22 (27.63s), including
all eight report cases. Legacy IDs/history, tenant isolation, current permissions,
basic/advanced plan changes, bounded filtering/cursors and recursive credential
redaction are covered. Native units pass 80/80, contracts 124/124, workspace unit
tasks 17/17, lint 20/20, typecheck 24/24 and build 12/12. Six parity guard cases
pass. Retained SQL permission/report integration passes 5/5 (5.91s) after all 32
migrations on fresh disposable infrastructure; the project was removed and the
existing database is untouched. Exported Functions runtime verifies summaries and
exports against actual patient history and passes prior journeys with providers
disabled. Local runtime is Node26; cloud Node24/browser acceptance remains separate.
OpenAPI query inputs correctly leave defaulted limits optional; all 147 prior
operations remain. Current OpenAPI: 149 operations, 15 retained routes and two asynchronous
template-processing contracts still tracked in the parity register.

FB-PAYMENTS-017 retained offline payment recording/list/detail APIs are implemented
under ADR073. Payment, clinic-scoped request claim and platform audit commit
atomically; current platform authority, subscription/currency checks, bounded
filtered queries and retained public serializers are enforced. Native integration
passes 22/22 with billing (29.27s); final payments pass 12/12 (11.28s), including
independent-client duplicate contention and PostgreSQL-compatible UUID casing.
Retained SQL payments pass 5/5 (26.46s) after all 32 migrations on fresh temporary
infrastructure; its containers were removed and existing database is untouched.
Native lint/typecheck/build and six parity guard cases pass. Workspace unit tasks
17/17, lint 20/20, typecheck 24/24 and build 12/12 pass. Exported Functions runtime
passes payment create/list/detail, request deduplication, authority revocation and
prior journeys with live providers disabled. Local Node26/cloud Node24/browser
acceptance remain distinct. OpenAPI has 147 operations;
17 retained routes and two template-processing contracts remain in the register.

FB-ANALYTICS-016 dashboard, owner setup overview and appointment history are
implemented under ADR072. Native persistence/HTTP integration passes 13/13
(20.88s); retained SQL analytics passes 3/3 (6.81s) after confirming all 32
migrations on a disposable database. The existing database is untouched and the
temporary containers were removed. Shared lifecycle counts preserve SQL query
semantics; clinic-calendar boundaries, DST, queue dates, scoped permissions,
handoff/failures, paginated history and current template approvals are covered.
Workspace lint 20/20, typecheck 24/24, build 12/12 and unit tasks 17/17 pass
(contracts 118, native 71, API 155, Admin 213). Six parity guard cases pass.
Current inventory: 144 native operations, 20 missing retained routes and two
template-processing contract differences. Exported Functions verification passes
all three analytics routes and prior runtime journeys with live providers
disabled. Local runtime is Node26; cloud/browser/Node24 acceptance remains separate.

FB-WHATSAPP-011H6B retained connection test-send API is locally verified under ADR071.
The route reuses audited durable STAFF template delivery with a server-owned test
purpose and current WHATSAPP_MANAGE checks at queue/dispatch. Focused test-send
integration passes 5/5 (12.81s); 68 retained template/manual cases passed in the
preceding full run. Native lint/typecheck/build, workspace units and six parity
guard cases pass. OpenAPI has 141 operations; 23 retained routes and two async
contracts remain in the current parity register. Exported Functions verification
passes, including disabled transport rejection without changing BOT mode.

FB-WHATSAPP-011H6A provider read acknowledgements are locally verified under ADR070.
Inbound commits now stage durable receipt intents independently of workflow mode.
Affected integration passes 33/33 across two suites (82.81s), including 15 receipt
cases. Workspace units pass all 17 tasks (native 71); native lint/typecheck/build
pass. Exported Functions runtime verification passes, including actual receipt
trigger configuration failure without changing RECEIVED inbound status. The retained
connection test-send API follows as the next part of H6.

FB-WHATSAPP-011H5 deterministic conversation consumer, dedicated menu signing
configuration and bounded ordered recovery are locally verified under ADR069.
Affected worker/booking/appointment/information/handoff integration passes 75/75
across five suites (340.50s). Final worker/booking verification passes 27/27
(109.61s), including rejection of a corrupted legacy queue scope before any other
clinic's fence or state can change. Workspace units pass all 17 tasks (native 71,
contracts 117, API 155 and Admin 213); workspace build passes all 12 tasks. Native
lint/typecheck pass. Actual exported Functions runtime smoke passes, including
rejection of requeued suppressed webhook authority by the registered consumer,
with live provider disabled. Read acknowledgements, remaining APIs, frontend and
Node24/cloud/provider commissioning remain tracked separately.

Reminder delivery follow-up records explicit prior-notification-pending and
prior-delivery-uncertain blockers without replacing an unresolved send. Both
focused persistence cases pass (2/2, 11.63s); the uncertain case uses a real local
lost-response transport path rather than rewriting an accepted delivery fact.

FB-PORTAL-012E2 scheduled reminder dispatch is locally verified under ADR068.
Due records now stage the existing notification/outbound transport, revalidate
current policy/appointment/recipient/template authority and mirror delivery
settlement without reversing cancellation. Scheduler and a bounded fair scan
are registered. Reminder templates follow retained appointment-data mappings and
preserve the existing portal link. Affected integration passes 68/68 across three
suites (193.57s), including 17 reminder cases, 25 retained confirmation/link cases,
clinic policy and portal rescheduling. Workspace unit checks pass all 17 tasks
(native 65, contracts 117, API 155 and Admin 213). Native/shared lint/typecheck
and workspace build passes all 12 tasks. Actual exported Functions runtime smoke passes, including
direct invocation of the exported Scheduler handler against emulator persistence
with live provider disabled. Node24 cloud timers/IAM/index/provider acceptance
remain commissioning gates; deterministic workflow consumer registration is next.

FB-PARITY-015 compares current retained PostgreSQL controllers against Firebase
under ADR067. Fresh isolated PostgreSQL/Redis verification passes all 32 migrations,
239 API integration cases, 13 database integration cases, 6 API E2E cases and 21
dedicated permission/tenant cases. The user's existing database is untouched;
the task's temporary containers were removed after verification.
The audit finds 153 retained operations, 140 native operations, 129 shared paths,
24 missing retained routes and 2 unresolved asynchronous template setup/refresh
contracts. Nineteen synchronous/queued action success codes now match the retained
201 responses. The existing frontend's `/patient-portal/reschedule/options` URL
is restored and the earlier native alias is preserved. Six drift-guard cases pass.
Native affected integration passes 159/159 across seven suites (494.21s), including
booking/queue contention and retained status/canonical URL checks. Workspace unit
checks pass (17 tasks; native 65 cases). Native build, lint and typecheck pass.
Actual exported Functions verification passes, including the retained portal URL,
aligned action responses and prior Inbox/live, notification and WhatsApp journeys.
Live providers remain disabled; cloud/Node24 acceptance remains pending.
See [current API parity](firebase/CURRENT_API_PARITY.md). Route/status coverage
does not prove domain, failure, body, worker or production parity.

FB-INBOX-014 native Inbox and SSE implementation is locally verified under ADR066.
Seven read/ownership/unread/live operations are implemented. Affected integration
passes 160/160 across seven suites (304.18s), including 13 Inbox cases. Final focused
Inbox verification passes 14/14 (11.03s), including rejection of missing sender
references found in older runtime fixtures. Those fixtures now use real local staff
and session identities. Workspace
unit checks pass (17 tasks; native 65, contracts 105, API 155 and Admin 213 cases).
Build 12/12, lint 20/20 and typecheck 24/24 pass. Actual exported Functions Inbox
list/detail/message READ status, assignees/assignment, unread reset and live SSE
refresh plus prior runtime journeys pass with live providers disabled. OpenAPI
contains 139 operations; all prior operations/schemas
are preserved.
Live Meta acceptance still requires a configured test connection and an explicitly
authorized recipient. This Windows emulator used Node26; Node24, cloud IAM/index/
Scheduler, browser/proxy streaming and cost acceptance remain commissioning gates.
PostgreSQL is preserved; do not claim production completion.

FB-AUTH-013 login and account API parity is locally verified under ADR065.
All nine retained auth operations and owner invitation/activation/recovery,
staff temporary-password recovery and linked Doctor identity dependencies are
implemented. The prior module tracker was stale. Current work adds login
profile/claim validation before issuance and at commit, plus current email claim
checks for credential confirmation and mail leasing. Removed/reassigned identity
claims cannot establish sessions, consume recovery links or deliver stale mail.
Integration passes 49/49 across six suites (59.27s), including HTTP recovery and
forced-password journeys, cross-user session denial, provisioning, tenant/RBAC
boundaries and durable recovery. Native units 65/65, retained API 155/155 and
contracts 104/104 pass. Native build, lint and typecheck pass. Actual exported
Function login, forced change, current/other-device access, refresh rotation,
foreign-origin denial and logout pass with live providers disabled. OpenAPI
regeneration preserves all 132 operations without a contract change. See
[account scope](firebase/NATIVE_ACCOUNTS.md). Real mail, IAM, browser cookies,
deployed Scheduler/indexes and Node24 acceptance remain cloud commissioning;
permanent-deletion password confirmation remains in the deletion package.
PostgreSQL is preserved. The next backend package remains scheduled reminders.

FB-PORTAL-012E1 appointment confirmation/link delivery is locally verified under ADR064.
Domain commits stage automatic notification intents; protected status/resend APIs,
encrypted pending-link staging, current TEXT/approved-template dispatch, normal
and signed-evidence settlement, supersession safety and bounded recovery are
implemented. Affected integration passes 172/172 across seven suites (570.87s),
including native booking/queue concurrency, outbound/template, OTP and portal
moves. Final focused confirmation verification passes 25/25 (83.29s), including
quarantine polling cessation and later signed recovery, unchanged template refresh,
encryption rollback, current authority and deferred activation. Native units 65/65,
retained API 155/155, contracts 104/104, workspace build/lint/typecheck and actual
exported Functions automatic trigger/status/resend plus prior runtime journeys
pass with live provider disabled. OpenAPI has 132 operations, not overall completion.
Scheduled reminder dispatch is next; full backend/browser/Node24/cloud/provider/
Scheduler/IAM acceptance remains pending.

FB-PORTAL-012D2 reschedule options and prepared moves are locally verified under ADR063.
Options derive scope from current portal authority and actual slot/queue capacity.
Cancellation and rescheduling share intent/security/idempotency logic. Prepare
captures source and target state; commit reruns atomic domain/queue/reminder plans.
Future CONFIRMED/WAITING appointments advertise rescheduling only with registered
routes. Affected integration passes 59/59 across four suites (218.29s), including
14 rescheduling, 17 cancellation, 12 read and 16 patient queue move cases. Native
build/lint/typecheck, units 63/63 and actual exported Functions runtime options/
unverified-action guards plus prior journeys pass. OpenAPI has 130 operations;
this is not overall completion. Notifications/link activation, workflow/Inbox/
dashboard/deletion parity, frontend and live/cloud acceptance remain pending.

FB-PORTAL-012D1 prepared portal cancellation is locally verified under ADR062.
Session/grant-bound five-minute intents, verified-challenge step-up revalidation,
stale-state rejection and idempotent atomic appointment/queue/reminder cancellation
are implemented. Final cancellation integration passes 17/17; five retained
portal and patient booking/queue suites pass 92/92 in the affected run. Native
units 63/63, build, lint, typecheck and actual exported Functions runtime pass.
OpenAPI has 127 operations, not an overall completion percentage. Cancellation capability
is enabled only with the registered module and an eligible appointment.
Reschedule options/actions and full backend acceptance remain pending.

FB-PORTAL-012C OTP verification is locally verified under ADR061. The native portal
now stages encrypted challenge-bound codes and SYSTEM authentication-template
jobs atomically, reusing the existing durable outbound worker and provider
adapter. Point-record cooldown/session/daily budgets, strict expiry/attempt limits,
single-use step-up and current dispatch authority are implemented. Native units
63/63, retained API units 155/155, affected integration 208/208 (nine suites),
workspace build 12/12, lint 20/20 and typecheck 24/24 pass. Actual exported
Functions portal verification guards and prior runtime journeys pass with live
provider disabled. OpenAPI contains 125 operations; route counts are not a
completion percentage. Real provider/browser/cloud acceptance is still pending.
Appointment mutation/options, notification links and full workflow/cloud acceptance
remain pending.

FB-PORTAL-012B public session/read APIs are locally verified under ADR060. Exchange,
appointment reads, CSRF and logout use current grant authority and a secure
host-only cookie. Redacted DTOs include real slot/queue state and quoted fees;
mutation capabilities remain unavailable until OTP/actions are registered.
Explicit portal origin configuration and durable transport-address throttling
are required. Final HTTP/grant/session regression passes 33/33 (67.35s), workspace
build 12/12, lint 20/20, typecheck 24/24, native units 60/60 and retained API
155/155 pass. Actual exported Functions exchange/read/CSRF/logout plus prior
runtime journeys pass with live provider disabled. OpenAPI now has 123 operations
with earlier contracts semantically preserved; this is not an overall completion
percentage. Full portal mutations, notification delivery, browser/cloud acceptance
and full backend acceptance remain pending. See
[public portal scope](firebase/NATIVE_PORTAL_READS.md).

FB-PORTAL-012A internal grant/session authority is locally verified under ADR059. Private native
issuance now checks current staff appointment-write or verified inbound patient
ownership; grants use hashes and active/pending per-appointment pointers. Sessions
recheck current scope and expiry, and CSRF/step-up guards precede future mutations.
The retained SQL credential and timing policy helpers are shared unchanged.
Final Auth/Firestore integration passes 21/21 (43.12s), including revocation racing
session creation and a valid foreign grant in a corrupted token lookup. Native
units 60/60 (including seven origin configuration cases), retained API 155/155 and
workspace build 12/12, lint 20/20 and typecheck 24/24 pass. Existing exported
Functions runtime smoke passes with live provider disabled. Public portal routes/read models, OTP, action
intents, notification delivery/activation and full backend acceptance remain
pending. See [portal access scope](firebase/NATIVE_PORTAL_ACCESS.md).

FB-WHATSAPP-011H4F internal patient reception handoff is locally verified under ADR058. The
internal coordinator accepts current signed reception choices and explicit
global reception intents. One conditional commit changes to unassigned HUMAN,
rotates the BOT epoch and stages a fixed SYSTEM acknowledgement with patient
audit/source completion. Its durable purpose-bound receipt allows only that
acknowledgement in the exact resulting HUMAN epoch; subsequent staff actions
invalidate dispatch. Final signed-inbound handoff integration passes 18/18
(60.22s); retained BOT 26/26, information 14/14, booking 18/18 and appointment
17/17 pass in the affected runs documented in
[handoff verification](firebase/NATIVE_PATIENT_HANDOFF.md). Workspace build 12/12,
lint 20/20, typecheck 24/24 and native units 53/53 pass. Consumer registration,
appointment/reminder SYSTEM notifications, portal and cloud acceptance remain
pending. Existing exported Functions runtime smoke passes with live provider
disabled. It does not enable or verify a public workflow consumer.

FB-WHATSAPP-011H4E internal clinic information is locally verified under ADR057. The internal
coordinator now builds the root menu from current entitlements and reads real
address/contact, recurring doctor hours, active service details and effective
fee/duration ranges. Shared retained money/range helpers preserve SQL behavior.
Signed-inbound integration passes 48/48 (297.88s): 13 information, 18 booking and
17 appointment cases. A subsequent combined-menu booking/cancellation test passes
1/1 (12.75s), verifying domain commits and signed navigation with the full menu.
Workspace build 12/12, lint 20/20, typecheck 24/24 and scheduling/native units
21/21 and 53/53, retained API units 155/155 and the existing exported Functions
runtime smoke pass. No production workflow trigger or public information-flow
E2E is enabled. Complete handoff, portal/SYSTEM notifications and consumer
registration remain pending. See [information scope](firebase/NATIVE_INFORMATION_WORKFLOW.md).

FB-WHATSAPP-011H4D internal patient appointment conversations are locally verified under ADR056.
The internal coordinator adds patient-scoped upcoming appointments, cancellation
review and slot/queue reschedule confirmation. Shared prompts and a signed
appointment snapshot guard preserve current selection and stale-review safety.
Signed-intake integration passes 35/35 (250.17s): 17 appointment and 18 retained
booking cases. Native units 53/53, retained API 155/155 and workspace build/lint/
typecheck pass. No public consumer is enabled; information/handoff, portal links,
SYSTEM delivery and trigger/recovery registration remain required. See
[appointment conversation scope](firebase/NATIVE_APPOINTMENT_WORKFLOW.md).

FB-WHATSAPP-011H4C internal ordered booking execution is locally verified under ADR055.
The internal executor orders pending inputs by server enqueue time, normalizes
legacy inputs in bounded pages and commits real booking/state/source/reply plans.
Current menu grants bind clinic/conversation/patient/BOT epoch/revision/expiry;
slot and queue booking require an explicit current confirmation. Signed-intake
integration passes 93/93 (254.98s), including 18 workflow cases, and current-grant
units pass 8/8 (native 52/52). Workspace build/lint/typecheck, retained API units
155/155 and existing exported Functions runtime pass. Complete appointment/
information/handoff flows and trigger/recovery registration remain pending; no
production consumer is enabled. See [booking scope](firebase/NATIVE_BOOKING_WORKFLOW.md).

FB-WHATSAPP-011H4B patient queue-session moves are locally verified under ADR054.
The internal adapter preserves appointment/entry/reference/quoted money, allocates
the next target token and commits current patient authority, reminder anchors and
reply/source changes atomically. Existing patient/staff/Doctor/queue/BOT regression
passes 79/79; final queue-move integration passes 16/16 (48.09s). Workspace
build/lint/typecheck, units and actual Functions runtime pass. No public patient
flow is enabled. Full deterministic workflow and backend acceptance remain
pending. See [queue move scope](firebase/NATIVE_PATIENT_QUEUE_MOVES.md).

FB-WHATSAPP-011H4A patient appointment plans are locally verified under ADR053.
Verified inbound patient identity now feeds the existing transactional booking,
time-slot move, cancellation and queue allocation kernels without a staff actor.
Expanded patient/staff/Doctor/queue/BOT regression passes 79/79 (244.11s),
including 15 patient cases. Workspace build/lint/typecheck and native/retained API
units and actual Functions runtime pass. No workflow consumer
or new public endpoint is enabled. See [patient plan scope](firebase/NATIVE_PATIENT_APPOINTMENTS.md).

FB-WHATSAPP-011H3C BOT TEXT/INTERACTIVE reply delivery is locally verified under
ADR052. Internal reply preparation ties one atomic response to
its processed signed inbound journal and uses current clinic/plan, peer,
connection, BOT epoch and window checks without a fabricated staff session.
Payload schemas/action normalization are shared with SQL. Workspace build/lint/
typecheck, SQL/native units, affected integration 122/122 (246.82s), all 26 BOT
cases and actual Functions BOT-origin/disabled-interactive trigger pass.
The deterministic workflow consumer, SYSTEM intents and full backend remain
pending. See [bot reply scope](firebase/NATIVE_BOT_REPLIES.md).

FB-WHATSAPP-011H3B approved staff TEMPLATE sending is locally verified under
ADR051: configured actual-approval selection, strict scoped
HTTP routes, durable queue reuse and current approval/configuration dispatch
checks. Focused emulator regression passes 93/93 (216.11s), including the first
31 template-send cases. Final template coverage passes 32/32 (72.16s), including
signed delivery recovery after phone replacement without resending. Native build,
lint/typecheck, units 44/44 and actual Functions routes/disabled-template trigger
pass. Interactive/BOT/SYSTEM sends and the full Firebase goal remain incomplete. See
[send scope](firebase/NATIVE_TEMPLATE_SENDS.md). The full Firebase goal remains active.

FB-WHATSAPP-011H3B template creation/setup passes the full native regression:
360/360 (746.20s), including all 30 setup cases. Durable configured setup,
shared-account identity claims, current-authority dispatch, unknown-outcome
quarantine and password-confirmed reconciliation are implemented under ADR050.
Workspace build/lint/typecheck, native unit 44/44, shared contracts 104/104 and
retained API 155/155 pass. The final actual Functions setup/review/disabled-provider
trigger repeat and prior journeys pass. Template creation/setup is locally verified.
Workflow template sends and the full Firebase backend remain incomplete. See
[setup scope](firebase/NATIVE_TEMPLATE_SETUP.md).
Current OpenAPI has 119 operations: 109 match the original 153-route audit and 10
are added native recovery/progress routes. Approximately 71% route coverage is
not an overall backend completion percentage.

FB-WHATSAPP-011H3A is locally verified: account-bound provider template
catalogue, configured options/capabilities, durable paged refresh and redacted
progress APIs (ADR049). Full native 330/330 (679.39s), including all 26 catalogue
cases, and native unit 40/40 pass. Actual Functions template routes and Firestore
sync trigger pass with live provider disabled, as do prior journeys. OpenAPI
records 114 implemented operations. Initial full native run: 328/329 (738.58s),
with a 180-second timeout in the unchanged 100-token booking race. Its isolated
repeat passes (135.14s test; 136.71s total), and the clean full repeat passes
without overlapping builds/checks. No timeout or concurrency assertion was relaxed.
Creation/setup and staff template dispatch are verified above. Workflow template
sends and the full Firebase backend remain incomplete. See
[template scope](firebase/NATIVE_TEMPLATES.md).

Historical delivery now resolves immutable outbound ownership before current phone
claims (ADR048), including number replacement, clinic transfer and mixed batches.
Full native 304/304, focused 78/78, maximum 100-event/25-clinic batching and actual
Functions historical/provisional ownership recovery pass.
See [historical delivery](firebase/NATIVE_HISTORICAL_DELIVERY.md). The full backend
goal remains active.

Native staff takeover/resumption and durable manual text replies are implemented
under ADR047; full native integration 287/287, affected integration 37/37 and
Functions runtime pass. This adds
idempotent queueing, current-authority dispatch, bounded known-rejection retry,
unknown-result quarantine and signed delivery reconciliation of send jobs.
See [outbound scope](firebase/NATIVE_OUTBOUND.md). Interactive/template sends,
bot workflows and the rest of the full Firebase goal remain pending.

Full fresh Firebase backend is now authorized alongside the retained PostgreSQL
system (ADR025). The conditional-commit adapter fixes the three earlier local
contention failures: original suite 25/25 and expanded suite 28/28 pass. Separate
Firebase Functions/Auth/Firestore emulators run the new API foundation; user/
health handlers and current-state identity/clinic authorization are implemented.
Native unit 29/29 and expanded identity/session/clinic/billing/staff/settings/catalog/scheduling/patient/appointment/queue/connection/provider-operation/signup/reconciliation/webhook/message-processing/outbound/ownership integration 304/304 pass. Shared permissions
and password hashing remain identical in the old API. Core login/refresh/logout/
required password change, owner activation/reset and encrypted mail outbox are
implemented along with clinic provisioning, listing, status and invitation recovery.
Plans/subscriptions, lifecycle policy and gated seat limits are implemented.
Team administration, doctor-account linkage and own-scope validation are implemented.
Clinic profile/opening-hours APIs, timezone guards and revisioned reminder-policy
reconciliation are implemented (ADR033). Shared reminder timing preserves the
retained SQL behavior. Contracts 102/102 and retained API unit 154/154 pass;
workspace lint/typecheck/build and actual reminder-policy Firestore trigger pass.
Doctor/service catalog, symmetric atomic assignments, readiness, plan limits and
configured specialization import are implemented (ADR034). Shared scheduling
unit 18/18, retained API unit 154/154 and the authenticated Functions catalog
journey pass. Schedules/exceptions, real day/earliest availability, internal
available-date discovery and Doctor own profile/schedule APIs are implemented
(ADR035). Shared candidate generation and inherited-break rules preserve SQL
behavior. OpenAPI records 109 implemented operations. The actual Functions
staff/Doctor scheduling and stored-blocker journey passes.
Patient create/list/detail, scoped phone uniqueness and real operational history
are implemented (ADR036). The actual Functions patient/history journey passes.
Staff appointment list/get/create/reschedule/cancel/transitions, shared state
machine, atomic reminder/event/audit writes and linked queue cancellation are
implemented (ADR037). The 100-request booking race across independent clients,
atomic move rollback and actual Functions create/move/cancel journey pass.
Doctor own appointment listing and complete/no-show actions are implemented with
server-derived active linkage and the same atomic reminder/event/audit logic
(ADR038); final commit rejects revoked linkage. The actual Functions own-Doctor
appointment journey passes.
Staff and Doctor token queues are implemented (ADR039), including fresh atomic
allocation, retained session counters/closure, idempotent call-first and guarded
advance. The full native suite passes, including 100 concurrent allocations
across two clients. Original POC regression passes 28/28; the real Functions
staff/Doctor queue journey passes. Portal/bot patient queue reschedule/status, notifications,
messaging and remaining SaaS/deletion APIs are pending; the full goal remains active.
The shared Meta provider foundation is implemented (ADR040): both backends reuse
transport, parser, signature and provider rules; native emulator construction
requires an injected test transport. Retained API unit 155/155 and native unit
14/14 passed for that foundation package.
See [provider scope](firebase/NATIVE_WHATSAPP.md).
Native encrypted connection get/save/validate/access-token/rotate routes are
implemented (ADR041). Focused connection integration 20/20 and native unit 19/19
pass, as does the full native regression 176/176. Actual Functions encrypted
storage/claims/redaction/rotation passes. See [connection scope](firebase/NATIVE_WHATSAPP_CONNECTIONS.md).
Durable subscribe/disconnect/status and internal registration processing are
implemented (ADR042). The full native suite passes 195/195, including 19 operation
cases, shared-account membership races and unknown-outcome quarantine. Actual
Functions local-disconnect/status/created-worker verification passes. Templates/
webhooks/messaging/portal and cloud
acceptance remain pending. See [operation scope](firebase/NATIVE_WHATSAPP_OPERATIONS.md).
Platform Owner Embedded Signup session/completion/progress APIs, one-use code
capture and encrypted background registration/subscription are implemented
(ADR043). Initial focused 59/59 and final full native 217/217 pass, including
reconnecting after encryption-key retirement. Actual Functions signup
authorization/progress/created-worker verification passes. Real Meta/cloud/browser
acceptance remains pending. See [signup scope](firebase/NATIVE_EMBEDDED_SIGNUP.md).
Platform Owner uncertain-operation review and password-confirmed reconciliation
are implemented (ADR044), with explicit settled-provider evidence, revision/lease
fences, immutable receipts and forced connection review. Full native 233/233,
native unit 23/23 and contracts 104/104 pass. Actual Functions review/password
rejection, resolution/replay and audit verification pass. See
[operator scope](firebase/NATIVE_PROVIDER_RECONCILIATION.md).
Signed raw-byte webhook receipt and callback verification are implemented
(ADR045), including atomic deduplication, minimized inactive tombstones, app-bound
approval and resumable callback projection. Full native 250/250, including
100 concurrent duplicate receipts, passes. Actual Functions raw signature/receipt/
replay, callback audit and Firestore-trigger projection pass. Leased message/
status projection is covered below; workflows and sending remain pending. See
[webhook scope](firebase/NATIVE_WEBHOOK_INGESTION.md).
Leased inbound and delivery projection are implemented (ADR046), including scoped
patient/conversation/message identities, current HUMAN/plan/connection guards,
monotonic counters/status and audited operational retry. Durable processing lanes
resolve the initial 100-message contention timeout; full native 268/268 and final
processor 18/18 pass. Actual Functions dual receipt/projection, processing status/
scoping and release-trigger checks pass. Deterministic
workflow intents and downstream delivery work remain pending. See
[message scope](firebase/NATIVE_MESSAGE_PROCESSING.md).
See [active native implementation](firebase/NATIVE_BACKEND_IMPLEMENTATION.md).
Fresh initial Platform Owner bootstrap is also implemented with real Firebase
identity creation, recoverable pending setup and singleton protection. Native
integration includes setup-to-login HTTP flow and clinic invitation recovery.
Real mail delivery and Scheduler/IAM/index
deployment require staging verification; no real emails were sent.
The S00/S01 entries below are historical evidence, not current completion claims.

Firebase migration S00 repository audit and S01 additive emulator/static-hosting
spike on `feature/firebase-native-migration`. Audit covers 41 models, 32 SQL
migrations and 153 REST/SSE operations with source contracts and runtime Swagger.
Existing NestJS/Prisma/PostgreSQL/Redis/BullMQ and Admin behavior are preserved.
G1 remains closed: the final Firebase run passes 22/25 tests, with 100-way token,
webhook-processor and reminder contention failures. No full database rewrite,
paid cloud deployment, live data change or production cutover was performed.
See [executed evidence](firebase/FIREBASE_POC_TEST_RESULTS.md),
[architecture decision](firebase/S01_ARCHITECTURE_DECISION.md) and
[backlog](firebase/MIGRATION_EXECUTION_BACKLOG.md). Previous entries are historical.

Deletion controls are implemented on `codex/deletion-controls`, created from main
after UI PR #29 was merged. Reversible removal, restore and password-confirmed
Platform Owner permanent deletion cover patients, doctors, services, staff, clinics
and plans. Formatting, lint, strict typecheck, builds, all 483 unit/component tests,
252 database/domain integration tests and 6 API E2E tests pass. The local additive
migration is applied. Browser verification and hosted validation are recorded in
[the deletion audit](RECORD_DELETION_AUDIT_2026-10-11.md) and
[PR #30](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/pull/30).

Input/select focus and CI formatting refinement is locally verified on
`codex/mui-app-ui`. Composite fields use one rounded focus surface; standalone
fields retain visible focus and validation colors. GitHub's reported failure
was formatting in two report files, with lint skipped. Local formatting, lint,
typecheck, build and unit suites pass. LF checkout policy prevents Windows
line-ending failures. See
[the field/CI report](redesign/FIELD_FOCUS_CI_2026-10-11.md).
All 64 module/visual browser reviews pass. Dedicated field regressions pass
in Chromium, Edge, Firefox and WebKit. Live hosted verification is recorded in
[review PR #29](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/pull/29).

Shared header and typography refinement is complete on `codex/mui-app-ui`.
Clinic/platform headers have clearer title/context hierarchy, bounded account
text and responsive clinic controls. Global CSS, Tailwind and MUI share an
explicit local sans-serif font. Page titles, section labels and portal branding
use consistent hierarchy. See
[the header/typography report](redesign/HEADER_TYPOGRAPHY_2026-10-11.md).
Header titles now use 24px on desktop and 20px on phones; context labels are 16px,
account names are 16px and account roles are 14px. Shared captions outside the
header retain their existing scale. Lint, strict typecheck, Admin build and 208 Admin
tests pass. Chromium module/visual reviews and corrected header reruns cover
all 71 applicable selected Windows cases and 22 Linux cases; Firefox/WebKit
each pass 5 final header checks. Persistence integration is not applicable.
The final Windows Chromium/Edge header run passes all 10 checks.

The sidebar toggle now aligns with the clinic branding in a single header row,
with tighter spacing above navigation. Collapsed desktop and automatic tablet
rails retain their responsive behavior. Header alignment, navigation, drawer
state and phone/tablet boundaries pass 4 focused Chromium journeys.

The navigation size toggle is now icon-only, retaining its accessible name and
tooltip. The unreferenced Admin `api-health.tsx` component and its obsolete
documentation entry have been removed after checking imports and references.

Platform clinic setup sections now have consistent outside spacing; the pending
owner invitation, WhatsApp connection and messaging setup no longer touch.
Desktop/tablet/phone spacing and adjacent module reviews pass. See
[the card spacing report](redesign/CARD_SPACING_2026-10-10.md).

Drawer and shared-background refinement is complete on `codex/mui-app-ui`.
The subsequent reported plain-text button issue is guarded by shared static MUI
action styles, with a generated-style-loss browser regression. The background
now uses medical/hospital illustrations at the user's preferred light opacity.
Windows Chromium passes
91 cases with one optional capture skipped; lint, typecheck, build and all 208
Admin component tests pass.
Desktop navigation can collapse to an icon rail; shared drawers can expand while
preserving unsaved form state. A local subtle pattern covers the app canvas,
login, portal, drawer bodies and Inbox history. See
[the drawer/background report](redesign/DRAWER_APPEARANCE_2026-10-10.md).
Lint, strict typecheck, Admin build, 208 component tests, the Chromium workflow
suite with a successful isolated timeout rerun, and focused Edge/Firefox/WebKit
checks pass. Database integration is not applicable to this presentation package.

The active UI package is now on `codex/mui-app-ui` in the primary checkout.
MUI controls/theme and a Tailwind token/layer bridge cover Auth, clinic and
doctor workspaces, Platform Owner and patient portal. An image-first review
corrected tablet toolbars/tables, phone summaries, checkbox/radio alignment,
Settings headers, Dashboard density, My Work headings, portal logout wrapping
and populated staff-queue presentation. Existing domain and API behavior is
preserved. See [the MUI refinement report](redesign/MUI_REFINEMENT_2026-10-10.md)
and [the before/after gallery](redesign/mui-refinement/README.md).
Local UI verification is complete; no deployment is part of this UI package.
The older entries below are historical implementation/release work.

The user clarified the active task as UI correction only. A fresh rendered review
found and corrected phone input sizing, narrow plan drawers, suppressed focus
rings, an obscured Inbox Send action, long-message wrapping, keyboard access to
message history and specialization popup accessibility/keyboard handling. See
[the UI correction follow-up](redesign/UI_CORRECTIONS_2026-10-09.md).
Backend fixture repairs and release rollout are separate from this UI package.

Premium UI work is implemented locally on `codex/premium-clinic-ui`, created
from `main` at `9c96bff4fd311110ff857a690effcec31330aa0b`. The existing stack,
contracts, API calls and domain behavior are preserved. Quiet Clinical Precision
tokens, distinct operational success, readable metadata, mobile form text,
restrained Auth/Portal surfaces, keyboard focus and the appointments toolbar
overflow correction are in place. Dashboard staff attention is presented first.
The 48-surface inventory count is corrected and all 18 CSS imports have documented
ownership. See [the implementation and review evidence](redesign/PREMIUM_UI_2026-10-09.md).
The [completion audit](redesign/PREMIUM_ACCEPTANCE_AUDIT_2026-10-09.md) maps every
ticket and all 48 surfaces to current evidence and missing acceptance. Admin CI
uses the pinned Playwright Linux image so visual baselines have a stable runtime.
Local UI implementation is ready for review; G0 design approval and G7 release
acceptance are not signed off. The earlier full API integration exposed four
inherited failures in unchanged schedule/outbound-reminder suites; those remain
recorded for release acceptance, without expanding the UI correction scope.
No backend production code was changed.

The 2026-10-07 UI visual-affordance and layout audit remediation is implemented
across the Admin and patient portal surfaces. Shared secondary and destructive
button variants now render consistently; appointment, doctor, service, patient,
Inbox, Platform Owner and Settings controls have stable labels, spacing and
responsive placement; interactive directory rows expose clear actions; static
status/fact content no longer imitates controls; and cancellation has an
explicit danger hierarchy. A source-level affordance regression contract was
added. Admin lint, typecheck, unit/component tests, production build, Chromium
journeys and the Edge boundary pass. This Windows host currently fails to launch
the downloaded Firefox and WebKit runtimes before page creation, so those two
browser launches remain an environment verification gap rather than a product
test failure.

The 2026-10-07 deep permission/plan audit remediation is implemented across all
16 findings. Conditional body permissions now participate in entitlement
checks, runtime grants enforce transitive plan dependencies, cross-resource
mutations require symmetric authority, Doctor self-service is server-scoped,
staff-limit downgrades fail safely, reports are tenant-scoped, and the Admin UI
fails closed. See `PERMISSION_PLAN_FIXES_REMEDIATION_REPORT_2026-10-07.md`.
Source checks and production builds pass; PostgreSQL-backed acceptance remains
open because Docker Desktop did not expose a usable engine or test database on
this host.

2026-10-07 permission audit: corrected plan dependency validation, explicit
replacement-plan repair, permission-filtered clinic workspaces and doctor
schedule field authorization. See `PERMISSION_AUDIT_2026-10-07.md` and ADR 021.
Live S4 reassignment and actual clinic doctor records remain unverified; no
production data or subscription was modified.

Secure UI redesign P00 through P14 are complete on
`codex/secure-ui-redesign-v2` against baseline `544550f`. All 48 visible
surfaces are mapped to their current source, actions, authority boundary,
states, and representative module evidence. The real Playwright Chromium suite
now uses deterministic auth, clinic and role fixtures; covers login recovery,
URL history, tenant switching, role navigation, phone overflow and the invalid
portal boundary; runs axe; attaches screenshots; and uploads CI failure
artifacts. P02 adds semantic colour/type/spacing tokens, shared page, button,
field, status, state and keyboard-tab primitives, focused modal regression
coverage, a development-only isolated preview, and a zero-exception
serious/critical axe gate. P03 adds the responsive desktop shell, tablet rail,
phone four-plus-More navigation, unified authorized deep links/history, and a
dirty-state guard for browser Back/Forward. P04 adds the shared accessible
booking/detail/reschedule modal foundation, keyboard patient combobox, guided
five-step fixed-time/token-queue booking, mode-correct review, inline patient
creation, dirty-close protection, and deterministic conflict/slow/empty/phone
coverage. P05 extracts the day/week/upcoming workbench presentation, centralizes
the detail action matrix, and completes accessible desktop/phone appointment
state presentation. P06 fixes inbox history with a paired `(createdAt, id)`
cursor and collision-boundary client/API coverage. P07 completes the responsive
Inbox list/thread/context/composer hierarchy and software-keyboard-safe phone
thread. P08 preserves the queue during stale staff races and reloads the
authoritative snapshot. P09 adds purpose-built phone patient cards while
retaining accessible create/detail drawers and the authorized Inbox cross-link.
P10 separates Doctor detail into five accessible operational tabs and gives My
Work phone-native, Doctor-scoped appointment/patient views. P11 completes the
responsive Services directory and accessible Details/Doctors editor while
preserving exact fee, status and eligibility rules.
P12 completes the permission-filtered Settings and provider-readiness workspace,
including a phone section picker, partial-failure isolation and sensitive-action
guards. P13 completes the separate responsive Platform Owner workspace with a
searchable clinic master/detail, reviewed plan capabilities and guarded billing
flows. P14 completes the mobile-first patient portal with fail-closed link and
verification boundaries, token prominence and stale-refresh recovery.
P15 local hardening is in progress: temporary repair/polish cascade layers have
been removed or converted to focused module styles, a CSS architecture guard is
active, and nine breakpoint widths now run in Chromium, Edge, Firefox, and
WebKit projects. The complete deterministic journey suite passes in Chromium,
Edge, WebKit, and the pinned Playwright Linux Firefox runtime; this Windows host
still cannot activate its downloaded Firefox runtime. Hosted exact-head CI,
physical-device testing, staging product sign-off, and the staged rollback
exercise remain open.

The 2026-09-23 final incident and full-audit remediation is implemented and
locally verified on `codex/platform-owner-mail-fix`. New
clinics now fail closed until subscription assignment, the grandfathered
no-subscription cohort is explicit, lifecycle dates and statuses are enforced,
Admin navigation and nested workspaces follow effective entitlements, assigned
plans are immutable, background WhatsApp/reminder work is gated and reconciled,
and offline payments are idempotent with clinic-scoped pagination. ADR 020 and
the final remediation record document the policy and patient-safety exceptions.

Appointment WhatsApp confirmation reliability remediation is implemented in
the current worktree. Configuration blockers no longer consume bounded send
attempts, blocked work is re-evaluated after template/connection recovery, one
shared predicate governs confirmation readiness and template selection, and
reconciler failures are logged without patient data. Manual replacement links
remain pending while the prior link stays active and rotate atomically only
after provider acceptance; a later delivery failure restores the prior grant.
Appointment details poll active delivery states, distinguish provider acceptance
from delivered/read callbacks, and guard manual replacement behind an explicit
confirmation. The complete migration chain and database-backed notification,
API integration, API E2E, and database integration suites pass against isolated
disposable PostgreSQL and Redis services; the existing clinic database was not
modified.

Platform Owner mail and onboarding reliability is in progress on
`codex/platform-owner-mail-fix`. The first Phase 1 slice now persists owner
invitation delivery state, preserves clinic creation when delivery fails,
exposes the latest status and attempt time in the Platform Owner clinic view,
and provides a Platform-Owner-only audited retry action with short-window
duplicate-send protection. Pending owner emails can now be corrected inline;
the protected update normalizes and checks uniqueness, invalidates prior links,
sends a fresh invitation, and audits the change. Blank Resend credentials fail
locally as not configured instead of making a rejected provider request. Real
provider/domain/link acceptance remains a staging requirement and has not been
represented as locally complete.
The Admin shell session transition also keeps a stable React hook order, so
moving from the initial refresh state into an authenticated clinic or platform
workspace no longer trips the application error boundary.

UI and Accessibility Audit Remediation (UI-01 through UI-12) & Platform Owner Plans/Billing Modernization is complete on `feat/ui-accessibility-audit-remediation`. All 12 audit issues from the comprehensive UI audit report are remediated and verified. Platform Owner navigation, permissions, and context isolation are restored: viewing Plans and Billing no longer kicks the user to Dashboard or traps them in a clinic context, and topbar/user copy correctly reflects platform administration. The Plans workspace now features an accessible slide-over drawer (`ModalSurface`) with capability categorization and group toggles. The Billing workspace features an accessible slide-over drawer for offline payment entry, isolating subscription terms and payment recording.

SAAS-013 final clinic-staff and Doctor workspace acceptance is complete on `codex/saas-013-final-workspaces-20260915`, stacked on SAAS-012. The Doctor workspace now provides My Day, My Appointments, My Queue, My Patients, and My Availability. Queue snapshots and transitions are constrained to the server-resolved linked Doctor inside the same locked transaction; schedule and leave writes use `/doctor/me` without accepting a client Doctor ID. Clinic staff permission editing has focused UI coverage proving broad clinic grants do not change the Doctor role, and obsolete Manager wording has been removed from the active staff workflow. Full hosted CI passed on implementation commit `633139a` in run `34963479042`, including migrations, integration, E2E, production builds, readiness, and non-root container gates.

SAAS-012 Clinic lifecycle management is complete on `codex/saas-012-clinic-lifecycle-20260914`, stacked on SAAS-011. Platform Owners can suspend, mark inactive, and reactivate clinics through a validated, transactionally locked API and confirmable Admin controls. Every real transition is tenant-audited, idempotent status requests are no-ops, subscriptions and operational data are not mutated, and existing backend guards suppress clinic-scoped APIs, portal access, and inbound WhatsApp processing while a clinic is not active. The branch also repairs inherited SAAS test drift around permission ordering, stable entitlement errors, retired Clinic `ADMIN` creation, and the post-migration database constraint. Hosted exact-head CI passed on commit `8f17bc1` in run `34937213951`.

SAAS-011 Platform billing management UI is functionally complete on `codex/saas-011-platform-billing-ui-20260914`, stacked on SAAS-010. Platform Owners can select clinics, create or update subscriptions, manage lifecycle status and explicit quota overrides, see effective staff usage/over-limit state, record immutable offline payments with server-required currency invariants, and review recent payment history. Billing participates in the global unsaved-change guard and never silently mutates subscription dates or status when a payment is recorded. Focused Admin coverage verifies subscription display/create/update and payment recording. Full repository CI remains intentionally deferred until the stacked billing sequence is release-validated.

SAAS-010 Platform plan management UI is functionally complete on `codex/saas-010-platform-plan-ui-20260914`. Platform Owners can list active and archived plans, create and edit commercial settings and feature entitlements, archive active plans with confirmation, and leave the Plans workspace safely with unsaved-change protection. Plan currency wording is context-correct and focused Admin coverage verifies load, create, edit, archive, and dirty-state behavior. Full repository CI remains intentionally deferred; the stacked SAAS-009 parent currently has an inherited API lint blocker.

SAAS-005 is complete on `codex/saas-005-doctor-user-link-20260913`. Clinic
Owners can create a login for an existing active, unlinked Doctor profile in one
transaction. The server creates the login-only User, active DOCTOR membership,
forced first-login password state, and tenant-bound Doctor link atomically. A
Doctor-context guard derives every self-service Doctor ID from the authenticated
User and active clinic membership, so clients cannot select or override another
Doctor. The Admin exposes only the Doctor's own profile, appointments, schedule,
exceptions, and queue foundation; broader configurable permissions remain
fail-closed until SAAS-006. ADR 018 records the identity and own-scope boundary.

The 2026-09-12 reliability hardening package is merged into `main` at `9e621dd358f7764d9410dd63a688a35b3a8d550e`. It keeps outbound messages durable as `QUEUED + NOT_STARTED` across transient Redis/BullMQ enqueue failures, adds automatic worker startup/30-second recovery dispatch, adds stuck/uncertain outbound metrics, makes `TOKEN_QUEUE` booking mode authoritative for Admin action safety even when queue detail data is missing, and adds a high-risk review/release checklist to every pull request. Exact-head hosted CI run `34682298415` completed successfully, including integration, E2E, migrations, production builds, readiness, and container gates. Repository protection and live production/Meta acceptance remain external requirements.

WP-PT-001 through WP-PT-012 are complete. WP-PT-013 is release-ready except for hosted exact-head CI and its mandatory live clinic acceptance: Android and iPhone WhatsApp link preservation, a real reception token booking, real cancel/reschedule verification, and the monitored one-doctor pilot. Automated portal, token-queue, security, tenancy, concurrency, migration, API, and browser gates pass on the synchronized `main` candidate. The current results and outstanding evidence are recorded in [the September 8 pilot evidence record](pilot/patient-portal-token-queue-evidence-2026-09-08.md).

The Issues 6–8 audit is verified against baseline `21f3525` on `codex/issues-6-8-audit`. The confirmed CI failure was a concurrent Supertest listener/cleanup race, now repaired without changing production behavior or weakening load assertions. Full local Windows and Linux integration checks pass. See [the repair evidence and acceptance limits](ISSUES_6_8_VERIFICATION_2026-09-05.md); no independent Issue 7 or Issue 8 defect was confirmed, and remote CI on the repair has not run.

The local implementation of `FINAL_MASTER_FIX_PLAN_2026-09-04_v3.md` is complete on `codex/fix-all-audit-20260824`. The deterministic V1 now uses one effective booking policy/readiness model, actual-availability date discovery, signed bidirectional WhatsApp pagination, stale-state protection, locked patient time boundaries, clinic-status and late-event suppression, service-first catalog configuration, shared DoctorService locking, typed runtime configuration, centralized queues, hardened release tooling, server-authoritative setup state, and guarded Doctor edits. No production deployment, merge, push, or external Meta action was performed.

## Completed

- [x] FB-TEST-022A — complete local automated test audit, ADR084 bounded atomic
      webhook repair with fresh 115-case regression, dependency security patches,
      Node24 exported-runtime proof, SQL/POC/browser/Hosting verification and CI
      environment fixes. Retain the documented full-audit rerun limits and the
      separate cloud/live acceptance gates.

- [x] FB-DELETION-020B — password-confirmed durable permanent removal for all six
      resources, scoped progress, lease recovery, audited failure/resume, owned graph
      cleanup and signed replay suppression under ADR081.
- [x] FB-API-PARITY-021 — private metrics and retained completed template responses
      under ADR082/083; all 153 retained routes/success statuses match, with verified
      local persistence, builds, PostgreSQL reference checks and Functions runtime.

- [x] FB-DELETION-020A — eight retained scoped/platform inventory, preview,
      archive and restore APIs, current authority/capacity/owner rules and fresh
      conditional patient/clinic blockers; ADR080. Permanent deletion remains.

- [x] FB-OPERATIONS-019C — retained dedicated reminder replay and provider raw
      payload retention, current policy/identity checks, effective recovery
      pointers, proof preservation, audited conditional batches; ADR078/079.

- [x] FB-OPERATIONS-019B2 — retained ordinary-message replay, isolated accepted
      transport attempts, current authority/origin/policy checks, preserved
      provider history and confirmation/OTP/BOT authority; ADR076/077.

- [x] FB-OPERATIONS-019A — retained failure directory and UUID webhook replay,
      scoped lookup integrity, transactional queue/audit and current processor
      authority/idempotency guards; ADR075. Remaining operational APIs are pending.

- [x] FB-REPORTS-018 — retained clinic audit summary/export routes, current
      permissions/plan checks, safe metadata/change adaptation, legacy UUID
      cursors and bounded filtered pages; ADR074.

- [x] FB-PAYMENTS-017 — retained offline payment create/list/detail contracts,
      platform-only authority, transactional audit/idempotency, current linked
      references, currency validation and bounded filter/cursor queries; ADR073.

- [x] FB-ANALYTICS-016 — retained dashboard, owner overview and appointment
      history contracts with authenticated clinic access, shared status counts,
      clinic-calendar boundaries and actual queue/catalogue data; ADR072.

- [x] FB-WHATSAPP-011H6B — retained test-send route, dedicated management authority,
      audited/idempotent queue, mode preservation and current permission checks;
      ADR071.

- [x] FB-WHATSAPP-011H6A — durable provider read acknowledgements, current source/
      connection checks, tenant isolation, bounded idempotent retries and trigger/
      scheduled recovery; ADR070.

- [x] FB-WHATSAPP-011H5 — register the complete deterministic coordinator with
      signing setup, ordered trigger/recovery, bounded sanitized failures and
      source validation before migration/recovery writes; ADR069.

- [x] FB-PORTAL-012E2 — scheduled 24-hour/two-hour reminder dispatch, current
      authority checks, idempotent staging, bounded fair recovery, normal/signed
      settlement and stale cancellation protection; ADR068.

- [x] FB-PARITY-015 — current API comparison, isolated PostgreSQL verification,
      portal URL and 19 response compatibility repairs, regression guard and
      exported Functions verification pass under ADR067. Full parity remains
      pending: 24 routes, two template-processing contracts and background work.

- [x] FB-INBOX-014 — native Inbox reads, assignment, unread state and SSE; affected
      WhatsApp regression and actual Functions journeys pass under ADR066. Real
      Meta acceptance remains pending configuration and an authorized recipient.

- [x] FB-AUTH-013 — login and account API parity, current identifier/email-claim
      validation, HTTP recovery and actual Functions session journeys; ADR065.

- [x] FB-PORTAL-012E1 — automatic durable confirmations, protected notification
      status/resend APIs, encrypted pending portal links, current text/approved
      template dispatch, captured/signed-evidence activation and bounded recovery.
      Affected integration 172/172, final focused 25/25, units/workspace/native
      checks and actual Functions runtime pass (ADR064). No production deployment
      or live recipient send was performed.

- [x] FB-PORTAL-012D2 — scoped real reschedule options and prepared atomic
      slot/queue moves, shared cross-action idempotency/security, target/source
      snapshots, reminder/grant updates and current capability flags. Affected
      integration 59/59, native checks and exported Functions runtime pass (ADR063).

- [x] FB-PORTAL-012D1 — verified-challenge prepared portal cancellation, real
      PATIENT portal actor, session-bound idempotent commit and atomic appointment/
      queue/reminder updates. Final 17/17 cancellation tests, retained affected
      92/92, native checks and actual Functions runtime pass (ADR062).

- [x] FB-PORTAL-012C — session-bound OTP request/verification, encrypted SYSTEM
      authentication-template delivery, durable rate/attempt limits and single-use
      step-up. Native units 63/63, retained API 155/155, affected integration
      208/208, workspace checks and exported Functions runtime pass (ADR061).
      Portal actions, notification links and live/cloud acceptance remain pending.

- [x] FB-WHATSAPP-011H4D — internal patient appointment coordinator, scoped
      upcoming lists/cursors, explicit cancellation and slot/queue move reviews,
      signed snapshot/duration guards and shared prompt construction; workflow
      integration 35/35, native units 53/53, retained API 155/155 and workspace
      checks pass (ADR056). Complete consumer registration remains pending.
- [x] FB-WHATSAPP-011H4C — internal ordered executor, bounded legacy queue
      normalization, current signed menu grants, real slot/queue booking and
      source-epoch guards; affected integration 93/93, native units 52/52,
      retained API 155/155, workspace checks and existing Functions runtime pass
      (ADR055). Complete consumer and trigger/recovery registration remain pending.
- [x] FB-WHATSAPP-011H4B — internal verified-patient queue-session moves with
      preserved identity/money/history, fresh target capacity/counters and atomic
      appointment/entry/reminder/source/reply writes; final queue integration
      16/16, existing affected regression 79/79, workspace checks, units and actual
      Functions pass (ADR054). Workflow/portal integration remains pending.
- [x] FB-WHATSAPP-011H4A — internal verified-patient booking, time-slot move,
      cancellation and queue allocation plans with atomic source/reply composition,
      quoted-term checks, PATIENT attribution and reminder/queue invalidation;
      affected integration 79/79, workspace checks, units and actual Functions pass
      (ADR053). Full ordered patient workflows remain pending.

- [x] FB-WHATSAPP-011H3C — internal BOT text/interactive reply staging from real
      signed input, immutable provenance, current-mode/epoch/plan/window dispatch,
      shared sender recovery and historical BOT delivery; 122/122 affected cases,
      units 44/44, retained API 155/155 and actual Functions pass (ADR052).
- [x] FB-WHATSAPP-011H3B — durable configured template creation/setup and approved
      staff TEMPLATE dispatch, current-authority/evidence fencing, unknown-outcome
      quarantine and delivery recovery; focused 93/93, final template 32/32,
      native units 44/44 and actual Functions pass (ADRs050/051).
- [x] FB-WHATSAPP-011H3B1 — configured template creation/setup, shared-account
      mutation claims, acknowledgement journaling, uncertain-outcome review and
      reconciliation; full native 360/360 and actual Functions routes/triggers pass.
- [x] FB-WHATSAPP-011H3A — local current-account template catalogue and readiness,
      audited operator option import, stable identities/history, immutable provider
      snapshots and durable paged refresh (ADR049). Full native 330/330, including
      26 catalogue cases, unit 40/40 and actual Functions routes/trigger pass.
      Tenant/role/session/plan/revision fences, partial-snapshot suppression,
      100-request deduplication, maximum page commits, late-result fencing and
      renamed-option selection are covered. PostgreSQL remains intact; template
      creation/setup, TEMPLATE sends, native client polling and cloud/live Meta
      acceptance are pending.

- [x] FB-WHATSAPP-011H2 — local immutable outbound delivery ownership and
      historical phone replacement/reassignment routing (ADR048), per-event mixed
      batch isolation, stable duplicate handling and revisioned leased recovery
      of provisional receipts when confirmation arrives later. Full native 304/304,
      focused 78/78, maximum 100-event/25-clinic batching and actual Functions
      early-callback/historical recovery pass. First payload/lifetime attempts
      remain intact, exhausted lookup failures recover with audit and no send
      replay, live leases are respected and provider-only projection works before
      local alias creation. SQL remains intact. Older native dataset backfill,
      coordinated deletion, operator reconciliation and live/cloud acceptance
      remain separate requirements.

- [x] FB-WHATSAPP-011H1 — local staff takeover/resumption and durable manual TEXT
      replies (ADR047), scoped idempotency/rate limits, current-authority/connection/
      window/epoch dispatch, confirmed-fact recovery, bounded known-4xx retries,
      unknown-outcome quarantine, provider-ID fences and signed webhook settlement
      of outbound jobs. Full native 287/287, affected 37/37 and actual Functions
      takeover/resume/disabled-worker/status checks pass. Shared 24-hour boundary
      preserves SQL behavior. Retired-phone routing, template/interactive/bot sends,
      read acknowledgements, delivery follow-up and complete Inbox remain pending.

- [x] FB-WHATSAPP-011G — local leased inbound/message/status projection, scoped
      patient/conversation/provider claims, monotonic timestamps/unread/delivery
      status, HUMAN/current-plan/routing guards and audited redacted status/retry
      APIs (ADR046). Durable processing lanes fix 100-distinct-message contention.
      Full native 268/268, final processor 18/18, focused 49/49, native unit 29/29
      and actual Functions dual-message projection/status/scoping/release-trigger
      checks pass. SQL uses unchanged shared context/display/status rules. Bot,
      downstream delivery, inbox stream and live/cloud acceptance remain pending.

- [x] FB-WHATSAPP-011F — local callback verification and SYSTEM audit, shared pure
      HMAC verification over original bytes, immutable normalized event receipts,
      atomic tenant routing/deduplication and minimized suppression tombstones
      (ADR045). App-bound approval, dispatch guards and resumable callback pages
      preserve in-flight configuration revisions. Full native 250/250, focused
      17/17, native unit 26/26 and actual Functions raw receipt/replay/callback
      worker pass. RECEIVED event work is pending; message/status business
      processing and live Meta/cloud/browser acceptance remain incomplete.

- [x] FB-WHATSAPP-011E — local Platform Owner review and password-confirmed
      uncertain-provider reconciliation, externally verified settled-effect
      attestation, immutable receipt/audit, original revision/lease fences and
      forced fresh connection review (ADR044). Full native 233/233, including
      15 reconciliation cases and failed-signup cleanup, contracts 104/104,
      native unit 23/23 and actual Functions review/password/resolve/replay/audit
      checks pass. No provider mutation is replayed; live operator rehearsal and
      Meta/cloud/browser acceptance remain pending.

- [x] FB-WHATSAPP-011D — local Platform Owner Embedded Signup session/completion/
      progress contracts, one-use code capture, encrypted recoverable setup,
      guarded registration/subscription and transient credential erasure (ADR043).
      Full native 217/217, native unit 23/23 and actual Functions authorization/
      progress/created-worker journey pass. Twenty-two signup integration cases
      cover duplicate exchanges, current authority, uncertain effects, readiness
      and reconnection after key retirement. Real Meta/browser acceptance remains
      pending; callback readiness is never fabricated.

- [x] FB-WHATSAPP-011C — local durable operation journal, shared-WABA membership
      gates, subscribe/disconnect/status, internal registration/PIN/retry handling,
      confirmed-result recovery and unknown-outcome quarantine (ADR042). Native
      195/195, native unit 20/20 and actual Functions local-disconnect/status/
      created-worker journey pass. Signup routes are covered by FB-WHATSAPP-011D;
      explicit uncertain-effect reconciliation tooling remains pending.

- [x] FB-WHATSAPP-011B — local encrypted connection get/save/validate/access-token/
      rotate contracts, global scoped identity claims, tenant/resource/field-bound
      key rotation, stale-response protection, shared readiness and redacted audit
      (ADR041). Native 176/176, native unit 19/19, retained API 155/155 and actual
      Functions storage journey pass. Provider mutation/delivery remain pending.

- [x] FB-WHATSAPP-011A — shared framework-independent Meta provider, transport,
      webhook parser/event schemas and guarded native factory (ADR040); original
      API injectable wrappers/behavior preserved. Native unit 14/14, retained API
      155/155 and workspace checks pass. Connection APIs/durable ingestion/delivery
      and real provider acceptance remain pending.

- [x] FB-TOKEN-010A — local staff/Doctor queue sessions, fresh atomic allocation,
      monotonic counters, snapshots, guarded advance/close, shared SQL derivation/
      transitions and callback-rejection retry correction (ADR039). Native 156/156,
      original POC 28/28 and actual Functions queue journey pass. Patient portal/bot
      queue operations and cloud acceptance remain pending.

- [x] FB-DOCTOR-010A — Doctor own appointment list and complete/no-show contracts,
      same-transaction linked-Doctor/feature authorization, scoped cursor/ID checks,
      atomic reminders/events/audits and actual Functions own-resource journey
      (ADR038); complete queue actions and cloud acceptance remain pending.

- [x] FB-APPOINTMENTS-009B — local staff appointment contracts, current transactional
      capacity/terms, 100-way cross-client no-double-booking, atomic reschedule/
      cancellation/reminder/event/audit changes, linked queue cancellation and
      shared SQL/Firebase state machine (ADR037); complete queues/Doctor own actions,
      portal/notification delivery and cloud acceptance remain pending.

- [x] FB-PATIENTS-009A — local patient create/list/detail, atomic clinic phone claims,
      scoped real appointment counts/history, shared SQL/Firebase presentation rules
      and authenticated Functions journey (ADR036); full queue lifecycle and cloud
      acceptance remain pending.

- [x] FB-SCHEDULING-008 — local WP-007/WP-008 schedules/exceptions, shared candidate/inherited-break policy, stored appointment overlap queries, day/earliest availability, internal date discovery and server-bound Doctor own profile/schedule routes (ADR035); appointment lifecycle and cloud acceptance remain pending.

- [x] FB-CATALOG-007 — local WP-006 doctor/service configuration, symmetric atomic 500-reference assignments, quota/name/mode guards, shared booking terms/engine/readiness, configured specialization directory/import and scoped audits (ADR034); scheduling APIs and real-cloud acceptance remain pending.

- [x] FB-SETTINGS-006 — local WP-005 profile/opening-hours APIs, current tenant/RBAC/session fencing, timezone/booking concurrency guard, shared reminder timing and durable revisioned reconciliation (ADR033); actual delivery and appointment lifecycle integration remain pending.

- [x] FB-STAFF-005 — local Team APIs, scoped permission/reset/deactivation, Doctor login binding and durable UID identity recovery (ADR032); catalog/Doctor resource controllers and cloud acceptance pending.

- [x] FB-COMMERCIAL-004 — local plans/subscriptions, tenancy selection, shared effective entitlement policy, gated aggregate seat limits and bounded downgrade reconciliation (ADR031); full staff/domain integration and cloud acceptance pending.

- [x] FB-PLATFORM-003 — local Firebase clinic provisioning/list/status, owner invitation resend/email correction, durable leased onboarding and scoped audits (ADR030); cloud acceptance remains pending.

- [x] FB-FOUNDATION-001 — additive Functions app, configuration/rules/emulators,
      shared RBAC evaluator, identity/access foundation, health routes and verification.
- [x] FB-CONCURRENCY-001 — conditional commit protocol, expanded 28-case emulator
      proof including all three previously failing concurrency scenarios.

- [x] S00-LOCAL — source/model/route/dependency audit, runtime Swagger snapshot,
      disposable PostgreSQL/Redis legacy verification and cost/capability research.
- [x] S01-LOCAL-SPIKE — additive emulator package and static Hosting experiment,
      with explicit failures and no production integration. This is not G1 acceptance.

- [x] WP-DELETION: scoped reversible deletion and restore, Platform Owner current-password permanent deletion, related-record blockers, preserved audit/shared identity, database race protection and responsive MUI controls.

- [x] UI-FIELD-08: audit shared inputs/selects and composite field borders;
      preserve keyboard/error focus, verify all module viewports and fix checkout
      line endings behind local formatting failures. Publish review PR #29.
- [x] UI-TYPE-07: refine all shared headers and font hierarchy, enlarge small
      labels, preserve clinic/account actions and verify responsive layout.
- [x] UI-NAV-06: align the sidebar toggle with branding and tighten navigation
      spacing, with a browser regression for alignment and non-overlap.
- [x] UI-NAV-05: icon-only navigation resize toggle and verified unused Admin
      component cleanup.

- [x] UI-CARDS-04: separate clinic setup sections, preserve expanded-email form
      spacing and verify adjacent Settings/Platform layouts.

- [x] UI-BUTTON-03: static shared button affordances survive missing generated
      styles; stronger medical background and rendered workflow verification.

- [x] UI-DRAWER-02: collapsible desktop navigation, expandable detail/create
      drawers, shared local light background and responsive/browser verification.

- [x] UI-MUI-01: app-wide MUI presentation, shared token/layer ownership,
      image-first responsive corrections and four-browser critical acceptance.

- [x] UI-CORRECTIONS-2026-10-09: mobile fields, drawer clipping, focus outlines,
      Inbox message/composer layout and keyboard accessibility; specialization
      popup keyboard regression tests and rendered review.
- [x] UI-G0-01 local baseline audit: exact main SHA, ancestry, 48 surfaces,
      CSS ownership and synthetic review evidence; external release evidence open.
- [x] UI-G1-01/02 local foundation: semantic palette, 15 contrast/alias checks,
      ownership guard, existing accessible primitives and compatibility aliases.
- [x] UI-G2-01 local presentation: shell/Auth/Dashboard typography and surfaces,
      staff attention first, keyboard focus and existing authorized navigation.
- [x] UI-G3-01 local presentation: two-row appointments toolbar through 1600px,
      readable queue/booking labels and all boundary/landscape action checks.
- [x] UI-G4-01/02 local presentation: Inbox/Patients metadata, semantic live status,
      dynamic drawer height and mobile form text; existing interactions preserved.
- [x] UI-G5-01 local presentation: Doctor/Services text and focus; existing
      schedule, fee, eligibility and Doctor identity behavior preserved.
- [x] UI-G6-01/02/03 local presentation: Settings/Meta/Platform metadata,
      neutral Portal surfaces, consistent mobile fields and existing privacy guards.

- [x] UI visual-affordance/layout audit — shared action variants, aligned and
      responsive toolbars, dashboard spacing, date-field breathing room,
      explicit patient/service row actions, clear static status presentation,
      Inbox filter/action hierarchy, Settings controls, and patient portal
      cancellation hierarchy with regression coverage.

- [x] Permission audit: feature dependency contract/API validation, reviewed plan
      version repair, restricted secondary reads, read-only action gating, and
      server-side schedule-field permission enforcement with regression tests.

- [x] UI-REDESIGN-P00 — source-pinned visible-surface/action inventory,
      security and regression risk register, guarded local synthetic fixture,
      and indexed desktop/phone before screenshots for every top-level module
- [x] UI-REDESIGN-P01 — real Playwright Chromium execution, deterministic
      auth/clinic/role fixtures, critical navigation and recovery journeys,
      phone overflow checks, axe baseline, screenshots, traces, and CI artifacts
- [x] UI-REDESIGN-P02 — semantic design tokens and type scale, shared page
      header/button/field/status/state/tab primitives, modal and keyboard tests,
      contrast corrections, and desktop/phone isolated preview evidence
- [x] UI-REDESIGN-P03 — permission-derived desktop navigation, tablet rail,
      phone four-plus-More navigation, clinic/platform context top bar,
      authorized deep links, coherent Back/Forward, and dirty-history guards
- [x] UI-REDESIGN-P04 — shared accessible booking/detail/reschedule modals,
      keyboard patient combobox, guided five-step booking, mode-correct
      fixed-time and token-queue review, inline patient creation, dirty-close
      protection, and conflict/slow/empty/phone regression coverage
- [x] UI-REDESIGN-P05 — extracted day/week/upcoming workbench, preserved
      date/filter/query behavior, centralized fixed-time/token detail actions,
      finalized-state copy, accessible More/action dialogs, and desktop/phone
      state evidence
- [x] UI-REDESIGN-P06 — paired message-history `(createdAt, id)` cursor,
      partial-cursor rejection, unique client prepend, and real PostgreSQL
      equal-timestamp boundary coverage
- [x] UI-REDESIGN-P07 — responsive Inbox list/thread workflow, operational
      state hierarchy, assignment/handoff/reply/template controls, dynamic
      viewport phone composer, history scrolling and reconnect behavior
- [x] UI-REDESIGN-P08 — responsive multi-session queue, current/waiting token
      hierarchy, empty state, expected-current concurrency contract, and
      non-destructive stale-action refresh
- [x] UI-REDESIGN-P09 — debounced patient search, semantic desktop table,
      purpose-built phone cards, accessible add/detail drawers, minimum-data
      creation, and authorized Inbox cross-link
- [x] UI-REDESIGN-P10 — responsive Doctor directory, five explicit accessible
      detail tabs, working-hours/break/date-exception separation, accessible
      dirty close, and role-scoped phone/tablet My Work presentation
- [x] UI-REDESIGN-P11 — responsive searchable Services directory, precise
      fee/duration/readiness patterns, labelled row actions, accessible
      Details/Doctors tabs, guarded saves and read-only eligibility boundaries
- [x] UI-REDESIGN-P12 — responsive permission-filtered Settings workspace,
      independent partial-failure states, clinic/hour/booking validation,
      truthful WhatsApp readiness, sensitive confirmations and team safeguards
- [x] UI-REDESIGN-P13 — separate responsive Platform Owner workspace,
      searchable clinic master/detail, accessible lifecycle confirmation,
      reviewed plan entitlements and guarded subscription/payment management
- [x] UI-REDESIGN-P14 — mobile-first patient portal, masked appointment status,
      prominent token state, stale-refresh recovery and unchanged link,
      verification, CSRF, prepare/commit and conflict boundaries

- [x] AUDIT-2026-09-23 — explicit restricted/legacy entitlement cohorts and
      authoritative subscription date/status evaluation
- [x] AUDIT-2026-09-23 — plan-aware Admin navigation, Doctor/Settings nesting,
      context recovery, and structured denial messages
- [x] AUDIT-2026-09-23 — immutable assigned plan definitions with explicit
      version-and-reassign workflow
- [x] AUDIT-2026-09-23 — inbound/outbound/reminder worker enforcement and
      downgrade reconciliation with documented patient-safety exceptions
- [x] AUDIT-2026-09-23 — clinic-idempotent offline payments and cursor-paginated
      clinic billing history

- [x] UI-01 & UI-10 — modal surface accessibility, ARIA labels, semantic roles, Esc dismissal, focus traps, and optional property compliance
- [x] UI-02 — semantic patient table structure, accessible keyboard row actions, and elimination of non-semantic table CSS overrides
- [x] UI-03 — universal WCAG-compliant `:focus-visible` indicators across light and dark themes
- [x] UI-04 — form field error associations via `aria-invalid` and `aria-describedby` across patient and doctor drawers
- [x] UI-05 — Indian localization default (`en-IN`), 12-hour AM/PM times with timezone abbreviations, Indian rupee currency formatting, and standard date formatting
- [x] UI-07 — workspace bundle code splitting via `next/dynamic` lazy loading with accessible loading skeletons
- [x] UI-08 & UI-09 — 44x44px minimum touch targets on coarse pointer devices and horizontal navigation scroll mask affordance
- [x] UI-11 — accessible `ConfirmDialog` replacing browser native `window.confirm()` in doctor management workflows
- [x] UI-12 — URL view parameter synchronization with browser history navigation (`pushState`/`popstate`)
- [x] Platform Owner Plans & Billing Overhaul — slide-over modal drawers, feature capability categorization with group toggles, isolated offline payment recording, restored platform owner navigation and permissions, and context preservation
- [x] Admin shell hook-order repair — authentication refresh can transition
      from loading to ready without conditionally adding the browser-history effect
- [x] Windows application-control compatibility — Argon2id password hashing uses
      a portable WebAssembly implementation with unchanged cost parameters and
      standard PHC hash compatibility instead of an unsigned native addon
- [x] Local optional-secret compatibility — a blank
      `WHATSAPP_INTERACTION_SIGNING_SECRET` now correctly falls back to the
      configured 32-byte `TOKEN_ENCRYPTION_KEY`
- [x] SAAS-001 — additive identity, DOCTOR role, tenant-bound permission/linking, plan, subscription, and offline-payment persistence foundation with migration and isolation coverage
- [x] SAAS-002 — identifier-based login, verified Clinic Owner activation, generic resend, production mail adapter, Admin activation UI, migration, and lifecycle coverage
- [x] SAAS-003 — generic Clinic Owner password recovery, hashed single-use reset links, atomic session revocation, tenant audit, mail delivery, and Admin reset UI
- [x] SAAS-004 — Owner-managed staff temporary-password reset, all-session revocation, forced first-login password change, tenant isolation, audit, and Admin UI
- [x] SAAS-005 — atomic tenant-safe User-to-Doctor linking, server-derived Doctor context, own-scope APIs and workspace, immutable linked Doctor role, and isolation coverage
- [x] SAAS-006 — centralized clinic permission engine, explicit membership overrides, backend enforcement, and legacy Manager-equivalent migration behavior
- [x] SAAS-007 — centralized plan-feature entitlement engine with plan-over-permission precedence and safe legacy-clinic compatibility
- [x] SAAS-008 — subscription lifecycle and immutable offline-payment persistence with tenant/platform audit coverage
- [x] SAAS-009 — effective Doctor and Receptionist capacity enforcement, overrides, reactivation checks, and downgrade-safe data preservation
- [x] SAAS-010 — Platform plan management UI for create, edit, archive, pricing, limits, features, and unsaved-change protection
- [x] SAAS-011 — Platform clinic billing UI for subscriptions, overrides, usage, immutable offline payments, and payment history
- [x] SAAS-012 — Platform-Owner clinic suspension/inactivation/reactivation, transactional audit, unchanged billing and operational data, backend access enforcement, Admin lifecycle controls, and API/UI regression coverage
- [x] SAAS-013 — final clinic-staff permission acceptance and five-area Doctor workspace with transactionally enforced own-queue scope and own-availability editing
- [x] WP-PT-001 — tenant-bound portal, queue, challenge, intent, and idempotency persistence plus strict contracts and migration coverage
- [x] WP-PT-002 — reusable transactional appointment creation/rescheduling with rollback and concurrency coverage
- [x] WP-PT-003 — derived queue sessions, hidden-capacity allocation, monotonic tokens, queue actions, tenancy, and two-instance concurrency coverage
- [x] WP-PT-004 — safe doctor booking-mode changes and authenticated staff token-queue APIs
- [x] WP-PT-005 — hash-only rotatable portal grants, hardened sessions, privacy projection, expiry, revocation, and logout
- [x] WP-PT-006 — patient portal fragment exchange, fixed-time/token presentation, polling, directions/contact, and privacy-safe states
- [x] WP-PT-007 — WhatsApp OTP step-up, rate/attempt limits, Origin/CSRF enforcement, one-use intents, and idempotent commits
- [x] WP-PT-008 — atomic patient cancellation and fixed-time/token-queue rescheduling with reminder and grant reconciliation
- [x] WP-PT-009 — transactional confirmation outbox, encrypted portal-link delivery, recovery, failure visibility, and secure resend rotation
- [x] WP-PT-010 — deterministic token-mode WhatsApp booking, session revalidation, linked confirmation, and My Appointment link rotation
- [x] WP-PT-011 — doctor mode controls, reception booking, live queue operations, token-aware details, and confirmation readiness
- [x] WP-PT-012 — session-anchored reminders/expiry and public queue-session/token presentation without exposing hidden capacity timestamps
- [x] Issue 6: persistent load-test listener, settled request batches, bounded requests, worker-before-fixture shutdown, guarded tenant cleanup, and isolated configurable Redis host; repeated Linux load verification
- [x] Issues 6–8 overall local gate: 251 unit tests, 163 integration tests, six API E2E and 78 admin view checks, builds, dependency audit, image builds/readiness and fresh/legacy migration verification
- [x] P0-001 through P0-009: effective readiness, available dates, all patient-list pagination, effective terms, reschedule recovery, locked self-service boundary, webhook ordering/status suppression, and shared DoctorService mutation locking
- [x] P1-001 through P1-010: service-first price/duration normalization, canonical specialization catalog, clinic-hours inheritance, simplified Doctor setup/advanced overrides, canonical Service-to-Doctors editing, shared list builder, and configured-versus-fully-booked messaging
- [x] P1-011 through P1-020: production request timeout, bounded safe Meta retry, role-aware typed configuration, compose contracts, central BullMQ connection settings, CI image/migration/readiness gates, and repository deployment verification scripts
- [x] P2-001 through P2-003: unsaved Doctor-change guards, server-authoritative readiness badges, and case-insensitive per-clinic Service-name uniqueness with a pre-migration duplicate guard
- [x] Maintenance: bounded service-catalog scans, service-filtered Doctor policy reads, grouped Appointment availability reads, early-stop date discovery, bounded Appointment/timings pages, shared pagination/clipping, and current documentation
- [x] Existing WP-001 through WP-027 deterministic V1 behavior remains covered, including tenant isolation, RBAC, appointment concurrency, reminders, provider adapters, webhook idempotency, human takeover, audit trails, and secret redaction
- [x] Inbox workspace refresh — preserves the active conversation across list/filter refreshes, isolates approved-template failures from thread readability, resets all client Inbox state on clinic changes, rejects stale pagination results, and simplifies the responsive receptionist UI without changing conversation RBAC, human-takeover, assignment, manual-message, live-event, or WhatsApp compliance contracts
- [x] Unified Appointments workspace — removes the doctor-count-based split UI, keeps one day/week/upcoming workspace for TIME_SLOT and TOKEN_QUEUE doctors, auto-focuses a sole active doctor without hiding historical inactive doctors, exposes explicit doctor work-area switching for multi-doctor clinics, routes live token completion/no-show work through queue controls, keeps safe cancellation semantics, clarifies booking mode during receptionist booking, resets clinic-scoped client state, and rejects stale pagination responses
- [x] Customer product flow — `CUSTOMER_PRODUCT_FLOW.md` documents only implemented roles, modules, doctor-mode combinations, WhatsApp and portal journeys, staff operations, reliability behavior, privacy boundaries, limitations, and production acceptance requirements; legacy outbound queue-failure wording was synchronized with automatic recovery behavior
- [x] Appointment confirmation reliability implementation — durable configuration blockers, shared template readiness/selection, redacted reconciler logging, deferred link rotation, delivery-state projection, and appointment-detail polling
- [x] Platform Owner pending-invitation recovery — inline email correction, Platform-Owner-only validated update, prior-link invalidation, immediate resend, audit trail, and fail-fast blank mail configuration

## In progress

- [ ] FB-WHATSAPP-011H — centralized outbound messaging policy and durable send
      engine, SYSTEM/workflow sends and provider uncertainty recovery are locally
      verified, including read acknowledgements, retained test-send and completed
      template setup/refresh contracts. Real provider/browser/cloud acceptance remains.

- [ ] FB-AUTH-002 — auth/account and password-confirmed operational APIs are locally
      verified; full browser/cloud acceptance remains.
- [ ] FB-DATA-003 — retained API code is implemented; remaining converter/data
      migration and frontend/cloud acceptance are separate from route coverage.

- [ ] S01-G1 — local conditional-commit contention checks pass 28/28;
      obtain real-cloud isolation, IAM and full identity/portal parity evidence.

- [ ] UI-G0-02: stakeholder review of the 1440/768/390px candidate screenshots.
- [ ] UI-G7-01: exact-head hosted CI, independent accessibility/device acceptance,
      synthetic staging review, clinic pilot and documented staging rollback.

- [ ] Deep permission/plan audit remediation — all 16 code fixes and focused
      tests are implemented; rerun the disposable PostgreSQL permission suite
      and browser E2E before release acceptance.

- [ ] Live S4 rollout: deploy changes, explicitly assign the reviewed replacement
      plan, and verify clinic doctor profiles and staff logins against live data.

- [ ] UI-REDESIGN-P15 — local CSS consolidation, all four configured browser
      engines, full regression, migration and persistence gates pass; hosted
      exact-head CI, physical Android/iPhone, staging product sign-off and the
      staged rollback exercise remain

- [ ] Platform Owner mail/onboarding reliability — persisted invitation state
      plus protected retry/email correction are implemented; provider
      diagnostic test and real staging delivery/link acceptance remain
- [ ] 2026-09-12 reliability hardening — complete repository protection and live deployment acceptance
- [ ] WP-PT-013 — hosted exact-head CI plus live physical-device and one-doctor clinic acceptance; use the runbook and dated evidence record under `docs/pilot/`

## Blocked

- Firebase production acceptance: local contention failures were resolved by
  ADR026; production transaction/runtime behavior remains unverified.
  Real staging requires an explicitly
  approved project/billing/IAM/domain; no cloud resources were provisioned.

- UI-MUI-01: none; older release/domain blockers below are separate work.

- Development dependency audit: braces has one high-severity advisory without a
  published patch. Production dependencies are clean. The audit warning is
  retained rather than suppressed; see the current local verification report.

The earlier Premium/API fixture and local Docker verification blockers are
resolved locally: all 239 API integration and 6 API E2E cases pass against fresh
disposable PostgreSQL/Redis. The existing clinic database remains untouched.

- GitHub rejected `main` branch protection with HTTP 403 because this private repository's current plan does not include branch protection. The authenticated API confirmed the required CI check name is `validate`; upgrade the repository plan (or move to an eligible organization plan) before retrying the documented protection settings. Making the repository public was not attempted.
- WP-PT-013 live acceptance requires the clinic's real Meta WABA/phone, business verification and permissions, billing/templates where applicable, production domains, an external WhatsApp sender, and physical Android/iPhone devices.
- The repository is private and hosted Actions status was unavailable to the unauthenticated verification client; record the exact-head result in the dated pilot evidence after an authorized repository user confirms it.

## Verification

### FB-TEST-022A local audit and repairs — 2026-10-23

- unit: pass, complete 598-case workspace run and final affected 89 native + 4 POC
- lint/typecheck/build: pass, all workspace tasks plus final affected checks
- integration: full native audit 842/843 before repair; fresh affected 115/115
  after ADR084, including the repaired original case and seven new tests; original
  POC 28/28, SQL database 13/13 and SQL API 239/239 pass
- e2e: pass, SQL API 6/6, browser 119 cases across four engines, Hosting 24/24;
  one optional baseline-capture test is skipped; exported Node24 HTTP/triggers pass
- contracts: six parity guards pass, 153 retained routes match, 167 unique
  operation IDs and all 241 local references resolve
- formatting and frozen offline dependency installation: pass
- production audit: clean; development audit retains one upstream braces warning
- limits: no second complete native-suite rerun after the focused repair; other
  modules retain their full-audit results; cloud/live commissioning remains
  separate

### Retained API implementation completion — 2026-10-23

- unit: pass, workspace 17/17 tasks, native 89/89
- lint: pass, workspace 20/20 plus final affected native checks
- typecheck: pass, workspace 24/24 plus final affected native check
- build: pass, workspace 12/12 plus final affected Functions bundle
- integration: final removal/billing 25/25 (91.87s), including permanent removal
  15/15 and unrelated-clinic subscription visibility/assignment safety; prior
  removal/webhook/metrics 36/36 (139.61s), metrics 4/4; final template
  setup/outbound suites 73 cases pass;
  earlier setup/catalogue 62 and current archive/restore 20 cases pass
- PostgreSQL reference: removal/templates 29/29 (60.56s including import/setup),
  all 32 fresh disposable migrations; health/metrics E2E 6/6 (5.47s) with isolated
  Redis; temporary projects removed and existing database untouched
- contracts: six parity guards pass, 153 retained/shared operations, 167 native,
  no missing/status gap or stale acknowledgement; 162 previous operations retained,
  unique operation IDs and 241 resolved OpenAPI references
- e2e: exported Functions runtime passes private metrics bearer checks, actual
  password-confirmed patient purge/absence and purge trigger, plus prior critical
  journeys; live providers disabled
- remaining acceptance: approved cloud indexes/IAM/secrets/schedulers, Node24,
  frontend/browser and real Meta provider testing; no deployment in this checkpoint

### Record removal inventory, preview, archive and restore — 2026-10-22

- lint: pass, workspace 20/20 tasks
- typecheck: pass, workspace 24/24 tasks
- unit: pass, workspace 17/17 tasks, native 89/89
- build: pass, workspace 12/12 tasks
- integration: native removal 20/20 (38.34s); catalog/team/billing regression 36
  cases pass, including unchanged tenant mutation behavior
- PostgreSQL reference: removal 17/17 (8.12s), all 32 fresh disposable migrations,
  containers removed, existing database untouched
- contracts: six parity guard cases pass; 154 prior native operations preserved,
  no dangling references; 162 operations, two missing retained routes and two
  asynchronous template-processing contracts remain
- e2e: exported Functions patient preview/archive/restore passes before the same
  patient completes subsequent booking/portal journeys; live providers disabled
- production/cloud/Node24/browser/provider acceptance: separate pending gates

### Reminder replay and provider payload retention — 2026-10-22

- lint: pass, workspace 20/20 tasks
- typecheck: pass, workspace 24/24 tasks
- unit: pass, workspace 17/17 tasks, native 89/89 cases
- build: pass, workspace 12/12 tasks
- integration: reminder/retention/outbound 71/71 (240.38s); final malformed reminder
  guard 1/1 (8.93s), covering all 22 reminder and 14 retention cases; prior
  confirmation/ordinary-message suites pass 66 cases
- PostgreSQL reference: operations 5/5 (6.36s), all 32 migrations applied to fresh
  disposable persistence, temporary project removed, existing database untouched
- contracts: six parity guard cases pass; 154 native operations, 143 retained
  matches, 10 missing retained routes and two async contracts remain
- e2e: exported Functions HTTP/trigger regression passes with live providers
  disabled, including reminder route registration/authentication and empty-clinic
  retention counts; positive retry/redaction uses direct persistence/worker tests
- real browser/cloud/Node24/provider acceptance: pending separate commissioning

### Retained ordinary-message replay — 2026-10-22

- lint: pass, workspace 20/20 tasks
- typecheck: pass, workspace 24/24 tasks
- unit: pass, workspace 17/17 tasks, native 82/82 cases
- build: pass, workspace 12/12 tasks
- integration: affected native 129/129 (490.19s); final accepted recovery,
  templates and directory 59/59 (165.98s), including 14 accepted-recovery cases
- PostgreSQL reference: operations 5/5 (20.74s), 32 fresh migrations, disposable
  containers removed, existing database untouched
- contracts: six parity guard cases pass; all 151 earlier native operations remain
  and no OpenAPI reference is dangling; 152 operations, 12 missing retained routes
  and two async contracts remain
- e2e: exported Functions HTTP/trigger regression passes with providers disabled;
  replay authentication/missing-resource responses pass; positive retries are
  verified through direct persistence/worker integration, not a live provider
- browser/cloud/Node24/real provider: separate pending acceptance

### Internal patient appointment conversation — 2026-10-21

- build: workspace 12/12 pass
- lint: workspace 20/20 pass
- typecheck: strict workspace 24/24 pass
- unit: native 53/53, including selected appointment snapshot binding; retained
  API 155/155 pass
- initial appointment integration: 15/15 pass (146.03s)
- expanded appointment + retained booking workflow integration: 35/35 pass
  (250.17s), including all 17 appointment cases, a staff move racing cancellation
  commit, queue entitlement removal, and all 18 booking workflow cases
- API contracts: no changed/added HTTP operation; private workflow state gains a
  defaulted snapshot fingerprint, and appointment cursor indexes are added
- existing exported HTTP/Firestore handlers are unchanged; no new trigger runtime
  or browser E2E claim for this internal coordinator. Full public-flow acceptance
  follows complete consumer registration.
- cloud index/IAM/cost, information/handoff, real portal link/SYSTEM notifications,
  consumer registration/retry/recovery and full Firebase acceptance: pending

### Internal ordered Firebase booking workflow — 2026-10-20/21

- build: workspace 12/12 pass
- lint: workspace 20/20 pass
- typecheck: strict workspace 24/24 pass
- unit: native 52/52, including 8 current-grant cases; retained API 155/155 pass
- first focused integration: 3/11; tests looked up a 25-character service name
  against its provider-limited 24-character title. Corrected test lookup and
  included a name description; repeat 11/11 pass (64.02s).
- expanded workflow/BOT/webhook/patient/queue integration: 89/89 pass (243.56s),
  including 14 workflow cases
- final affected integration after source-epoch, back/mode-change and Unicode
  additions: 93/93 pass (254.98s), including all 18 workflow cases
- actual exported Functions HTTP/Firestore runtime regression: pass with live
  provider disabled. No new workflow trigger is registered or claimed as tested.
- browser E2E: not applicable to an internal executor with no enabled public flow
- API contracts: no changed/added HTTP operation; private input metadata and
  composite indexes added; legacy pending input normalization is bounded
- deployed Node 24/cloud/IAM/cost, complete conversation/portal flows, consumer
  registration/recovery and full Firebase acceptance: pending

### Firebase patient queue-session moves — 2026-10-20

- build: workspace 12/12 pass
- lint: workspace 20/20 pass
- typecheck: strict workspace 24/24 pass
- unit: native 44/44 and retained API 155/155 pass
- first focused integration: 26/27; corrected a test assertion from `dueAt` to
  the stored reminder `scheduledFor` field
- expanded integration: 94/95 (315.77s); all 79 existing patient/staff/Doctor/
  queue/BOT regressions pass, including the 100-request stress cases. The sole
  new-case failure expected feature denial for an unassigned plan instead of the
  established `CLINIC_SUBSCRIPTION_INACTIVE` code. Corrected only that assertion.
- final queue-move integration: 16/16 pass (48.09s). No production rule, count,
  timeout or concurrency assertion was weakened. This is not a new full-suite run.
- actual Functions runtime: affected staff/Doctor appointment/queue HTTP journeys
  and prior webhook/template/outbound triggers pass with live provider disabled
- API contracts: no added/changed public operation; browser E2E not applicable to
  internal plans with no enabled public patient flow
- local runtime uses host Node 26; deployed Node 24/cloud acceptance remains pending
- ordered patient workflow, portal grants/status, SYSTEM delivery and full backend:
  pending

### Firebase patient appointment plans — 2026-10-20

- build: workspace 12/12 pass
- lint: workspace 20/20 pass after correcting new actor/test typing style
- typecheck: strict workspace 24/24 pass
- unit: native 44/44 and retained API 155/155 pass
- integration: affected patient/appointment/Doctor/queue/BOT regression 79/79
  pass (244.11s), including 15 patient cases and existing 100-request booking/queue
  stress tests; no concurrency count, timeout or production rule was weakened
- actual Functions runtime: pass; affected staff/Doctor appointment and queue HTTP
  journeys plus previous webhook/template/outbound triggers pass with live provider
  disabled. The local host uses Node 26; deployed Node 24 acceptance remains pending.
- browser E2E: not applicable to these internal backend plans; the full patient
  workflow remains unimplemented and its acceptance cannot yet be claimed
- API contracts: existing public routes/responses unchanged; no new HTTP operation
- ordered workflow, signed confirmation state, patient queue moves, SYSTEM delivery
  and full Firebase/cloud acceptance remain pending

### Firebase bot reply delivery — 2026-10-20

- build: workspace 12/12 pass; final affected native build pass
- lint: workspace 20/20 and final test/runtime-script lint pass
- typecheck: strict workspace 24/24 pass after sharing provider action normalization
- unit: retained API 155/155 and native 44/44 pass
- initial bot integration: 25/26; the retry test's global sweep also dispatched an
  accepted reply left pending by an earlier test. That test now settles its own
  accepted reply before recovery sweeps; no production retry rule/assertion changed.
- expanded BOT/outbound/staff-template/webhook/billing emulator regression:
  122/122 pass (246.82s), including all 26 BOT cases
- actual Functions BOT-origin/null staff actor and disabled-interactive trigger:
  pass, along with previous runtime journeys
- final native units: 44/44 pass
- deterministic workflow consumption, SYSTEM intents and full Firebase acceptance:
  pending; no full-suite completion claim for these newer changes

### Firebase approved staff template sends — 2026-10-20

- build, lint and strict typecheck: affected native package pass
- focused integration: 93/93 pass (216.11s), including 31 new template-send cases,
  existing outbound ownership/recovery and catalogue regression
- initial integration: 84/93, with dispatch rejected by `QUERY_GATE_NOT_WRITTEN`;
  template dispatch now writes the shared clinic catalogue fence with its lease.
  The repeat above passes without weakening the consistency check or assertions.
- final expanded template coverage: 32/32 pass (72.16s), including signed delivery
  after connection replacement, duplicate READ and delayed SENT without resending
- unit: native 44/44 pass
- actual Functions: template list/send authentication, strict input, disabled
  provider response/status and real template outbound Firestore trigger pass;
  previous runtime journeys also pass
- browser E2E: not applicable to this backend-only package; native Inbox UI and
  real Meta/Node24 cloud/Scheduler/IAM acceptance remain pending
- prior full native checkpoint: 360/360 at `b39f7c9` before template dispatch;
  this is not a full-suite claim for the newer sending changes

### Firebase template setup — 2026-10-20

- build: workspace 12/12 pass
- lint: workspace 20/20 pass
- typecheck: strict workspace 24/24 pass
- unit: native 44/44, shared contracts 104/104 and retained API 155/155 pass
- focused setup integration: 30/30 pass (69.98s), as recorded above
- full native repeat: 360/360 pass (746.20s), including all 30 setup cases, with
  fresh isolated Auth/Firestore emulators and scoped test sleep prevention
- initial direct invocation: failed before test collection with
  `ISOLATED_EMULATORS_REQUIRED`; rerun through `emulators:exec`
- earlier full run: 356/357 (1199.22s), with the unchanged 100-event webhook case
  exceeding its 120s budget during a host idle-sleep delay. Focused webhook/setup
  repeat passes 47/47 (134.17s); the clean full repeat above also passes. No
  concurrency assertion or test timeout was relaxed.
- route surface: 117 native operations, 107 matching the original 153, 10 added;
  no overall feature-completion percentage is claimed
- actual Functions: exported setup/review routes and disabled-provider
  setup/catalogue triggers pass along with the prior runtime journeys
- Node24 cloud, Scheduler/IAM/index deployment and live Meta: pending; local
  Functions uses installed Node26 and integration uses captured transports

### Firebase template catalogue — 2026-10-20

- build: workspace 12/12 pass
- lint: workspace 20/20 pass
- typecheck: strict workspace 24/24 pass
- unit: native 40/40, shared contracts 104/104 and retained API 155/155 pass
- full native integration: 330/330 pass (679.39s), including all 26 catalogue cases
- focused catalogue/connection integration: initial 44/44 pass (68.45s)
- actual Functions: exported HTTP routes, scoped/redacted progress and actual
  template sync trigger pass with live Meta transport disabled; prior journeys pass
- operator tooling: local directory `--check` passes; audited import function is
  exercised with actual demo Firestore; no cloud apply or production seed
- OpenAPI: 114 unique implemented operations
- initial full run: 328/329, with the unchanged 100-token booking race exceeding
  180s while local builds/checks overlapped. Corrected isolated race passes in
  135.14s; the clean full repeat passes without overlap. A first filter command
  skipped all tests and is not passing evidence. No assertion/timeout was weakened.
- Node24 cloud runtime, actual Scheduler/IAM/index deployment and live Meta:
  pending; local Functions uses Node26 and manual integration recovery drains

### Firebase historical outbound ownership — 2026-10-19

- build: workspace 12/12 pass
- lint: workspace 20/20 and final affected native lint pass
- typecheck: strict workspace 24/24 and final affected native check pass
- unit: native 29/29, contracts 104/104 and retained API 155/155 pass
- focused integration: intake/processor/outbound 64/64 pass (191.24s)
- actual Functions runtime: signed late READ by owned correlation after HTTP
  number replacement, provider-only delayed SENT, duplicate receipt, original
  job/message settlement and replacement-health metadata isolation pass, along
  with all prior journeys; no live transport or Meta sends
- final full native regression: 304/304 pass (663.19s)
- expanded focused integration: 78/78 pass (202.50s), including provisional
  ownership recovery, exhausted retry recovery, live/expired leases and fixture
  cleanup followed by platform-clinic regression
- maximum batch: 100 correlated events across 25 clinics pass (20.24s)
- earlier full run: all 30 outbound tests passed, but their expanded fixture
  cleanup exceeded its old 10s hook limit, leaving incomplete synthetic clinics
  that caused four platform-list failures. Cleanup is now batched with bounded
  concurrency, verified before returning and given a 60s hook budget. The focused
  four-file regression and the clean full 304-case rerun pass.
- final actual Functions runtime: provisional callback initially routed under a
  newly assigned phone's clinic, later confirmed ownership, exported recovery
  trigger, original-clinic READ, preserved payload hash/attempts, one SYSTEM audit
  and no message in the temporary clinic all pass, along with prior journeys
- Node24/cloud/IAM/Scheduler and complete browser/live Meta acceptance: pending

### Firebase manual outbound and conversation controls — 2026-10-19

- first focused integration: outbound + webhook processing 32/32 pass (105.61s)
- unit: native 29/29, contracts 104/104 and retained API 155/155 pass
- build: workspace 12/12 pass; strict workspace typecheck 24/24 pass
- lint: initial new test typing issues corrected; workspace 20/20 pass
- final affected integration: outbound + webhook processing 37/37 pass (139.85s)
- initial full native: 286/287 pass (593.85s); one assertion incorrectly counted
  sends for other clinic fixtures during the global recovery sweep. Scope it to
  the uncertain message's correlation ID, preserving the no-repeat assertion.
  The final affected suite passes; the clean full rerun passes 287/287 in 607.24s.
- actual Functions runtime: takeover/resumption, provider-disabled queue rejection,
  exported outbound trigger/terminal status and all prior journeys pass. No live
  provider sends; Node26 emulator warns against the configured cloud Node24.
  Pub/Sub timer execution is not covered by that runtime lane.
- live Meta, cloud timers/IAM and full Inbox/browser acceptance: pending

### Firebase leased message and delivery projection — 2026-10-18

- lint: workspace 20/20 tasks and final affected native lint pass
- typecheck: strict workspace 24/24 tasks and final affected native typecheck pass
- build: workspace 12/12 tasks and final native bundle pass
- unit: native 29/29, contracts 104/104 and retained API 155/155 pass
- integration: full native 268/268 pass (609.57s), focused regression 49/49 pass
  (141.72s) and final processor 18/18 pass (66.52s) after final scoped-query/RBAC checks
- contention: the initial distinct-message test timed out at 120s; production
  per-conversation lane leases and release-driven dispatch resolve it without
  reducing the 100-event target or using a process-local mutex
- concurrency/recovery: two clients process 100 duplicates once and 100 distinct
  receipts into one patient/conversation with exactly 100 unread messages; expired
  receipt/lane leases recover; repeated crashes exhaust; audited retry preserves
  lifetime attempts; metadata and business projection commit atomically
- security/lifecycle: current clinic/connection/app/HUMAN/plan reads are fenced;
  staff-created/deleted patients, late/future timestamps, malformed/identity-mismatched
  records, foreign correlations, wrong peer and provider-ID rebinding verified
- delivery: monotonic shared status precedence, failure-code preservation,
  bounded unmatched-message retries, purged references and historical fact
  reconciliation after clinic/connection revocation verified; no new bot work from status
- contracts: 105 unique OpenAPI operations, redacted processing status and strict
  empty-body retry; current tenant, Doctor denial, plan and session revocation checked
- sharing: extracted conversation context matches the original implementation;
  SQL wrappers delegate unchanged context/display/status logic to shared packages
- runtime/e2e: actual Functions signed parallel receipts become two messages in
  one conversation with unread count two; duplicate/forgery, pending-work guards,
  processing GET/retry conflict, foreign-clinic denial and release trigger pass;
  all prior signup/connection/queue/appointment/scheduling journeys pass
- limitations: workflow and delivery follow-up intents remain pending; no bot send,
  read acknowledgement, inbox live stream or reminder/portal effect is claimed;
  actual Meta/cloud/browser, Node24, deployed indexes/IAM/costs and Scheduler remain
  unverified; local runtime uses Node26 without Pub/Sub timer emulation
- production: PostgreSQL schema/data and routing retained; no live provider call,
  real recipient, deployment or production data change

### Firebase signed webhook receipt and callback verification — 2026-10-18

- lint: workspace 20/20 tasks and final affected native lint pass
- typecheck: strict workspace 24/24 tasks and final affected native typecheck pass
- build: workspace 12/12 tasks and final native bundle pass
- unit: native 26/26, contracts 104/104 and retained API 155/155 pass
- integration: full native 250/250 pass (542.92s); focused webhook 17/17 passes
  after fixing the callback projection's missing registry-gate write
- concurrency: 100 signed duplicate deliveries across two independent clients
  create one receipt; callback pages fence a concurrent registry writer and resume
  after 50 rows; new connections inherit the verified app fact behind the cursor
- security: exact bytes, malformed/forged requests, bounded payload/batch, strict
  scalar challenge, encrypted token equality, platform-token precedence, stored
  phone-claim routing, event identity conflicts, immutable retries and suppression
  after clinic/connection reactivation verified
- app/recovery: cross-app readiness and approved-operation dispatch fail closed;
  validation resets another app's approvals; callback metadata preserves config
  revision and cannot clear workflow/review locks; secret-free SYSTEM audit verified
- contracts: 103 unique OpenAPI operations; raw signature header, challenge text,
  bounded intake and durable receipt documented
- runtime/e2e: actual Functions whitespace-preserving raw-body signature, first
  receipt, duplicate replay, forged-signature rejection, pending normalized storage,
  platform verification/audit and Firestore callback trigger pass, plus prior journeys
- limitations: RECEIVED work awaits message/status processing; no business action
  or send is claimed by intake; live Meta/cloud/browser, Node24 runtime, indexes/
  IAM, ingress throttling/cost and actual Scheduler timing remain unverified;
  local Functions use Node26 and no Pub/Sub timer emulator
- production: PostgreSQL retained; ephemeral receive credentials only; no live Meta
  request, real recipient, deployment or production routing change

### Firebase uncertain-provider reconciliation — 2026-10-18

- lint: workspace 20/20 tasks and final affected native lint pass
- typecheck: strict workspace 24/24 tasks and final affected native typecheck pass
- build: workspace 12/12 tasks and final affected native bundle pass
- unit: native 23/23, contracts 104/104 and retained API 155/155 pass
- integration: full native 233/233 pass (474.50s), including 15 reconciliation
  cases and failed-signup binding cleanup after a reconciled child operation
- concurrency/recovery: two independent clients produce one receipt; conflicting
  decisions/stale leases fail; a crash after durable confirmation recovers without
  another provider call; late original responses cannot overwrite the resolution
- security: current Platform Owner/session/clinic/plan and password confirmation,
  credential/authority changes during verification, per-user rate limits, strict
  input, redacted review and immutable actor-attributed audit verified
- effects: APPLIED register/subscribe/disconnect facts project without dispatch;
  NOT_APPLIED preserves credentials; both suppress readiness for fresh review;
  settled disconnect erases credentials; failed signup never continues subscription
- contracts: 101 unique OpenAPI operations, review/receipt and strict resolution schemas
- runtime/e2e: actual Functions review, wrong-password rejection, confirmed
  non-application, exact replay, persisted USER audit and role revocation pass;
  all preceding signup/provider/connection/queue/appointment/scheduling journeys pass
- limitations: synthetic uncertain fixture does not prove an actual Meta outcome;
  operator must externally establish settled requests and effect before attesting;
  live Meta/operator rehearsal, browser, Node24 cloud runtime, IAM/indexes/timers/
  costs remain unverified; local runtime is Node26 and Scheduler timers were ignored
- production: PostgreSQL retained; no live provider request, deployment or routing change

### Firebase Embedded Signup — 2026-10-18

- lint: workspace 20/20 tasks pass
- typecheck: strict workspace 24/24 tasks pass
- build: workspace 12/12 tasks pass
- unit: native 23/23, contracts 102/102 and retained API 155/155 pass
- integration: final full native 217/217 pass (419.42s), including 22 signup cases
- concurrency/recovery: one code exchange across independent clients, duplicate
  background drivers, captured work after popup expiry, late responses, bounded
  read-only Retry-After and unknown-mutation quarantine verified
- security: current owner/session/clinic/plan/config checks, strict HTTP contracts,
  encrypted capture and erasure, manual-change/revision protection and readiness
  suppression until parent finalization verified
- regression: reconnecting an erased connection after retiring its old key works
  when no saved PIN needs preservation; saved same-phone PIN reuse remains covered
- contracts: 99 unique OpenAPI operations and redacted signup progress schema
- runtime/e2e: actual Functions signup role/config denials, progress reads and
  Firestore-created workflow safe cleanup pass, alongside prior durable provider,
  encrypted storage, queue, appointment, patient and scheduling journeys
- limitations: runtime uses synthetic data, an ephemeral encryption key and no
  live Meta provider; Node26 locally, configured Node24 cloud runtime unverified;
  real Meta/browser, cloud indexes/IAM/timers/costs and operator reconciliation
  tools remain pending; Scheduler timers were not exercised without Pub/Sub
- production: PostgreSQL retained; no live provider call, deployment or routing change

### Firebase durable WhatsApp provider operations — 2026-10-18

- lint: workspace 20/20 tasks pass
- typecheck: strict workspace 24/24 tasks pass
- build: workspace 12/12 tasks pass
- unit: native 20/20, contracts 102/102 and retained API 155/155 pass
- integration: full native 195/195 pass (408.51s), including 19 new operation cases
- concurrency: independent workers dispatch once; registry fencing rejects a
  stale last-owner decision when another clinic joins; shared disconnect keeps
  the sibling active and performs no provider unsubscribe
- durability: pending/confirmed recovery, bounded Retry-After/PIN-preserving
  retries, no blind replay after expired dispatch/unknown/5xx and late original
  owner confirmation verified; uncertain outcomes retain the account lock
- security: precommit/pre-dispatch revocation prevents effects; confirmed remote
  facts after revocation flag review and suppress readiness; tenant/RBAC, strict
  input, status redaction, corrupt flags and scan limits verified
- contracts: 96 unique operations; optional active-operation DTO is SQL compatible
- runtime/e2e: actual Functions shared-account local disconnect/status and
  Firestore-created worker's provider-disabled failure pass, alongside previous
  encrypted storage/queue/appointment/patient/scheduling/durable-trigger journeys
- limitations: Embedded Signup and operator reconciliation tools, real Meta and
  Node24/cloud indexes/IAM/timers/costs plus complete browser acceptance remain
  pending; no live provider is configured in emulators
- production: PostgreSQL retained; no deployment, real provider request or routing change

### Firebase encrypted WhatsApp connection storage — 2026-10-18

- lint: workspace 20/20 tasks pass
- typecheck: strict workspace 24/24 tasks pass
- build: workspace 12/12 tasks pass
- unit: native 19/19 and retained API 155/155 pass
- integration: full native 176/176 pass (392.73s), including 20 new connection cases
- persistence: encrypted tenant/resource/field-bound credentials, atomic unique
  phone/verify-token claims, stable IDs, safe replacement, previous-key rotation,
  actual scoped template statistics and redacted DTO/audit verified
- concurrency/security: independent clients compete for one phone owner; stale
  validation cannot overwrite replacements; revoked current membership/plan and
  corrupt claims/tenant/ciphertext fail closed; rejected access-token replacement
  preserves old credentials and audit history
- contracts: OpenAPI records 93 unique implemented operations
- runtime/e2e: actual Functions authenticated save/get/rotate, encrypted
  persistence, scoped claims, DTO redaction and strict-input checks pass;
  provider-disabled validation/replacement return 503 without changing state;
  previous queue/appointment/patient/scheduling/durable-trigger journeys pass
- limitations: subscription/disconnect/registration/onboarding, template lifecycle,
  signed durable ingestion, workflows/inbox/delivery and portal remain unfinished;
  Node24/cloud indexes/IAM/Secret Manager bindings/costs and full browser/provider
  acceptance remain pending
- production: PostgreSQL retained; no real provider request, deployment or routing
  change

### Firebase shared WhatsApp provider foundation — 2026-10-18

- lint: workspace 20/20 tasks pass; final affected API lint passes
- typecheck: strict workspace 24/24 tasks pass; final affected API check passes
- build: workspace 12/12 tasks pass
- unit: native 14/14 and retained API 155/155 pass, including exact-byte signature,
  transport/configuration guards, existing provider payload/parser/error cases and
  real Nest injection/alias compatibility
- contracts: 88 operations unchanged; no new tenant-owned resource or HTTP route
- integration/e2e: no persistence or user journey changed by this extraction;
  queue/persistence/Functions evidence below remains the preceding package's proof
- packaging: frozen install, formatting, extracted-source comparison and API
  Dockerfile workspace dependency closure pass; Docker engine unavailable for
  actual image build
- limitations: native operational connection/template/webhook/message routes,
  durable processing/delivery and complete Meta/cloud acceptance remain pending
- production: no real provider request, deployment, SQL schema/data or routing change

### Firebase staff and Doctor token queues — 2026-10-18

- lint: workspace 18/18 tasks pass
- typecheck: strict workspace 22/22 tasks pass
- build: workspace 11/11 tasks pass
- unit: contracts 102/102, scheduling 18/18, retained API 154/154, native 8/8
  and original POC 4/4 pass
- integration: full native 156/156 pass (350.63s); original POC 28/28 pass (194.43s)
- concurrency: 100 simultaneous allocations across two independent SDK clients
  produce tokens 1–100 and 100 real non-overlapping appointments; failed/full
  bookings do not consume counters; closed state survives materialization
- atomicity: competing advances have one winner, stale current guards prevent
  skipping patients; next-entry/reference/precommit failures preserve old state
- transaction regression: changed/missing/deleted dependencies retry rejected
  callbacks without publishing staged writes; stable errors return once; capacity
  copies/cache honor attempt and read-before-write boundaries
- security: staff/Doctor tenant/RBAC/plan/linkage and strict-input checks pass
- contracts: OpenAPI records 88 unique operations; pure session derivation and
  queue entry transitions are shared with PostgreSQL
- runtime/e2e: actual Functions staff booking and Doctor list/snapshot/advance/
  no-show/close pass, including stale advance denial, retained CLOSED state and
  terminal reminder cancellation; previous durable trigger journeys also pass
- limitations: portal/bot patient queue reschedule/status, actual delivery,
  Node24/cloud indexes/IAM/timers/contention/costs and full browser/provider
  acceptance remain pending; Windows emulators use installed Node26
- production: PostgreSQL retained; no deployment, real recipient send or routing
  change

### Firebase Doctor own appointments — 2026-10-17

- lint: workspace 18/18 tasks pass
- typecheck: strict workspace 22/22 tasks pass
- build: workspace 11/11 tasks pass
- unit: contracts 101/101, retained API 154/154 and native 8/8 pass
- integration: full native 138/138 pass (202.43s), including six new Doctor cases
- authorization: own lists/transitions derive active linkage; foreign clinics,
  selectors/cursors/appointments, inactive profiles, absent subscription and
  caller-injected identities are denied; extra staff grants do not widen own scope
- commit: revoking linkage after reminder preparation prevents appointment,
  reminder and event changes; complete/no-show use the existing atomic lifecycle;
  token appointments require dedicated queue actions
- contracts: OpenAPI records 74 unique implemented operations; shared own request
  schemas retain pagination and date-order validation
- runtime/e2e: actual Functions own list, selector rejection, staff-route denial,
  completion and reminder cancellation pass, alongside prior durable journeys
- limitations: complete queues/Doctor queue actions, portal/notification delivery,
  actual Node24/cloud indexes/IAM/timers/contention/costs and full browser/provider
  acceptance remain pending
- production: PostgreSQL retained; no deployment, real recipient send or routing
  change

### Firebase appointment lifecycle — 2026-10-17

- lint: workspace 18/18 tasks and final affected native lint pass
- typecheck: strict workspace 22/22 tasks and final affected native check pass
- build: workspace 11/11 tasks and final affected native bundle pass
- unit: shared contracts 100/100, retained API 154/154 and native 8/8 pass
- integration: full native 132/132 pass (171.06s); final affected appointment
  suite 18/18 pass (38.61s) after strict transition-body validation
- contracts: OpenAPI records 72 unique implemented operations
- concurrency: 100 requests through two independent Firestore clients produce
  one appointment/reference/event/reminder; competing reschedules and terminal
  transitions preserve a single valid result
- atomicity: failed moves retain old slots/history/reminders; cancellation
  cancels scheduled work and linked CURRENT queue entries; SENT history is kept;
  oversized/corrupt reminder references prevent partial appointment writes
- security: current membership/schedule/patient changes before commit invalidate
  writes; tenant/RBAC/subscription/reference/privacy checks pass
- queries/time: DST/local dates, more than 100 stored rows, scoped cursors,
  substring search and current retained references verified
- runtime/e2e: actual Functions create/get/list, duplicate denial, patient history,
  move/cancel/availability/reminder journey and prior durable triggers pass
- limitations: Node26 used locally for configured Node24; cloud indexes/IAM,
  timers, contention/costs and full browser/provider acceptance remain unverified;
  complete queue lifecycle, Doctor own actions and notification delivery remain
  unfinished
- production: no deployment, SQL schema/data deletion, production switch or real
  recipient send

### Firebase patients and history — 2026-10-16

- lint: workspace 18/18 tasks pass
- typecheck: strict workspace 22/22 tasks pass
- build: workspace 11/11 tasks pass
- unit: native 8/8, contracts 98/98 and retained API 154/154 pass
- integration: full native 114/114 pass, including 14 patient cases
- contracts: OpenAPI records 64 unique implemented operations
- identity: 32 concurrent duplicate creates publish one patient/claim/audit;
  clinic isolation, claim corruption, retention and precommit revocation verified
- history: 300-row directory paging/250-result cap, 105 stored appointments with
  100 returned history rows, actual counts, 52-row token previews and scoped
  catalog/queue/conversation references verified
- runtime: actual Functions contact creation, duplicate recovery, search/detail,
  stored appointment history and prior scheduling/durable-trigger journeys pass
- e2e: authenticated API journeys pass; complete Firebase browser/provider
  acceptance remains pending
- limitations: cloud indexes/IAM, Node24, contention/costs and deployment remain
  unverified; appointment creation/lifecycle and actual delivery remain incomplete
- production: no deployment, SQL schema/data deletion, production switch or real
  recipient send

### Firebase schedules and availability — 2026-10-16

- lint: workspace 18/18 tasks pass
- typecheck: strict workspace 22/22 tasks pass
- build: workspace 11/11 tasks pass
- unit: native 8/8, shared scheduling 14/14, contracts 94/94 and retained API 154/154 pass
- integration: full native 100/100 pass; final affected scheduling suite 18/18 after shared inherited-break extraction
- contracts: OpenAPI records 61 unique implemented operations with staff/own request schemas and availability query parameters
- security: tenant/RBAC/body-mode authority, current Doctor linkage/features and link revocation before commit verified
- scheduling: concurrent complete replacements, exception uniqueness/scope, inherited/custom validation, real duration/blocks, overnight/DST behavior, lead/horizon policy and earliest/date pagination verified
- atomic-view boundary: 500 stored blocker rows remain within commit bounds; a concurrent booking invalidates an observed view through the clinic gate
- runtime: actual Functions staff schedule, stored blockers, earliest availability, current-membership Doctor own profile/schedule/exception journey and prior durable triggers pass
- e2e: authenticated API journeys pass; complete Firebase browser/provider acceptance remains pending
- limitations: actual Node24/cloud indexes/IAM/contention/costs and Scheduler timers remain unverified; availability alone does not reserve appointments
- production: no deployment, real recipient send, SQL schema/data deletion or production switch

### Firebase doctor/service catalog — 2026-10-16

- lint: workspace 18/18 tasks pass; final native lint/typecheck pass
- typecheck: strict workspace 22/22 tasks pass
- build: workspace 11/11 tasks pass, including native API and explicit reference-import tool
- unit: native 8/8, shared scheduling 14/14, contracts 90/90 and retained API 154/154 pass
- integration: full native 82/82 pass; final catalog suite 15/15 pass, including bounded audit and oversized reference-directory rejection
- contracts: 50 unique implemented OpenAPI operations
- concurrency: opposite-side replacements, service-name and doctor-seat races, query gates, stale reference/session rejection and complete 500-reference replacement verified
- equivalence: 300 endpoint edits match relational delete-and-replace semantics
- runtime: authenticated Functions catalog create/configure/readiness/unassign journey and prior entitlement/staff/reminder triggers pass
- setup: built reference-import command validates an explicit empty directory without connecting to Firebase
- e2e: real HTTP catalog journey verified; full Firebase browser/provider acceptance remains pending
- limitations: actual Node24/cloud indexes/IAM/contention/costs, Scheduler timers and provider delivery remain unverified
- production: no deployment, paid cloud resource, real recipient send, SQL schema/data deletion or production switch

### Firebase clinic settings and reminder policy — 2026-10-16

- lint: workspace 16/16 tasks pass
- typecheck: strict workspace 20/20 tasks pass
- build: workspace 10/10 tasks pass
- unit: native 5/5, shared contracts 90/90, retained API 154/154 pass
- integration: full native 67/67 pass, including 12 new settings/policy cases
- concurrency: timezone/booking phantom, revocation before commit, superseding reminder jobs, concurrent appointment change and duplicate policy commits verified
- recovery: bounded cursor/backlog processing, failure isolation and retry verified
- runtime: actual Functions HTTP routes and entitlement, staff identity and reminder-policy Firestore triggers pass
- contracts: 37 implemented OpenAPI operations; profile validation errors preserve the existing details shape
- e2e: authenticated settings HTTP journey passes; full Firebase browser/provider acceptance remains pending
- limitations: host Node26 used for target Node24; actual Scheduler timers, cloud IAM/indexes/contention and provider delivery remain unverified
- production: no deployment, real email/WhatsApp send, SQL schema/data deletion or production switch

### Firebase staff access and credentials — 2026-10-16

- integration: full native 55/55 pass, including 11 Team/credential/doctor-link cases
- unit: native 5/5, shared contracts 87/87 and retained PostgreSQL API 154/154 pass
- lint/typecheck/build: strict workspace pass; initial smoke-cleanup lint error corrected
- contracts: 34 implemented operations in native OpenAPI; Team create/reset 201, list/update/permissions/deactivate contracts verified
- security: forced private-password step, current permission revocation, cross-clinic/global/Owner reset protection, shared credential preservation and no plaintext audit verified
- concurrency/recovery: single-seat admission/reactivation, one Doctor link, expired leases, bounded provider failure and SDK recovery verified
- runtime: real staff identity and entitlement Firestore triggers passed; timers/cloud IAM/provider acceptance pending
- e2e: critical Team API journey covered locally; complete browser/product parity remains pending
- production: no deployment, live recipient send, SQL migration or live-data change

### Firebase tenancy and commercial boundaries — 2026-10-16

- integration: full native 44/44 pass; final billing policy suite 10/10 pass
- unit: native 5/5, shared contracts 86/86, retained PostgreSQL API 154/154, POC 4/4 pass
- lint: workspace pass; final native lint pass
- typecheck/build: strict workspace pass after preserving the SQL adapter's string-key storage compatibility
- contracts: native OpenAPI records 27 implemented operations, including tenancy, plans and subscriptions
- concurrency: single-seat admission, aggregate gate enforcement, concurrent code/subscription uniqueness, large 460-doctor counts and stale-entitlement rollback verified
- recovery: bounded bot/reminder cancellation preserves manual/system confirmations; concurrent upgrade prevents stale cancellation
- runtime: full Functions emulator smoke passed, including a real Firestore reconciliation trigger; Scheduler exports discovered but timers not exercised (no Pub/Sub emulator)
- e2e: API/context journey covered locally; full browser, hosted CI, Node24/cloud counts/contention/IAM/index/provider acceptance remain pending
- production: no deployment, real provider send, SQL migration or live-data change

### Firebase clinic provisioning and recovery — 2026-10-16

- unit: native/configuration/encryption 5/5 pass
- integration: full native 34/34 pass; final provisioning suite 8/8 pass
- lint/typecheck/build: workspace pass; final affected native checks pass
- contracts: 17 implemented native operations; create/resend 201, list/status/email correction and activation-to-login journey verified
- security: scoped owner access, platform role revocation before commit, concurrent slug/email uniqueness and activation/email correction races verified
- recovery: durable provider failure, disabled SDK identity, expired leases, bounded retries and explicit resend verified without duplicate clinics/users
- HTTP: real Functions readiness 200; new platform route rejects missing authentication with 401
- e2e: critical API journey covered by emulator integration; complete browser/product parity pending
- production: not deployed; vendor email disabled in demo emulators; cloud IAM/index/mail acceptance pending

### Firebase owner links and mail outbox — 2026-10-16

- unit: native/encryption 4/4 pass
- integration: native combined 26/26 pass; owner activation/reset/mail 8/8 pass
- regression: retained PostgreSQL API unit 154/154 pass
- lint/typecheck: strict workspace checks pass
- build: all 10 workspace tasks pass; final native rebuild pass
- HTTP: Functions readiness 200; unconfigured owner-email request 503 with explicit configuration code
- contracts: 12 implemented operations in native OpenAPI; shared legacy auth paths/statuses preserved
- security: one-use concurrent confirmation, token expiry, owner membership binding, old-session revocation, ciphertext authentication and secret-free audit/failures verified
- delivery: simulated provider only; duplicate events, expired leases, crash replay, bounded failure and superseded links verified
- production: not deployed; mail secrets, provider delivery, composite index, Scheduler/trigger IAM and browser parity pending

### Fresh Firebase initial owner setup — 2026-10-14

- lint/typecheck/build: native app pass; prior workspace checks remain green
- unit: native 2/2 pass
- integration: combined native suite 18/18 pass; final bootstrap fixture rerun 5/5 pass
- contract: bootstrap 201 response and shared input validation verified; eight native OpenAPI operations documented
- security: missing/invalid secret denied; concurrent distinct requests yield one initial owner; provider failure cannot grant access
- production: not deployed; setup secret/IAM/domain commissioning pending

### Firebase core sessions — 2026-10-14

- lint: pass (16 workspace tasks)
- typecheck: pass (20 workspace tasks)
- build: pass (10 workspace tasks, including retained PostgreSQL API and Admin)
- unit: native 2/2 and retained PostgreSQL API 154/154 pass
- integration: native authentication/tenancy/session 13/13 pass on isolated Auth/Firestore emulators
- HTTP: real Functions emulator readiness returned 200
- install: frozen lockfile pass; diff whitespace check pass
- e2e: API authentication journey covered by emulator suite; full browser parity pending
- next: owner provisioning/activation/reset/invitations, then tenant/plan/domain APIs

### Fresh Firebase foundation — 2026-10-13

- lint: pass (workspace and changed infrastructure)
- typecheck: pass (strict workspace)
- build: pass (legacy and new apps; real Functions emulator loaded API definition)
- unit: legacy API 154/154, contracts 83/83, POC 4/4, native foundation 2/2 pass
- integration: expanded Firestore suite 28/28, native access 3/3 pass
- e2e: local Functions readiness returns 200 with retained health contract;
  full Firebase product/API/browser E2E pending
- production: not deployed; full backend remains in progress

### Firebase S00/S01 — 2026-10-13

- lint: pass
- typecheck: pass
- build: pass (normal apps and isolated static export)
- unit: passing legacy package runs total 483; Firebase spike 4/4. Initial full
  monorepo run had two Admin failures; focused and full Admin reruns pass.
- integration: legacy 252/252 pass on disposable infrastructure; Firebase 22/25
  pass, 3 contention/liveness failures. Never treat legacy results as Firebase parity.
- e2e: legacy API 6/6 pass; exported Chromium/Edge/WebKit sweep 71/72, remaining
  WebKit case 1/1 in focused rerun. Firefox blocked by host launch failure.
- production/live Meta: not performed; G1 remains closed.

### Deletion controls — 2026-10-11

- format/lint/typecheck/build: pass (root).
- unit/component: pass (483 tests).
- integration: pass (252 tests, including 17 deletion cases for RBAC, tenant isolation, password confirmation, related cleanup, late callbacks and booking races).
- API E2E: pass (6 tests).
- Admin E2E: desktop/phone deletion flows pass; full browser evidence and narrow-screen follow-up are recorded in the deletion audit.
- migration: pass in the dedicated test database and verified local development database.
- contracts/OpenAPI: shared schemas, Swagger routes and `docs/api/record-deletion.md` updated.
- hosted CI: live check results in PR #30; older pilot/staging requirements below remain separate.

### MUI presentation and refinement — 2026-10-10

- lint: pass (10 root workspace tasks).
- typecheck: pass (12 root tasks plus final Admin strict check).
- build: pass (final Admin production build).
- unit/component: pass (472 total; Admin 206 in 50 files).
- format: pass (Admin source/E2E/package, lockfile and changed review documents).
- rendered review: 48 before/after pairs plus drawers, booking, portal and
  populated staff queue at 320/390/768/1440px.
- e2e: full Windows and Linux Chromium suites each pass 85 plus one optional
  historical seeded capture skip; focused follow-ups cover final corrections.
- cross-browser: final combined Edge/Firefox/WebKit suite passes 90 checks,
  including populated queue, layout regressions, SSR and critical journeys.
- integration: not applicable to this UI package; persistence/domain unchanged.
- functionality evidence: 108 API calls and 642 JSX handlers unchanged.
- contracts/OpenAPI: unchanged; no backend/schema/resource changes.
- See [the detailed evidence and limits](redesign/MUI_REFINEMENT_2026-10-10.md).

### UI correction follow-up — 2026-10-09

- lint/typecheck/build: pass (root).
- unit/component: pass (466 total; Admin 200 in 49 files).
- UI review: pass (36 cases at 320/390/768/1440; forms and short Inbox, plus
  provider-confirmed Read status; 24 focused Firefox/WebKit cases).
- e2e: pass (80 Chromium journeys/axe/snapshots and one optional capture skipped
  on each of Windows and Linux; four-engine navigation boundaries).
- contracts/OpenAPI: unchanged.
- integration: not applicable to this UI package; earlier backend fixture
  failures belong to separate release work.
- Review evidence: [UI corrections](redesign/UI_CORRECTIONS_2026-10-09.md).

### Premium UI local implementation — 2026-10-09

- format: pass after local checkout CRLF normalization and formatting two
  inherited audit documents; no repository-wide source rewrite.
- lint: pass (root, zero warnings).
- typecheck: pass (root).
- unit/component: pass (root: 463 tests; Admin: 197 tests in 48 files).
- build: pass (root, including Admin production build).
- migrations: all 31 applied to new disposable `clinic_premium_ui_test`.
- database integration: pass (13 tests).
- API E2E: pass (6 tests).
- API integration: **fail**, initial run 218 passed / 4 failed (222 total).
  Schedule failures reproduced independently; two-clinic simulation and
  permission-boundary tests pass independently. No failed assertion was removed.
- Admin Chromium: 43 passed / 1 optional capture skipped on each of Windows and
  Linux; journey, axe and screenshot verification passes against code candidate
  `193ede1`. Snapshots use separate Windows/Linux baselines and fixed fixture
  time/locale/timezone.
- Edge/Firefox/WebKit: ten-width shell matrix passes (Edge on Windows;
  Firefox/WebKit in pinned Playwright 1.63.0 Linux runtime).
- physical keyboard/soft keyboard, manual screen reader/200% zoom, stakeholder
  approval, hosted exact-head CI and staging rollback: not performed locally.
- contracts/OpenAPI: unchanged; presentation changes introduce no request or schema changes.

### UI visual-affordance/layout remediation — 2026-10-07

- lint: pass (Admin, zero warnings).
- typecheck: pass (Admin).
- unit/component: pass (46 files, 177 tests).
- build: pass (Admin production build).
- e2e Chromium: pass (26 passed, 1 opt-in baseline capture skipped).
- e2e Edge: pass (cross-browser navigation boundary).
- e2e Firefox/WebKit: environment-blocked before page creation (`spawn UNKNOWN`
  for Firefox; downloaded WebKit process exits during launch on this Windows
  host). No application assertion failed in either engine.
- diff validation: pass (`git diff --check`; only existing Windows line-ending
  conversion warnings).
- production data, database schema, API contracts, tenant/RBAC behavior and
  external provider state: unchanged by this UI work package.

### Permission/plan deep-audit remediation — 2026-10-07

- lint: pass (contracts, API, Admin).
- typecheck: pass (contracts, API, Admin).
- unit/component: pass (contracts 83, API 150, Admin 174; 407 total).
- build: pass (contracts, production API, production Admin).
- integration: blocked/not run; disposable PostgreSQL unavailable.
- e2e: not run for this remediation.
- diff validation: pass (`git diff --check`).

### Permission audit — 2026-10-07

- lint: pass (monorepo and updated integration test).
- typecheck: pass (all packages).
- unit/component: pass, 435 tests across API 147, Admin 172, contracts 83,
  database 22, config 10, and UI 1.
- integration: pass, 20 tests in five PostgreSQL-backed permission, plan,
  tenancy, doctor-identity and staff-password suites. All 31 migrations applied
  to an isolated disposable test database. Dedicated test-only in-memory live
  event adapter; Redis transport is not covered by this run.
- e2e: pass, 24 Chromium permission-boundary and browser-safety-net journeys.
- build: pass (all packages, including production Admin and API builds).
- Full Redis-backed integration suite and live S4 data verification: not run
  successfully; configured infrastructure was unavailable. Existing live plan
  grants, clinic profiles and deployment were not changed.

### Secure UI redesign P15 local hardening — 2026-09-25

- branch: `codex/secure-ui-redesign-v2`
- obsolete root repair/polish imports: removed; architecture guard: pass
- Admin lint and typecheck: pass
- Admin unit: pass (43 files, 162 tests)
- Admin Chromium: pass (24 tests, 1 opt-in baseline capture skipped)
- Admin Microsoft Edge: pass (24 deterministic tests)
- Admin WebKit: pass (24 deterministic tests), including Safari-compatible
  explicit booking-opener focus restoration
- Admin Firefox: pass (24 deterministic tests) in the pinned Playwright 1.63.0
  Ubuntu Noble container
- Admin production build: pass
- repository unit: pass (Admin 162, API 144, contracts 80, database 22,
  config 10 and UI 1)
- production dependency audit at high severity: pass (no known vulnerabilities)
- boundary widths: 320, 375, 767, 768, 1023, 1024, 1279, 1280 and 1440px
- Chromium boundary matrix: pass with six attached transition screenshots
- Microsoft Edge boundary matrix: pass as part of the full journey suite
- WebKit boundary matrix: pass as part of the full journey suite
- Firefox boundary matrix: pass as part of the full journey suite in the pinned
  Playwright 1.63.0 Ubuntu Noble
  container; the downloaded Windows runtime remains blocked before test
  execution by the host's `mozglue` side-by-side activation failure
- fresh migration chain: pass (31 migrations) on disposable
  `clinic_ui_redesign_p15_test`
- persistence regression: pass (13 database integration and 216 API
  integration tests)
- API E2E: pass (6 tests)
- production/existing clinic data and deployment state: not modified

### Secure UI redesign P12–P14 — 2026-09-25

- branch: `codex/secure-ui-redesign-v2`
- Admin lint and typecheck: pass
- Admin unit: pass (42 files, 160 tests)
- Admin Chromium: pass (23 tests, 1 opt-in baseline capture skipped)
- Admin production build: pass
- Admin focused P12–P14 unit: pass (11 files, 36 tests)
- Admin focused P12–P14 Chromium: pass (3 tests with screenshots and axe)
- focused PostgreSQL integration: pass (7 suites) against all 31 migrations in
  disposable database `clinic_ui_p12_p14_test`, removed after verification
- P12: pass — permission-filtered desktop/phone navigation, optional-request
  failure isolation, clinic/hour/booking validation, staff safeguards, truthful
  WhatsApp lifecycle and no credential exposure
- P13: pass — separate Platform context, searchable responsive clinic detail,
  accessible lifecycle confirmation, plan entitlement review, minor-unit
  validation, billing idempotency and Platform-Owner-only server boundaries
- P14: pass — 320px token status, allowed actions, masked output, failed-refresh
  preservation, expired link, step-up, Origin/CSRF, idempotency and conflict
  boundaries
- production/existing clinic data and real Meta configuration: not modified

### Secure UI redesign P10–P11 — 2026-09-25

- branch: `codex/secure-ui-redesign-v2`
- Admin lint and typecheck: pass
- Admin unit: pass (41 files, 157 tests)
- Admin Chromium: pass (20 tests, 1 opt-in baseline capture skipped)
- Admin production build: pass
- focused PostgreSQL integration: pass (3 files, 17 tests) for catalog,
  schedules and Doctor identity behavior
- P10: pass — Doctor directory and five-tab detail, working-hours and
  date-exception workflows, dirty-change protection, responsive Doctor My Work,
  and Doctor-role navigation boundaries
- P11: pass — responsive Services directory/editing, precise fee handling,
  Doctor eligibility associations, inactive state, conflict handling, keyboard
  tabs and read-only mutation boundaries
- production/existing clinic data: not modified

### Secure UI redesign P04–P09 re-audit — 2026-09-25

- branch: `codex/secure-ui-redesign-v2`
- Admin lint and typecheck: pass
- Admin unit: pass (39 files, 152 tests)
- Admin Chromium: pass (17 tests, 1 opt-in baseline capture skipped)
- Admin production build: pass
- API lint, typecheck, unit and build: pass (37 files, 144 unit tests)
- focused PostgreSQL integration: pass (11 tests) for conversation search,
  handoff, assignment, messaging policy, composite cursor and token-queue
  concurrency/transition behavior
- P04/P05 browser journeys: pass — fixed-time and token booking, overlap/empty
  failure safety, dirty close, appointment filters/actions/finalized state
- P06/P07 Inbox runtime and persistence boundaries: pass
- P08 queue empty/session-switch/stale refresh component coverage: pass
- P09 patient table/card/drawer/create/cross-link component coverage: pass
- production/existing clinic data: not modified

### Secure UI redesign baseline — 2026-09-24

- branch: `codex/secure-ui-redesign-v2`
- source baseline: `544550f3177e6aa1df65d672336bb094eb79c4b0`
- browser baseline capture: pass in Chromium using only the guarded local
  `example.test` fixture
- Admin browser smoke: pass; the script cannot pass with zero tests
- screenshot matrix: 1440×900 and 375×812 for auth, staff modules, Doctor My
  Work, and Platform Owner modules; privacy-safe invalid-link phone capture for
  the public portal
- production/existing clinic data: not opened
- local synthetic fixture: removed after screenshot generation; the guarded
  seed/cleanup script remains reproducible
- Admin lint: pass
- Admin typecheck: pass
- Admin unit: pass (36 files, 133 tests)
- Admin E2E: pass (1 Chromium smoke test; fixture-only baseline suite skipped
  without local credentials, so zero-test success is impossible)
- Admin production build: pass
- focused formatting for all redesign files: pass
- full-repository formatting: fail on 230 pre-existing files outside this work
  package; they were not rewritten because the worktree already contains
  unrelated in-progress changes

### Secure UI redesign browser safety net — 2026-09-24

- P01 Playwright: pass (7 deterministic Chromium tests, 1 opt-in local
  baseline capture skipped without fixture credentials)
- personas: Owner, Receptionist, Doctor, Platform Owner, signed-out user, and
  invalid patient-link visitor
- behavior: login failure/recovery, URL Back/Forward, tenant switch, role nav,
  375px overflow, and privacy-safe portal failure
- accessibility: serious/critical axe gate passes with no exceptions after P02
  corrected sidebar-label and brand-mark contrast
- artifacts: deterministic desktop/phone screenshots plus traces and HTML
  report uploaded by CI for 14 days
- database: not used by deterministic CI fixtures

### Secure UI redesign design-system foundation — 2026-09-24

- P02 Admin unit: pass (38 files, 139 tests), including shared fields, status
  semantics, roving keyboard tabs, and modal focus/Escape behavior
- P02 Admin E2E: pass (8 deterministic Chromium tests, 1 opt-in local baseline
  capture skipped without fixture credentials)
- preview: development-only component gallery at desktop and 375px; production
  returns not-found and the preview loads no domain data
- tokens: approved page/surface/text/primary/state palette plus type, spacing,
  radius, focus, motion, and legacy compatibility aliases
- accessibility: axe serious/critical gate passes on signed-out, authenticated,
  portal and isolated preview surfaces with no allowlisted exception
- domain/API/database changes: none

### Secure UI redesign shell and role navigation — 2026-09-24

- P03 Admin unit: pass (38 files, 139 tests)
- P03 Admin E2E: pass (11 deterministic Chromium tests, 1 opt-in local
  baseline capture skipped without fixture credentials)
- roles: Owner, Receptionist, Doctor and Platform Owner navigation remains
  permission/entitlement-derived and passes the browser matrix
- responsive shell: 1440px grouped sidebar, 900px icon rail and 375px
  four-primary-plus-More bottom navigation
- URL behavior: authorized deep link, deliberate push navigation,
  Back/Forward and dirty-form Back confirmation pass
- accessibility: tablet/phone keyboard and axe coverage pass with no
  serious/critical exception
- domain/API/database changes: none

### Secure UI redesign booking correctness and UI — 2026-09-24

- P04 Admin unit: pass (38 files, 139 tests), including shared modal inertness,
  Escape, focus restoration and forward/reverse focus trapping
- P04 Admin E2E: pass (15 deterministic Chromium tests, 1 opt-in local
  baseline capture skipped without fixture credentials)
- booking matrix: existing/new patient, fixed-time/token-queue, slow submit,
  fresh-overlap conflict, empty availability, dirty close, keyboard combobox,
  375px phone and 1440px desktop
- accessibility: serious/critical axe checks pass with no exception; modal
  background is inert and scroll-locked, and opener focus is restored
- screenshots: fixed-time desktop review and token-queue phone review attached
  to the Playwright report
- Admin production build: pass
- domain/API/database changes: none

### Secure UI redesign appointments workbench — 2026-09-25

- P05 Admin unit: pass (38 files, 147 tests), including the complete
  fixed-time status and token waiting/current detail action matrix
- P05 Admin E2E: pass (16 deterministic Chromium tests, 1 opt-in local
  baseline capture skipped without fixture credentials)
- workbench: day/week/upcoming, direct and stepped dates, Doctor/status/search
  filters, keyboard row opening and all five appointment statuses
- detail: held confirmation, menu Escape/focus, finalized cancellation reason,
  pending-safe close, desktop and 375px phone screenshots, and axe
- component boundary: day/week/upcoming presentation extracted from the
  stateful appointment page
- domain/API/database changes: none

### Secure UI redesign inbox correctness — 2026-09-25

- P06 Admin unit: pass as part of 38 files / 147 tests, including paired cursor
  construction and duplicate-safe earlier-message merge
- API unit: pass (37 files, 144 tests)
- focused API PostgreSQL integration: pass (8 tests) for handoff, replies,
  tenant isolation, templates, thread context and composite pagination
- collision acceptance: five messages with one timestamp traverse a two-record
  page boundary exactly once; timestamp-only cursors fail validation
- API/Admin lint and typecheck: pass
- schema migration: not required

### Pending owner invitation email correction — 2026-09-23

- lint: pass across all six workspace packages
- typecheck: pass across all six workspace packages
- unit: pass for focused API mail provider, Admin invitation UI, and platform
  contract suites (14 tests)
- integration: pass for the Platform Owner provisioning suite (10 tests) on a
  fresh disposable PostgreSQL database with all 31 migrations; the database was
  removed after verification
- build: pass across all six workspace packages, including the Admin production
  build
- coverage: Platform-Owner-only update, pending-owner restriction, normalized
  unique email, prior-link invalidation, immediate resend, persisted/audited
  delivery result, responsive inline edit/cancel UI, and blank-provider-config
  rejection before HTTP
- real Resend delivery: blocked until `MAIL_API_KEY` and `MAIL_FROM` are
  configured with an authorized sender

### Final incident and full-audit remediation — 2026-09-23

- lint: pass across all six workspace packages
- typecheck: pass across all six workspace packages
- unit: pass (388 tests: API 144, Admin 132, contracts 79, database 22,
  config 10, UI 1)
- API integration: pass (33 files, 215 tests) against disposable PostgreSQL
  and Redis, including tenant isolation, webhook/worker gating, reminders,
  plan versioning, payments, and 50-way appointment concurrency
- database integration: pass (3 files, 13 tests)
- E2E: pass (API 6 tests; Admin 132 tests)
- production builds: pass for all six workspace packages; Admin static routes
  generated successfully
- migrations: pass/status current (31 migrations on disposable PostgreSQL)
- audit-remediation formatting: pass (Prettier for the changed source/tests/docs;
  Prisma schema formatter/check pass)
- focused audit regressions: pass for unassigned/legacy/future/expired
  entitlements, structured denials, Doctor subviews, assigned-plan
  immutability, worker suppression, downgrade reconciliation, payment
  idempotency/pagination, and clinic-context recovery
- diff validation: pass (`git diff --check`)
- production deployment, real Meta traffic, and physical Android/iPhone
  acceptance: not performed

### Appointment confirmation reliability — 2026-09-23

- root lint: pass (10 tasks)
- root typecheck: pass (12 tasks)
- root unit: pass (10 tasks; API 138, Admin 128, contracts 79,
  database 22, config 10, UI 1)
- root build: pass (6 tasks)
- focused template-readiness unit: pass (2 tests)
- Admin E2E command: pass (36 files, 128 tests)
- database schema format/generate/build: pass
- fresh migration chain: pass (all 29 migrations on disposable PostgreSQL)
- focused notification integration: pass (1 file, 5 tests)
- full API integration: pass (33 files, 211 tests, disposable PostgreSQL and Redis)
- API E2E: pass (1 file, 6 tests)
- database integration: pass (3 files, 13 tests)
- changed-file diff validation: pass (`git diff --check`)
- production database/Meta/handset: not modified or tested

### Argon2id Windows application-control compatibility — 2026-09-22

- root cause: Windows Code Integrity events 3033/3077 rejected the unsigned
  native `argon2.glibc.node` addon under the enforced enterprise signing policy
- focused password-hasher unit tests: pass (4 tests, including PHC compatibility)
- API lint: pass
- API typecheck: pass
- API build: pass
- direct WebAssembly Argon2id load/hash/verify smoke on the affected Windows host: pass
- optional WhatsApp signing-secret fallback regression: pass
- API unit: pass (36 files, 136 tests)
- local runtime: Admin HTTP 200, API liveness HTTP 200, API readiness HTTP 200
- local infrastructure: PostgreSQL and Redis healthy; all 28 migrations applied
- local limitation: the newly configured encryption key does not decrypt the two
  pre-existing WhatsApp connection rows; restore the prior key or reconnect them

### Platform Owner mail/onboarding reliability — 2026-09-19

- branch: `codex/platform-owner-mail-fix`, based on the existing UI remediation
  commit `9b7bd67`
- implementation: persisted invitation delivery status/attempt metadata,
  sanitized provider failure classification, clinic-preserving failure path,
  Platform-Owner-only audited retry, 60-second duplicate-send suppression, and
  responsive Platform Owner status/retry UI
- contracts/database/API/Admin typecheck: pass
- focused unit: pass (contracts 6, API mail 4, Admin Platform workspace 3)
- Admin shell regression: pass (checking-to-ready hook-order transition), with
  Admin lint, typecheck, and production build passing
- focused integration: authored for success, failure preservation, retry,
  status projection, audit, and authorization; not run locally because the
  configured database is the non-test clinic database and Docker is unavailable
- production/local clinic database: not modified

### UI and Accessibility Remediation & Platform Owner Workspaces — 2026-09-18

- branch: `feat/ui-accessibility-audit-remediation`
- implementation: UI-01 through UI-12 audit remediations, accessible `ModalSurface` with ARIA labels/Esc/focus trap, semantic patient tables with keyboard action buttons, global WCAG-compliant `:focus-visible` styling, form field error associations, Indian localization default (`en-IN`) with 12h time/INR formatting, lazy-loaded workspaces via `next/dynamic`, 44px mobile touch targets, horizontal navigation scroll masks, accessible `ConfirmDialog` replacing `window.confirm()`, and history-enabled URL view synchronization (`?view=`). Platform Owner navigation and permissions repaired: Platform Owner access allowed for Clinics/Plans/Billing, topbar copy dynamically updated to "Platform administration", clinic trapping fixed when switching to Plans/Billing, slide-over drawer UX with capability categorization and group toggles for Plans, and dedicated offline payment drawer for Billing.
- lint: pass (0 errors, 0 warnings with `--max-warnings=0`)
- typecheck: pass (0 errors with `tsc --noEmit` across all workspace packages)
- unit & integration: pass (36 test files, 126 tests in Admin; 10/10 tasks successful in monorepo test suite)
- build: pass (Turbopack production compilation clean in 598ms)
- e2e: pass (126 Admin view/accessibility/lifecycle checks pass)
- isolation & security: zero client-trusted clinic IDs, platform-scoped permissions verified, no hardcoded sample/mock data
- production/local clinic database: not modified

### SAAS-013 final workspaces — 2026-09-15

- branch: `codex/saas-013-final-workspaces-20260915`, stacked on SAAS-012
- implementation: five-area Doctor workspace, linked-Doctor queue ownership checks inside locked transitions, Doctor-scoped schedule/leave editing, patient summaries derived from own appointments, unsaved availability protection, and focused staff permission-editor acceptance
- lint and typecheck: pass for all six workspace packages
- unit: pass (364 tests: API 132, Admin 121, contracts 78, database 22, config 10, UI 1)
- build: pass for all six workspace packages, including the Admin production build
- focused coverage: Doctor workspace navigation, own appointment/patient projection, no client-selected Doctor ID, Doctor-scoped queue routes, linked-Doctor queue denial, own availability routes, and permission grants without Doctor role changes
- integration/E2E/migrations/containers/readiness: pass in hosted CI
- hosted CI: pass on implementation commit `633139a`, run `34963479042`
- production/local clinic database: not modified

### SAAS-012 Clinic lifecycle management — 2026-09-14

- branch: `codex/saas-012-clinic-lifecycle-20260914`, stacked on SAAS-011
- implementation: shared status contracts, Platform-Owner-only lifecycle endpoint, locked/idempotent transition service, tenant audit, unchanged subscription and operational data, Admin status display/actions, and disabled workspace entry for non-active clinics
- lint and typecheck: pass for all six workspace packages
- unit: pass (362 tests: API 132, Admin 119, contracts 78, database 22, config 10, UI 1)
- build: pass for all six workspace packages, including the Admin production build
- focused coverage: lifecycle contract validation, Platform Owner authorization, suspension/reactivation access boundary, unchanged subscription, transition audit, confirmation UI, non-active workspace denial, permission ordering, and stable entitlement errors
- changed-file formatting and `git diff --check`: pass; repository-wide Windows format check continues to report inherited line-ending differences in untouched files
- hosted exact-head CI: pass on commit `8f17bc1`, run `34937213951`
- hosted migration, database/API integration, E2E, production build, API readiness, non-root migration image, API/worker image, and Admin image gates: pass
- production/local clinic database: not modified

### SAAS-011 Platform billing management UI — 2026-09-14

- branch: `codex/saas-011-platform-billing-ui-20260914`, stacked on SAAS-010
- implementation: Platform Owner Billing navigation, clinic subscription assignment/update, lifecycle status, commercial terms, staff quota overrides and over-limit visibility, immutable offline payment recording, payment history, locked payment currency invariants, and unsaved-change protection
- focused Admin tests: subscription display/usage/payment history, default subscription creation, explicit lifecycle update/dirty state, and linked offline payment recording
- release validation: focused formatting, Admin lint/typecheck/tests/build are run by the SAAS-011 completion gate; full repository CI remains deferred
- production/local clinic database: not modified

### SAAS-010 Platform plan management UI — 2026-09-14

- branch: `codex/saas-010-platform-plan-ui-20260914`, stacked on SAAS-009
- implementation: Platform Owner Plans navigation, active/archived catalog, create/edit commercial settings, feature selection, archive confirmation, contextual currency help, and unsaved-change protection
- focused Admin test: pass for load, dirty-state, create, edit, and archive flows
- full repository CI: deferred by request; current stacked parent has an API lint blocker to repair before release validation
- production/local clinic database: not modified

### SAAS-005 Doctor identity and own scope — 2026-09-13

- branch: `codex/saas-005-doctor-user-link-20260913`
- lint and typecheck: pass for all six workspace packages
- unit: pass (317 tests: API 111, Admin 109, contracts 64, database 22, config 10, UI 1)
- build: pass for all six workspace packages, including the Admin production build
- fresh migration chain: pass (all 25 migrations on disposable PostgreSQL `clinic_saas_005_test`)
- integration: pass (199 API tests and 13 database tests) through the full regression suites, with Redis live-events enabled
- e2e: pass (6 API checks and 109 Admin checks)
- coverage: atomic profile/login/membership linking, active/unlinked profile enforcement, duplicate login and link conflicts, immutable linked Doctor role, forced first-login change, same-clinic Doctor resolution, cross-tenant denial, client Doctor-ID override rejection, unlinked membership denial, own appointments, and own schedule mutation
- production/local clinic database: not modified

### SAAS-004 staff password lifecycle — 2026-09-13

- branch: `codex/saas-004-staff-password-lifecycle-20260913`
- lint and typecheck: pass for all six workspace packages
- unit: pass (314 tests: API 111, Admin 107, contracts 63, database 22, config 10, UI 1)
- build: pass for all six workspace packages, including the Admin production build
- fresh migration chain: pass (all 25 migrations on disposable PostgreSQL `clinic_saas_004_verify_test`)
- integration: pass (196 API tests and 13 database tests) through the full regression suites
- e2e: pass (6 API checks and 107 Admin checks)
- coverage: receptionist and doctor login IDs, disabled-staff denial, required-password access gating, different-password enforcement, current-session preservation after change, Owner-only reset, all-session revocation, tenant isolation, shared-identity protection, and secret-free audit events
- production/local clinic database: not modified

### SAAS-003 Clinic Owner password recovery — 2026-09-13

- branch: `codex/saas-003-password-reset-20260913`
- lint and typecheck: pass for all six workspace packages
- unit: pass (311 tests: API 111, Admin 105, contracts 62, database 22, config 10, UI 1)
- build: pass for all six workspace packages, including the Admin production build
- fresh migration chain: pass (all 25 migrations on disposable PostgreSQL databases)
- integration: pass for the finalized auth suite (8 tests), including concurrent issuance; the preceding full regression sweep passed 191 API tests and 13 database tests before that last test-only addition
- e2e: pass (6 API checks and 105 Admin checks)
- coverage: generic known/unknown response, normalized email lookup, hash-only storage, expiry, serialized resend invalidation, one-use reset, old-password rejection, all-session revocation, new-password login, and tenant-scoped audit
- note: a later repeat of the full API sweep passed the other 184 tests but its auth-suite setup exceeded the Windows 10-second hook limit after host inactivity; setup now has the repository's 20-second integration timeout and failure-safe cleanup, while the finalized auth suite passes independently
- production/local clinic database: not modified

### SAAS-002 owner activation — 2026-09-13

- branch: `codex/saas-roles-billing-foundation-20260913`
- lint and typecheck: pass for all six workspace packages
- unit: pass (307 tests: API 110, Admin 103, contracts 61, database 22, config 10, UI 1)
- build: pass for all six workspace packages, including the Admin production build
- fresh migration chain: pass (all 25 migrations on disposable `clinic_saas_002_test`)
- legacy migration upgrade: pass from the first 24 migrations with an existing active owner; verification was backfilled, the password hash was preserved, and a passwordless pending owner could be inserted after upgrade
- integration: pass (190 API tests and 13 database tests) through the full regression sweep and focused repaired-fixture reruns on disposable `_test` databases
- e2e: pass (6 API checks and 103 Admin checks)
- coverage: Platform Owner login, pending owner denial, expired/single-use activation, generic resend, owner activation/login, staff login ID normalization, and existing platform/tenant access boundaries
- production/local clinic database: not modified

### SAAS-001 database foundation — 2026-09-13

- branch: `codex/saas-roles-billing-foundation-20260913`, created from `main` at `6750dae`
- Prisma format/validate/generate: pass
- lint: pass (all six workspace packages)
- typecheck: pass (all six workspace packages, including integration sources)
- unit: pass (302 tests: API 108, Admin 103, contracts 59, database 22, config 9, UI 1)
- build: pass (all six workspace packages, including the Admin production build)
- fresh migration chain: pass (all 24 migrations on disposable `clinic_saas_foundation_test`)
- integration: pass (188 API tests and 13 database tests) on disposable `clinic_saas_release_test`
- focused foundation coverage: global login-ID uniqueness, doctor and permission tenant isolation, subscription/payment tenant isolation, activation-token digest storage, historical payment amount preservation, and fail-closed interim Doctor permissions
- changed-file format and `git diff --check`: pass; the repository-wide Windows format check continues to report the pre-existing CRLF differences in untouched files
- e2e: not applicable (additive persistence/contracts only; existing auth and operational API integration suites pass)
- production database: not modified

### 2026-09-12 reliability hardening

- audited base: `main` at `b5cbf608f38a4aa70163ec06fe0f413340a4e77c`
- typecheck: pass (all six workspace packages)
- lint: pass (all six workspace packages)
- unit: pass (294 tests: API 107, Admin 103, contracts 58, database 16, config 9, UI 1)
- build: pass (all six workspace packages, including the Admin production build)
- focused Admin action test: pass (10 cases)
- Prisma generation and database schema unit checks: pass
- `git diff --check`: pass
- hosted exact-head CI: pass, run `34682298415` on commit `9e621dd358f7764d9410dd63a688a35b3a8d550e`
- integration/E2E/migrations: pass in hosted CI with isolated PostgreSQL and Redis
- production API/worker/Admin builds, readiness smoke, migration container, Compose, and Nginx gates: pass in hosted CI
- format: pass in hosted CI; the local Windows checkout reports CRLF differences in untouched files
- branch protection: blocked by GitHub plan (authenticated API HTTP 403); required check `validate` confirmed
- production/Meta/mobile acceptance: not performed

### Unified Appointments workspace candidate — 2026-09-10

- branch: `agent/appointments-unified-20260910`, created from `main` at `bd392cb7eeb6073f6768bf6899fecee20db18ed3`
- scope: Admin Appointments presentation/client-state safety only; backend appointment, availability, token allocation, queue transition, concurrency, tenancy, RBAC, reminder, and patient-link contracts remain authoritative
- behavior: all clinics use one appointments workspace; a sole active doctor is auto-focused, multi-doctor clinics get explicit work-area controls, TOKEN_QUEUE doctors expose live queue operations inside the same workspace, and TIME_SLOT doctors retain day/week/upcoming scheduling and standard appointment actions
- safety: generic complete/no-show actions are hidden for token-queue appointments, waiting-token cancellation remains available, current-token progression stays on queue endpoints, queue actions refresh the appointment list, clinic changes clear stale data, and stale pagination responses cannot append into a new clinic/filter context
- regression coverage: focused-doctor selection with historical inactive doctors, multi-doctor fallback, booking-mode labels, standard-vs-token action safety, cancellation boundaries, and queue operational status are covered by `appointments-unified-runtime.spec.ts`
- validation requirement: exact-head repository CI must pass formatting, lint, typecheck, unit, dependency audit, migrations, integration, E2E, production build, API readiness smoke, non-root migration image, and Admin image gates before merge
- production deployment: not performed

### Inbox workspace refresh candidate — 2026-09-10

- branch: `agent/inbox-v4-rebuild-20260910`, created from `main` at `87b79b84cb7111567061791739c53e0c5a824202`
- scope: Admin Inbox presentation and client-state safety only; existing backend authorization, conversation state transitions, tenant scoping, live-event transport, assignment, message sending, and WhatsApp template/window enforcement remain authoritative
- regression coverage: selected-conversation preservation and template-readiness failure behavior are covered in the Inbox runtime tests; clinic switching remounts the workspace so conversation, draft, filter, pagination, and in-flight UI state cannot carry between clinics
- validation requirement: run the repository's hosted exact-head CI before merge, including formatting, lint, typecheck, unit, dependency audit, migrations, integration, E2E, production build, API readiness smoke, non-root migration image, and Admin image gates
- production deployment: not performed

### Synchronized main candidate — 2026-09-08

- migrations: pass (all 22 migrations on a clean disposable PostgreSQL database)
- format: pass
- lint: pass (all 6 packages)
- typecheck: pass (all 6 packages)
- unit: pass (283 tests: API 107, Admin 92, contracts 58, database 16, config 9, UI 1)
- integration: pass (181 API tests and 12 database tests)
- e2e: pass (6 API checks and 92 Admin unit/view/browser checks)
- build: pass (all 6 packages, including the Admin production build and static `/a` portal route)
- dependency audit: pass (0 known production vulnerabilities at the high threshold)
- local and production compose contracts: pass
- production Nginx syntax: pass
- production images: pass (API/worker, non-root migration, and Admin)
- production API image readiness: pass at `/health/ready`
- production/local clinic database: not modified; verification used only `clinic_wp_pt_main_sync_test`

The results below predate this repair; current counts, environments and limitations are recorded in [the September 5 Issues 6–8 verification](ISSUES_6_8_VERIFICATION_2026-09-05.md).

- format: pass
- lint: pass (all 6 packages)
- typecheck: pass (all 6 packages)
- unit: pass (246 tests: API 102, contracts 47, database 16, Admin 73, UI 1, config 7)
- integration: pass (159 API tests and 4 database tests)
- e2e: pass (6 Redis-backed API checks and 73 Admin checks)
- build: pass (all 6 packages, including the Admin production build)
- dependency audit: pass (0 known production vulnerabilities at the high threshold)
- local compose contract: pass
- production compose contract: pass with safe local-only values
- fresh migrations: pass (all 19 migrations on a disposable PostgreSQL database)
- API/worker production image: pass
- Admin production image: pass
- migration production image: pass as non-root UID 100; all 19 migrations applied to a fresh disposable PostgreSQL database
- production API image readiness smoke: pass at `/health/ready`
- latest `origin/main` review: pass; fetched `8bd76a4`, whose tree is identical to the already-merged feature baseline (the branch differs only by the merge commit ancestry plus subsequent feature work)
- diff validation: pass (`git diff --check`)

## Next

- FB-ACCEPTANCE-022 — complete native frontend commissioning and same-site HTTPS
  browser/API acceptance, then approved cloud indexes/IAM/secrets/schedulers,
  imported-data and real provider acceptance. Local Node24 runtime and browser
  fixture journeys pass under FB-TEST-022A. All 153 retained API routes and success statuses are implemented;
  permanent removal, metrics and completed template contracts are locally verified
  under ADR081–083. Preserve PostgreSQL and use the current generated parity report
  to detect later drift. Cloud deployment is separate from this code checkpoint.

- S01-G1 — obtain real-cloud IAM, contention/cost and full identity/portal parity
  evidence after local native modules are complete. The three earlier emulator
  contention failures are fixed locally; the native-backend objective supersedes
  the historical managed-PostgreSQL-only recommendation (ADR025).

- Review the [MUI before/after gallery](redesign/mui-refinement/README.md);
  independent design/device review and hosted release checks remain separate.

- Repeat disposable persistence and browser verification when later changes
  require it. The complete PostgreSQL suite, its permission-audit test subset,
  all 32 migrations and current browser journeys were exercised by FB-TEST-022A.

- UI-REDESIGN-P15 — obtain hosted exact-head CI, physical Android/iPhone and
  staging product sign-off, then exercise and record the staged rollback.

- Merge the validated stacked SaaS branch chain through SAAS-013 into `main` through the repository review process.
- Run the WP-PT-013 live checklist in `docs/pilot/patient-portal-token-queue.md` and record secret-free evidence in `docs/pilot/patient-portal-token-queue-evidence-template.md`.
- Perform a controlled production deployment only after exact-head CI and the real external WhatsApp acceptance checklist pass.
