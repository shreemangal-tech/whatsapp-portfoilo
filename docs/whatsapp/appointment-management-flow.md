# WhatsApp Appointment Management

WP-017 adds deterministic patient-owned lookup, rescheduling, and cancellation to the conversation state machine.

## Ownership boundary

The patient is derived from the inbound conversation created from the WhatsApp E.164 number. Upcoming appointment queries always include all of:

- the resolved clinic ID;
- the conversation's patient ID;
- an upcoming start time;
- an active `HELD` or `CONFIRMED` status.

Interactive appointment IDs are signed and conversation-bound, then revalidated with the same clinic/patient filters. The appointment mutation service independently repeats patient ownership checks after locking the appointment row. An appointment owned by another patient returns the same not-found domain error and cannot be rescheduled or cancelled.

## Rescheduling

The patient selects an owned appointment, a clinic-local date within the booking horizon, and a live slot for the appointment's existing doctor and service. Confirmation runs the normal doctor/day advisory lock and fresh slot validation in the same transaction as conversation state and the bot response.

If the displayed target is claimed first, the original appointment remains unchanged and the patient receives current replacement slots or returns to date selection. A successful mutation appends `APPOINTMENT_RESCHEDULED` with actor type `PATIENT` and retains the booking reference.

## Cancellation

Cancellation requires an explicit confirmation action. The transaction locks and rechecks the owned appointment, applies the existing lifecycle transition rules, records the cancellation timestamp and WhatsApp-patient reason, and appends `APPOINTMENT_CANCELLED` with actor type `PATIENT`.

Reminder job invalidation and recreation are completed centrally in WP-021 so admin and WhatsApp lifecycle changes share one idempotent policy.
