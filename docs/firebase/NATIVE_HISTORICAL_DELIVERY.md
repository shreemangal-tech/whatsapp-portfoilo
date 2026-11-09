# Native historical delivery routing

Delivery updates belong to an existing outbound message. Changing or reassigning
a phone must not redirect its history to the phone's new clinic. ADR048 adds
private immutable `whatsappDeliveryRoutes` claims alongside the retained
PostgreSQL backend; no public endpoint or API count changes.

Claims bind app/phone/provider ID to the original clinic, connection/revision,
conversation, message and recipient. Transport confirmation writes ownership
with the provider fact before projecting the message. A signed callback can
establish the same claim from an existing dispatched/uncertain outbound job.
Provider-only callbacks can then resolve ownership without a correlation field.
Two transport results claiming the same identity for different messages mark the
claim conflicted; subsequent callbacks fail closed rather than guessing an owner.

Intake resolves each unique event independently, after verifying the raw-body
signature. A status prefers immutable provider ownership or a matching owned job
correlation and checks the real message's app, phone, recipient, direction and
dispatch state. If both forms of evidence exist, they must agree. A never-started
or rejected send cannot be acknowledged by supplying its UUID. Unknown statuses
keep the existing current-phone fallback and bounded projection retry. Missing
historical evidence never licenses guessing a previous clinic.

New inbound messages still use current stored phone claims. One signed batch can
therefore contain old clinic A delivery and new clinic B inbound for the same
reassigned phone. All destination reads and receipt writes share the conditional
commit; a concurrent connection change retries against current state. Historical
facts do not update a replacement connection's webhook or send-health metadata,
create patients, advance bot state, or trigger a new outbound request.

Existing receipt app/phone/key/type tuples are checked before destination lookup.
The first normalized content stays immutable. Duplicate delivery can be
acknowledged after number replacement or message retention without recreation.
The existing batch bounds and all-or-nothing behavior remain in force.

An early provider-only receipt can temporarily lack a proven owner. It keeps
`routingVerified: false` under the current-phone fallback. When the transport
response establishes ownership, `whatsAppDeliveryOwnershipReady` recovers a
bounded page of provisional receipts, including exhausted unknown-message
failures, without sending again. Repairs preserve normalized content/hash and
lifetime attempts, recheck the real message, change only unprojected routing,
release only an owned expired lane, and create a SYSTEM audit. Live leases defer
recovery. `whatsAppDeliveryOwnershipRecovery` sweeps due/abandoned work; checked-in
indexes cover the lookup and due-work queries. Provider-only projection can use
the immutable message pointer even before the local provider-ID alias is stored.

Local focused integration passes 64/64 (191.24s), including replacement,
reassignment/mixed batches, uncertain correlation, provider-only continuation,
commit-time replacement, 100 duplicate late receipts across independent clients,
retention replay and app/phone/peer/correlation/dispatch-state rejection.
The expanded focused regression passes 78/78 (202.50s). The final full native
regression passes 304/304 (663.19s), including captured-fact projection before the
local provider alias, exhausted provisional retries, clinic removal and lease
recovery. Actual Functions HTTP/trigger verification passes historical delivery
and automatic ownership repair after a provider-only callback beats confirmation.
It verifies the original payload hash, audit, lifetime attempts and no wrong-clinic
message. The maximum
100-event/25-clinic batch passes separately (20.24s). Larger fixture cleanup now
uses bounded batches/concurrency, an explicit completion check and a 60s hook
budget; an earlier 10s timeout left test clinics visible to the following suite.

This fresh native backend has no deployed production message dataset. Existing
native datasets require quiescing older writers and verified ownership backfill before phone migration if
callbacks lack correlation; this package does not import PostgreSQL data or
perform a cloud migration. Deletion/retention sagas must manage global claims
with their message tombstones. Operator reconciliation, template/interactive/bot
sends, delivery follow-up/read acknowledgements, complete Inbox/SSE and live Meta/
cloud acceptance remain pending.
