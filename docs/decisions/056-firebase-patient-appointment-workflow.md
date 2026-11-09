# ADR 056 — Native patient appointment conversation

Status: Accepted; internal appointment conversation locally verified. Complete consumer pending.

Extend the internal ordered workflow with real patient-scoped upcoming appointment
listing, detail/actions, explicit cancellation confirmation and time-slot/queue
reschedule selection and confirmation. Preserve PostgreSQL and all existing
appointment/reminder/queue domain plans. No new public HTTP endpoint or production
workflow trigger is enabled by this package.

Share prompt construction/pagination with booking. A coordinator dispatches the
signed current action/state; only implemented root actions are offered. Patient
identity comes from verified inbound context. Every appointment read and mutation
is checked against that patient and clinic. Lists use real scoped data and page
within provider limits. The original appointment start cutoff and state/queue
eligibility rules remain enforced by the domain kernel.

Bind the selected appointment snapshot fingerprint to the signed workflow state.
If the appointment changes after presentation, show fresh details and require a
new explicit action instead of cancelling/moving a changed appointment. Recheck
reschedule duration/quoted appointment fee/currency and destination capacity at
confirmation; preserve the existing appointment fee. Domain writes, reminder and
queue changes, state, input completion and reply remain one conditional commit.

Appointment-link/portal grant delivery requires real SYSTEM notification intents
and is still pending. Do not create a fake portal link. Information, handoff,
consumer signing setup/trigger/retry/recovery registration, notifications, portal,
remaining APIs/UI and full cloud acceptance remain part of the full backend goal.

Local evidence: initial appointment integration 15/15 (146.03s); final appointment
and retained booking workflow regression 35/35 (250.17s), including 17 appointment
cases and all 18 booking cases. Workspace build 12/12, lint 20/20, typecheck 24/24,
native units 53/53 and retained API units 155/155 pass. No new HTTP operation or
exported Functions trigger is enabled. Full runtime/browser acceptance of the
complete consumer remains pending.
