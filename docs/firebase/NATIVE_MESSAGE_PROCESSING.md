# Native WhatsApp message and delivery projection

The separate Firebase backend retains PostgreSQL. See
[ADR046](../decisions/046-firebase-webhook-processing.md),
[signed receipt](NATIVE_WEBHOOK_INGESTION.md) and
[implementation status](../IMPLEMENTATION_STATUS.md).

Focused persistence regression passes 49/49, final processor 18/18 and full native
268/268 pass. Native unit 29/29, contracts 104/104, retained API 155/155 and workspace
lint/typecheck/build pass. Actual Functions dual receipt/projection, processing
status/scoping and release-trigger checks pass with no live Meta transport.

## Durable execution

Firestore-written RECEIVED receipts wake the processor. A receipt lease and a
durable per-clinic/phone/peer lane permit one local projection at a time across
instances. The lane contains only its scoped hash, clinic/phone IDs and owner/lease
metadata. Projection or failure releases the lane atomically; release delivery
wakes its next due receipt. The minute sweep recovers abandoned leases and retries.
Deploy both checked-in due-work indexes before cloud acceptance.

An initial 100-distinct-message test timed out under optimistic conversation
contention. The production dispatcher now uses durable conversation serialization.
The same test still requires all 100 messages, exactly 100 unread increments and
one patient/conversation, using two independent clients and the production lane
dispatcher. Duplicate workers, expired leases and exhausted crash budgets are
also covered. No process-local mutex or reduced concurrency assertion is used.

The processor reads all dependencies before applying a conditional atomic commit.
The receipt/lane leases, clinic, current connection/claims, patient identities,
conversation mode and effective entitlement are fenced. A crash can leave leased
work, never a partially committed message/unread/identity update. Five failed or
abandoned attempts exhaust visibly; authorized retry adds a fresh five-attempt
budget while preserving lifetime attempts.

## Inbound projection and workflow boundary

Store the real normalized message; reuse the scoped patient phone claim and
conversation claim. Unknown names/emails remain null. Do not overwrite a
staff-entered profile or recreate a deleted patient. Maintain monotonic
first/last-seen, inbound/message timestamps and exactly-once unread counts. Clamp
provider time to physical receipt time for messaging-window state; events more
than five minutes ahead of receipt fail visibly. Late input is retained for
history and cannot start a new workflow action.

HUMAN mode is preserved. Revoked clinic/connection/app routing suppresses queued
inbound work and minimizes its payload. Missing plan features, inactive patient,
unready connection or late/HUMAN input suppress automation. Eligible BOT input
stages `whatsappAutomationJobs/{receiptId}` with scoped message/conversation pointers
in the same commit. The shared deterministic initial context remains IDLE.

**Projection does not execute the bot or send a response.** These workflow jobs
remain pending for the next deterministic conversation package. That worker must
recheck current mode, state, authority and stale button payloads before effects.
The observed conversation revision is diagnostic context, not a grant to apply
stale business decisions. Tenant conversation event records are durable for the
future authenticated live stream; no SSE implementation is claimed here.

## Delivery facts

Correlate only a clinic-owned outbound provider claim or valid dispatch correlation.
Check the stored message's clinic, connection, phone, app and peer snapshot plus
its conversation. An existing provider ID cannot be rebound. Never acknowledge a
message that has not started dispatch merely because a correlation UUID arrived.
Unknown messages retry with bounded backoff; purged references are suppressed.

Use shared SQL/native monotonic precedence: READ outranks DELIVERED, which outranks
FAILED; a delayed SENT cannot erase failure/delivery/read evidence. Preserve the
failure code across delayed sends and clear it after authoritative delivery/read.
Provider diagnostic text is not exposed as a message failure string. Reconcile
existing delivery facts after clinic/connection revocation without creating new
patients, conversations or bot work. This refines the earlier receipt-only rule:
inactive inbound messages stay minimized; delivery history for stored messages
is still recorded.

Stage `whatsappDeliveryEvents/{receiptId}` and tenant conversation events atomically
with the status. These are pending follow-up records for later reminders,
notifications, portal-link recovery and live streaming. Those integrations and
the actual outbound send engine remain incomplete.

## Operational API

Historical delivery now resolves immutable outbound ownership before current
phone claims, including replacement and cross-clinic reassignment (ADR048).
New inbound still follows the current stored phone claim. See
[historical routing](NATIVE_HISTORICAL_DELIVERY.md) for mixed-batch isolation,
duplicate retention, verification and lifecycle limits.

- GET `/api/v1/whatsapp/webhook-events/{id}` returns redacted current processing
  state, attempts, stable failure, message/conversation pointers and automation
  disposition. `retryable` describes automatic pending work; `manualRetryAllowed`
  is true for terminal failed work.
- POST the same path with `/retry` and an empty body queues a terminal failure
  for recovery. Current WHATSAPP_MANAGE, clinic/session/plan access and per-user
  throttling apply. Retry is audited; clients cannot send payload, identity, lease,
  state or budget overrides. Foreign receipts return 404 after current clinic
  authorization. Processed/suppressed/active work cannot be reset.

No message text, sender phone, encrypted credential or lease is returned by these
operational routes. Actual Functions HTTP/trigger checks use synthetic isolated
data and ephemeral receive-only credentials. Real Meta, Node24 cloud runtime,
Scheduler/IAM/indexes/costs, browser inbox, deterministic workflows, outbound
delivery and patient portal acceptance remain pending. SQL and production routing
are unchanged.
