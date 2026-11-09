# Queue failure recovery

PostgreSQL is the recovery ledger. BullMQ retains failed jobs and uses eight exponential-backoff attempts with jitter. Redis queue state must never be treated as the only evidence that work exists.

## Triage

1. Check `/health/ready` and the failed-work metrics.
2. Inspect `GET /api/v1/operations/failures` as the clinic owner.
3. Resolve the underlying cause first: Redis connectivity, Meta authentication, template approval, invalid provider configuration, or a code/data defect.
4. For `QUEUED + NOT_STARTED` outbound messages, allow the worker dispatcher to recover delivery automatically after Redis returns. Replay only terminal or explicitly reviewed failures through the operations endpoint.
5. Confirm the database record progresses from queued/processing to its terminal success state and the failed gauge decreases.

Replay uses the deterministic database record and an idempotent queue identity. A failed BullMQ job is retried; a completed stale job is replaced. Normal Meta redelivery also replays `RECEIVED` or `FAILED` webhook rows. Outbound messages are different: the worker dispatcher scans PostgreSQL at startup and every 30 seconds for `OUTBOUND + QUEUED + NOT_STARTED`, then enqueues each record using the message ID as the BullMQ job ID. A temporary Redis outage therefore leaves the message pending and visible instead of terminally failed; recovery needs no manual replay. All manual replay requests remain audited.

Do not bulk replay during an active provider outage. Do not manually publish raw jobs to Redis or mark database rows successful. Webhook replay uses the retained normalized event-specific payload; whole provider envelopes are intentionally not retained per event.

Do not replay an outbound message in `SENDING` or `UNCERTAIN` state. Its external result is ambiguous and an automatic resend could duplicate a patient message. A recent `SENDING` row is owned by the BullMQ worker holding the message-ID job lock and must not be changed by a duplicate processor. Only after the configured provider request timeout plus the 30-second worker lock window may the processor conditionally change a still-`SENDING`, provider-ID-null row to `UNCERTAIN`; it still does not resend it. Wait for the correlated Meta status callback or investigate the provider account before taking an explicitly audited manual action.

Reminder recovery rechecks appointment state immediately before send, so cancelled/rescheduled appointments cannot receive obsolete reminders.
