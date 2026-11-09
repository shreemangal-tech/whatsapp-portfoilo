# Appointment reminder engine

WP-021 adds durable, tenant-scoped reminders without putting appointment state in Redis. PostgreSQL `reminder_records` are the source of truth; BullMQ contains only clinic and reminder UUIDs.

## Policy and lifecycle

Clinics enable reminders through their profile settings. The 24-hour reminder defaults on, while the optional 2-hour reminder defaults off. Appointment creation and confirmation calculate applicable future reminders. Rescheduling cancels scheduled records for the old time and creates records for the new time. Cancellation, completion, and no-show transitions cancel all still-scheduled reminders. These changes occur inside the appointment transaction.

Changing clinic reminder settings resynchronizes every future confirmed appointment in the same settings transaction. A unique constraint on appointment, reminder type, and scheduled instant prevents duplicate records.

## Durable scheduling

`ReminderReconciler` runs at startup and every 30 seconds when queue workers are enabled. It rebuilds delayed `appointment-reminders` jobs from all `SCHEDULED` PostgreSQL records and removes jobs for recently updated `CANCELLED` records. Each BullMQ job uses the reminder UUID as its stable job ID, so reconciliation and process restarts are idempotent. Queue outages leave the record scheduled with `REMINDER_QUEUE_UNAVAILABLE`; a later reconciliation clears that error after successful enqueue.

The queue uses eight attempts with exponential backoff. Redis loss cannot erase reminder intent because the next reconciliation reconstructs it from PostgreSQL.

## Sending and safety checks

Immediately before staging a send, the worker takes a PostgreSQL advisory lock and reloads the reminder inside its clinic scope. It sends only when the record remains `SCHEDULED`, the appointment remains `CONFIRMED`, and the appointment is still in the future. Stale, cancelled, or terminal appointments become no-ops.

Reminders always use an active Meta template with purpose `APPOINTMENT_REMINDER` and approval state `APPROVED`; free-form text is never used outside the customer-service window. The configured provider template name and language are loaded from the clinic's template record rather than hardcoded. Body placeholders use an explicit ordered mapping to patient name, appointment local date/time, doctor name, clinic name, or booking reference. The worker validates placeholder continuity and mapping count before staging a send; invalid configuration becomes a visible `REMINDER_TEMPLATE_MAPPING_INVALID` failure.

The reminder links to its persisted outbound message before dispatch. Reprocessing reuses that message, and the outbound message UUID remains the stable outbound job ID. Provider success stores the provider message ID and marks the reminder `SENT`. Permanent provider, credential, connection, or template failures mark it `FAILED` with a stable non-sensitive code. Transient provider and queue failures retain retryable state. Delivery-status webhooks continue updating the linked reminder, including failures reported after initial acceptance.

## Verification

Integration coverage uses PostgreSQL and recording queue/provider adapters to verify appointment create/reschedule/cancel synchronization, clinic reminder settings, restart reconciliation, idempotent staging and provider dispatch, template-only sending, persisted permanent failures, and cross-tenant rejection.
