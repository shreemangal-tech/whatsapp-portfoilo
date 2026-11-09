# ADR 063 — Native portal reschedule options and prepared moves

Status: Accepted; rescheduling locally verified.

Preserve PostgreSQL. Extend ADR062's prepared-action implementation to share
session/grant/verified-challenge authority, intent snapshots and idempotency across
cancellation and rescheduling. Action and target are part of each persisted intent;
a key reused for another action/intent must conflict. Patient provenance continues
to identify the actual portal session.

Options derive doctor, patient, service and booking mode from the current portal
appointment. Use native capacity with that appointment excluded, current clinic
timezone and deterministic queue-session materialization. Options are advisory;
they do not reserve capacity or authorize a move.

Prepare requires fresh OTP step-up, validates a same-mode target through the actual
domain plan without applying it, and captures both source state and target timing/
quoted terms. Commit repeats current authority, source and target checks and a
fresh transactional overlap/allocation check. Use the existing slot and patient
queue move kernels so appointment, queue, reminders, audit, intent and replay result
commit together. Conflicts preserve the original appointment and reminder state.

Portal rescheduling is limited to future CONFIRMED appointments because the
retained mutation response contract can report only CONFIRMED for a move. The
domain kernel preserves an existing HELD status; advertising a confirmed result
for such a move would be inaccurate. HELD cancellation remains supported. This
restriction applies to the new portal routes only, not staff/domain behavior.

No doctor/service switching, browser clinic/patient selection, new booking feature,
notification delivery or production rollout is introduced by this module.

Affected Auth/Firestore integration passes 59/59 across four suites (218.29s),
including all 14 new rescheduling cases and retained cancellation/read/patient
queue moves. Native build/lint/typecheck and units 63/63 pass. Actual exported
Functions runtime options and unverified cancel/reschedule guards plus prior
journeys pass with live provider disabled. Successful OTP and mutation HTTP paths
are covered by injected-transport emulator integration. Browser, Node 24 cloud,
scheduled recovery and real Meta delivery acceptance remain pending.
