# Provider read acknowledgements

Inbound projection stages one `whatsappReadReceiptJobs` intent in the same commit
as the received message. The source webhook ID is its idempotency key. Jobs contain
only delivery identity, retry and lease metadata; no access token or patient text.
The existing PostgreSQL worker is preserved.

The Firestore trigger and one-minute scheduled recovery lease each attempt,
revalidate the processed signed webhook, message, clinic, connection and provider
claims, and call the existing provider adapter outside the transaction. HUMAN-mode
messages receive the same acknowledgement without enabling a bot response.
Marking a message read neither resets staff Inbox unread state nor changes an
appointment. Provider failure cannot roll back received-message persistence.

Attempts stop at five. Permanent rejection stays `FAILED` with a sanitized code.
Temporary/unknown responses and expired leases may retry the same provider
message ID because a read acknowledgement cannot create another chat message.
Retries use persisted deadlines and capped backoff. Recovery scans at most 25 due
jobs; no public arbitrary-message-ID endpoint is exposed.

Local integration passes 33/33 across receipt and retained webhook-processing
suites (82.81s), including 15 receipt cases. Workspace units pass all 17 tasks
(native 71), and native lint/typecheck/build pass. Exported Functions runtime
verification passes: the actual trigger records disabled transport as a durable
blocker while preserving RECEIVED inbound status. The public HTTP contract is unchanged.

Deploy the new workPending/nextAttemptAt query index before enabling scheduled
recovery. Node24 cloud timers/IAM and an authorized real Meta message remain
commissioning checks. Emulator integration injects transport responses and does
not contact Meta.
