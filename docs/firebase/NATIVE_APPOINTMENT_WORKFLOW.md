# Internal patient appointment conversation

ADR056 extends the internal ordered executor with a booking/appointment coordinator.
Its root offers implemented booking and My appointments actions. PostgreSQL stays
available. Information is added under ADR057; see
[information conversation scope](NATIVE_INFORMATION_WORKFLOW.md). ADR058 adds
[patient handoff](NATIVE_PATIENT_HANDOFF.md). Real portal links and appointment/reminder SYSTEM notifications, signing
setup, retries/recovery and production trigger registration remain required. No
public endpoint or active production consumer is enabled here.

## Patient reads and current confirmation

The patient and clinic come from the verified inbound source, with current BOT,
connection/window and plan checks in the same transaction. Upcoming appointment
queries are patient scoped, use real rows and signed forward/back cursors, and
stay inside provider row limits. Every selected record is checked again for that
patient and clinic. The original start cutoff, appointment state and queue entry
rules remain authoritative in the existing mutation plans.

The flow displays actual appointment/reference/doctor/timezone/queue information,
then requires a current signed cancellation or reschedule confirmation. Shared
prompt code owns menu revision replacement, signatures, Unicode bounds and
pagination. A fingerprint of the selected appointment's domain fields and queue
presentation is stored in private workflow state and bound into the menu HMAC.
Changes after review require fresh details/actions before any mutation; a change
racing the commit is caught by the conditional read versions and fresh retry.
This new binding invalidates older internal menu grants, which require a menu
restart; no public consumer using those grants was deployed.

Time-slot moves and moves to another queue session use current availability and
keep appointment/reference/entry identity and the existing appointment fee. A
changed current duration requires another explicit confirmation. Occupied/closed
destinations, stale state, started appointments and called queue entries cannot
be moved from an earlier review. Queue entitlement is checked before offering
queue rescheduling; cancellation of an existing owned appointment uses the
existing appointment entitlement rule.

Appointment, reminder/entry/counter, event/audit, workflow state, source completion
and durable reply writes commit together. A failed transaction leaves the old
appointment/reminders and input intact. No provider call runs inside that commit.
An appointment link is not offered until real portal-grant/notification delivery
exists; no sample or placeholder link is generated.

## Verification

The initial real signed-inbound appointment integration passes 15/15 (146.03s).
It covers slot/queue cancellation and move, current snapshot and duration review,
occupied capacity, called queue state, keeping an appointment, tenant/patient
isolation including a corrupted internal state, duplicate execution, crash rollback,
unexpired-token start cutoff and real cursor pagination.

Final appointment + retained booking workflow integration passes 35/35 (250.17s),
including 17 appointment cases and all 18 booking cases. It additionally proves a
staff move racing cancellation's final commit and queue entitlement removal while
preserving an owned cancellation. Workspace build 12/12, lint 20/20, strict
typecheck 24/24, native units 53/53 and retained API units 155/155 pass. Native grant
units include the selected snapshot fingerprint binding.

Composite indexes for forward/reverse patient/status/start-time ordering are
included for deployment. Existing exported HTTP/Firestore handlers are unchanged;
no new trigger runtime or browser E2E claim is made for this internal coordinator.
Cloud index/IAM/performance and complete public-flow acceptance remain pending.
