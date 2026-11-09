# ADR 046 — Native leased message and delivery projection

Status: Implemented; native full 268/268, final processor 18/18, native unit
29/29, contracts 104/104 and retained API 155/155 pass. Actual Functions dual
receipt/projection, processing-status/scoping and release-trigger checks pass.
Live Meta/cloud/browser acceptance remains pending.

Retain PostgreSQL. Share the unchanged pure conversation context, inbound display
and delivery-status precedence with SQL. Claim durable RECEIVED work with a
bounded lease and atomically project patient/phone identity, conversation, inbound
message, unread/timestamp metadata and an eligible workflow intent. The lease,
current tenant/clinic/connection, patient, conversation mode and entitlement reads
are fenced in the same conditional commit. No remote call occurs in a retryable
callback. Expired leases recover; transient failures back off and exhaust visibly.
Use a durable per-clinic/phone/peer processing lane, shared across instances. Its
lease is fenced with the receipt lease and released in the projection/failure
commit. Release delivery wakes the next due receipt; the sweep recovers abandoned
lanes. This matches conversation serialization without a process-local mutex.
The initial 100-distinct-event run timed out under optimistic conversation
contention; fix production dispatch instead of reducing the 100-event assertions.

Do not advance bot state or send a reply in this package. Eligible fresh BOT
messages stage durable automation work for the deterministic workflow package.
HUMAN mode, late input, deleted/inactive patient, missing plan features and
unready connection suppress automation. Revoked clinic/connection routing
suppresses new incoming projections and minimizes retained payload. Provider
timestamps cannot open a future messaging window beyond the actual receipt.

Delivery receipts reconcile existing outbound messages without creating patients,
conversations or bot work, including after operational revocation. This refines
ADR045: inactive inbound messages remain suppressed, while authenticated delivery
facts are retained for existing messages. Verify clinic, connection, app, peer and
provider/correlation identity; never rebind an existing provider ID. Unknown
messages retry boundedly, purged references are ignored, and monotonic shared
status rules prevent late events from downgrading delivered/read messages.
Durable delivery follow-up and tenant conversation events preserve downstream work
for later reminders/notifications/live streaming; do not claim those integrations
or real delivery are finished.

Expose scoped redacted processing status and audited retry for terminal failures.
Retries preserve lifetime attempts and expand a bounded attempt budget; clients
cannot supply identity, state, payload or lease fields. Live Meta/cloud/browser,
actual Scheduler and later bot/outbound/inbox/portal acceptance remain pending.
