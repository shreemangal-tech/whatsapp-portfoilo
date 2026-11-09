# Deterministic WhatsApp Booking Flow

WP-016 implements appointment booking without AI or mock data. Every prompt is derived from the active clinic's PostgreSQL records, and every interaction is processed within the inbound webhook transaction.

## Flow

1. `BOOK_SERVICE` lists active clinic services plus a no-specific-service option.
2. `BOOK_DOCTOR` lists active doctors assigned to the selected service plus an any-available-doctor option.
3. `BOOK_DATE` lists clinic-local dates within the configured booking horizon, capped at 10 dates per prompt so the interactive list remains within Meta's provider limit.
4. `BOOK_SLOT` uses the existing availability engine against schedules, breaks, exceptions, lead time, horizon, and blocking appointments. Any-doctor results are merged and sorted by earliest start and doctor name.
5. `BOOK_CONFIRM` shows the real service, doctor, clinic-local date, and clinic-local time.
6. Confirmation creates a `CONFIRMED` appointment with source `WHATSAPP_BOT`, a `PATIENT` appointment event, no fabricated staff user, and the normal booking reference.

The appointment service repeats its transactional slot validation under the doctor/day advisory lock at confirmation. If another patient claims the displayed time first, no appointment is created for the losing patient; the conversation returns to live replacement slots or date selection.

## Trust boundary

Interaction tokens are signed and bound to the clinic and conversation, but the flow still re-queries every service and doctor using both its ID and clinic ID. Doctor/service assignments, active flags, date horizon, and selected slots are revalidated server-side. A correctly signed ID belonging to another clinic is treated as an invalid selection.

## Persistence and dispatch

The inbound message, versioned bot context, next state, and bot outbound message are committed together. Only after commit is the stable outbound message UUID handed to BullMQ. A temporary queue failure leaves the staged message `QUEUED + NOT_STARTED` with `OUTBOUND_QUEUE_UNAVAILABLE`; the worker dispatcher recovers it from PostgreSQL at startup and every 30 seconds.

Reminder creation is intentionally completed in WP-021, where booking, rescheduling, and cancellation share one durable reminder policy and idempotent job lifecycle.
