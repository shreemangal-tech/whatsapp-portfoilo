# Native patient queue-session moves

ADR054 extends the internal verified-patient appointment plans with
`prepareQueueMove`. No new HTTP operation is added. The ordered workflow and
patient portal must establish their own real confirmation/session authority
before invoking domain plans; this package does not enable either public flow.
PostgreSQL is preserved.

The patient is derived from the pending signature-verified inbound message under
ADR052/053. Current clinic, appointment/queue/WhatsApp/automation entitlements,
BOT mode, active patient, connection and window checks remain in the committing
conditional transaction. Input accepts only an appointment ID and target session
ID; clients cannot choose the patient or actor.

A move requires a future original appointment, a WAITING entry and a different
OPEN session of the same doctor. The target must still match the current derived
schedule and have fresh capacity under the active catalog. Counter overflow,
duplicate tokens, inconsistent references, revoked authority and cross-clinic
resources fail closed. Called, cancelled and terminal entries cannot move.

The patient keeps the appointment ID, booking reference, queue entry ID, creator,
source and quoted currency/fee. The entry moves to the next monotonic target
token; the original counter is retained. The appointment's denormalized session
ID, start/end and timezone move with it. Existing appointment event/audit and
reminder rules apply, with PATIENT/source attribution and reminder timing anchored
to the target session start. Booking and rescheduling share the same target
capacity/allocation checks.

All reads finish before `apply()`. The caller prepares domain and reply plans,
then atomically applies the appointment, entry, target counter, event/audits,
reminders, source completion and durable reply with workflow state. An aborted
transaction preserves the old booking and consumes neither input nor token.

## Verification

Final queue-move integration passes 16/16 (48.09s). The cases cover preserved
identity/fee/counters, reminder anchors, clinic timezone, same/current/cancelled/
foreign/other-doctor targets, stale/closed/full sessions, inactive doctor and plan,
original-start cutoff, strict input, counter inconsistency, rollback, competing
patient moves, a move racing a staff allocation and takeover during commit.

The expanded run passes all 79 existing affected patient/staff/Doctor/queue/BOT
tests, including the 100-request booking and token allocation stress cases. That
run was 94/95 overall: the only failure was a new test expecting the wrong denial
code for an unassigned plan. The final 16-case repeat above corrects that assertion;
no production rule or concurrency assertion changed. An earlier focused run was
26/27 because its reminder assertion used `dueAt` rather than `scheduledFor`.

Workspace build 12/12, lint 20/20, strict typecheck 24/24, native units 44/44 and
retained API units 155/155 pass. Actual Functions runtime regression passes the
affected staff/Doctor appointment/queue HTTP journeys and prior webhook/template/
outbound triggers with live provider disabled. Local host Node 26 is used; deployed
Node 24/cloud verification remains pending. Browser E2E does not apply to internal
plans with no new public flow. No full-suite completion claim is made.

The full consumer, signed confirmation state, portal grants/queue status, SYSTEM
notifications, remaining APIs/UI and cloud acceptance remain pending for the
complete fresh Firebase backend.
