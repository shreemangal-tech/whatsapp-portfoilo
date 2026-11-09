# Scheduled reminder delivery

The native reminder dispatcher uses the same durable appointment-notification
and outbound jobs as confirmations. PostgreSQL and its worker remain preserved.
Only the selected backend should have live provider credentials and scheduling.

## Scheduling and authority

Appointment lifecycle and reminder-policy reconciliation create UTC reminder
records for the enabled 24-hour and two-hour policies. Queue reminders use the
queue session's start time. The `appointmentReminderDispatch` Scheduler export
runs every minute and scans at most 100 due records. A persistent scan cursor
continues beyond blocked rows before wrapping, so one clinic cannot starve
another. Duplicate invocations stage only one notification for a reminder UUID.

Dispatch and each transport lease validate the stored clinic/appointment/recipient,
current reminder flags, exact original schedule, active plan features, queue
session and approved template. Cancellation/rescheduling invalidates the original
record atomically with the appointment. A pending confirmation or unresolved
send keeps priority over another automatic notification for that appointment.

Reminders require a configured approved UTILITY `APPOINTMENT_REMINDER` template,
including during the messaging window. No template name or clinic content is
hardcoded. Template body parameters must match the current configured mapping,
provider facts and optional blueprint. Reminder mappings follow the retained
appointment-data contract and exclude portal credentials. Reminder delivery
preserves the patient's existing active portal link.

## Failures and recovery

Missing configuration is a visible bounded retry with a stable error code.
Known provider rejection retries the same outbound message. Unknown outcomes
stop automatic sending; matching signed delivery evidence can settle them later.
Reminder status, message reference and provider message ID are persisted alongside
notification settlement. Late acceptance never changes a cancelled reminder back
to scheduled/sent. A re-enabled future policy creates a fresh reminder generation
without reusing an older notification's authority.

When another notification is still pending or has an uncertain provider outcome,
the due reminder records `REMINDER_PRIOR_NOTIFICATION_PENDING` or
`REMINDER_PRIOR_DELIVERY_UNCERTAIN`. Recovery preserves that prior delivery's
authority; the reason is visible rather than leaving unexplained scheduled work.

No new public HTTP API is added. Existing appointment notification status exposes
the latest notification's delivery status and failure code. Administrative
failure/replay API parity is tracked separately in `CURRENT_API_PARITY.md`.

## Commissioning

Deploy the reminders collection-group status/scheduled-time index before enabling
Scheduler. Grant its service account the required invocation and Firestore access.
Verify the one-minute schedule in Node24 cloud runtime and use an approved test
recipient/template for real delivery. Local integration uses injected provider
responses and signed webhook fixtures; it does not send live WhatsApp messages.

Local verification passes under FB-PORTAL-012E2 / ADR068: 68 affected integration
cases across three suites (17 reminder cases), all 17 workspace unit tasks,
native/shared lint/typecheck, all 12 workspace build tasks and exported Functions runtime smoke.
The runtime smoke invokes the actual exported Scheduler handler directly against
emulator persistence; it does not simulate deployed Cloud Scheduler timers.
Final blocker-visibility checks pass 2/2 (11.63s), including a real injected
lost-response path and preservation of pending confirmation authority.
