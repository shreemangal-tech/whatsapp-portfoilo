# WhatsApp message lifecycle

PostgreSQL remains authoritative; BullMQ carries only tenant-scoped identifiers.

## Inbound processing

The `whatsapp-inbound` worker loads a webhook event by its event, clinic, and connection IDs and takes a PostgreSQL advisory lock before processing. It validates the stored provider-neutral event, then atomically:

- upserts the patient by clinic and E.164 number;
- preserves the earliest `firstSeenAt` and latest `lastSeenAt` timestamps;
- upserts the conversation by clinic, patient, and clinic phone-number ID;
- creates one inbound message using the provider message ID uniqueness constraint;
- increments unread count only when that message is newly created;
- advances conversation timestamps without allowing late webhooks to move them backward; and
- marks the webhook event processed.

Only normalized event-specific provider data is retained for support/replay; the whole Meta envelope is not cloned into each webhook or message row. Processing a completed job again is a no-op. Failures retain a stable non-sensitive code and increment `webhook_events.retry_count`; BullMQ then applies its bounded retry policy.

## Outbound processing

Business modules call `OutboundMessageService`, never Meta directly. The service revalidates content and tenant state, applies the centralized messaging-window policy, persists the message as `QUEUED`, and enqueues `whatsapp-outbound` with the message UUID as the stable job ID.

The outbound worker atomically claims `NOT_STARTED -> SENDING` before invoking the provider. Every Meta send carries the local message UUID in `biz_opaque_callback_data`. A successful response stores Meta's message ID, advances the send state to `ACKNOWLEDGED`, and updates conversation timestamps in the same PostgreSQL transaction.

Provider HTTP rejections are known outcomes: permanent rejections become visible `FAILED` messages, while retryable rate limits and provider 5xx responses reset the send claim and use the eight-attempt exponential retry path. A transport failure or malformed success response is an unknown outcome because Meta may have accepted the request. The worker changes `SENDING -> UNCERTAIN` only with a conditional update that also requires a null provider message ID. If a status callback already attached the provider ID or acknowledged the send, the worker rereads that result and completes without changing callback status or failure details. Otherwise automatic resend stops and a later status callback can reconcile the uncertain row using the opaque local correlation ID.

The queue uses the message UUID as its job ID, and BullMQ holds and renews a 30-second lock while a worker owns that job. A duplicate processor that sees a recent `SENDING` row reports `OUTBOUND_SEND_IN_PROGRESS`; it does not mutate the row or issue another Meta call. A row is considered stale only after the configured Meta request timeout plus that lock window. The worker can then conditionally pause the still-unresolved row as `UNCERTAIN`, but never automatically resend it. Existing `UNCERTAIN` and acknowledged records are also not resent. This favors a visible paused message over sending a duplicate appointment confirmation, reminder, or staff reply. A temporary queue insertion failure keeps the message `QUEUED + NOT_STARTED`; the database dispatcher automatically re-enqueues it after Redis recovers.

## Messaging policy

Free-form text and interactive messages require an inbound patient message within the preceding 24 hours. Approved templates are the only allowed path outside that window. This rule lives in `WhatsAppMessagingPolicy`; reminder and manual-send flows reuse it.

## Delivery callbacks

Status webhooks normally resolve outbound messages by tenant plus provider message ID. When an uncertain or in-flight send did not commit that ID, the callback's local correlation UUID resolves the same tenant-owned outbound message and durably attaches the provider ID. The first acknowledgement also advances conversation outbound/message timestamps and reconciles any linked reminder, so a callback that wins a race against an HTTP timeout leaves the same operational state as a normal provider response.

Status updates remain monotonic: `READ` and `DELIVERED` do not regress, and late failures do not overwrite a successful delivery state. A callback that arrives before its outbound message is visible fails with `OUTBOUND_MESSAGE_NOT_FOUND`, remains retryable with bounded BullMQ backoff, and succeeds after the message becomes visible. Duplicate provider callbacks replay retained failed jobs instead of relying on `queue.add` to replace them.

## Runtime

`QUEUE_WORKERS_ENABLED` defaults off under `NODE_ENV=test` and on otherwise; deployments should set it explicitly. All BullMQ queues use the `clinic` Redis prefix, stable UUID job IDs, exponential backoff, completed-job retention, and retained failed jobs.
