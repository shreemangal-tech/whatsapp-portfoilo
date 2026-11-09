# Native patient appointment plans

ADR053 adds internal patient booking, time-slot move, cancellation and queue
allocation plans for the deterministic WhatsApp workflow. PostgreSQL remains
available. Existing staff/Doctor routes retain their authorization and responses.
No public patient endpoint or OpenAPI operation is added by this package.

`FirebasePatientAppointmentPlans` derives the patient from a pending input backed
by a processed, signature-verified inbound webhook and its persisted PATIENT
message. It checks the current clinic, appointment/WhatsApp/automation features,
BOT mode, active matching patient, connection claims/readiness and messaging
window inside the same conditional transaction. Queue booking additionally
requires the token-queue feature. Callers cannot supply a patient or staff actor.

The plans reuse the existing fresh scheduling/overlap checks, scoped references,
queue counters, appointment state machine and reminder policy. A patient booking
requires the quoted currency, duration and fee to match the current terms.
Appointments use WHATSAPP_BOT with no staff creator; events and audit snapshots
attribute the action to PATIENT and preserve patient/input identifiers. Moves and
cancellations require ownership and a future original appointment start time.
Patient actors cannot complete or mark appointments absent. Cancellation also
cancels a linked queue entry and pending reminders.

All plans complete their reads before exposing `apply()`. The workflow caller must
prepare the domain action and reply before applying either, and commit its state,
domain writes, reminders, source completion and durable reply together. A failed
transaction leaves the input available and commits none of these writes. A
processed input cannot be used to prepare another action.

These primitives do not interpret patient text or prove confirmation intent.
The ordered workflow consumer must validate the current signed action and stored
confirmation state before calling them, serialize input processing, and handle
stale terms/capacity by asking for current confirmation. It must select at most
one domain action for an input. Internal [queue-session move plans](NATIVE_PATIENT_QUEUE_MOVES.md)
are now locally verified under ADR054. That consumer, SYSTEM notifications/reminder
delivery, patient portal, remaining backend APIs,
frontend integration and cloud acceptance remain required for the full goal.

## Verification

`patient-appointment-plans.integration.ts` exercises real signed webhook intake,
projection and transactional domain/reply composition with Auth/Firestore
emulators. It covers patient attribution without staff authority, quote changes,
strict input rejection, rollback, competing patients and duplicate-source races,
takeover during commit, inactive clinics, tenant/patient isolation, move/cancel
reminders, original-start cutoff and queue allocation/cancellation.

Affected patient/appointment/Doctor/queue/BOT integration passes 79/79 (244.11s),
including 15 patient cases and the existing 100-request appointment and token
allocation races. Workspace build 12/12, lint 20/20, strict typecheck 24/24,
native units 44/44 and retained API units 155/155 pass. Actual Functions runtime
regression passes the affected staff/Doctor appointment and queue HTTP journeys
and prior webhook/template/outbound triggers with live provider disabled. Local
runtime uses the host's Node 26; deployment target Node 24/cloud acceptance is
still pending. Browser E2E is not applicable to internal plans with no new public
flow; full patient workflow acceptance remains required after its implementation.
