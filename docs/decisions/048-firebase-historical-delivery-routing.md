# ADR 048 — Immutable outbound delivery ownership

Status: Implemented locally. Full native 304/304, focused 78/78, the maximum
100-event/25-clinic batch and actual Functions historical/provisional ownership
recovery pass. Live Meta/cloud and full deletion/Inbox acceptance remain pending.

Retain PostgreSQL and the separate Firebase deployment (ADR025). Delivery is a
fact about an existing message, so current phone ownership must not determine
which tenant receives that fact. A retired phone can be assigned to another
clinic; one signed webhook envelope can then contain an old delivery and a new
inbound message for different clinics. Resolve each unique event independently.

Persist an immutable private `whatsappDeliveryRoutes` claim keyed by app, phone
and provider message ID. Bind clinic, message, conversation, original connection,
configuration revision and recipient from the already-authorized outbound job.
Capture the claim with the confirmed transport fact before local message
projection. Also capture it atomically when a signed status first acknowledges a
correlated message, including an uncertain send. A transport-reported identity
collision quarantines the route and the later send; never rebind ownership.

For signed statuses, prefer that provider claim or an owned outbound job
correlation. Check the actual message, direction, app, phone, recipient, provider
ID and dispatch state before accepting the receipt. A new inbound still requires
the current stored phone claim. Unknown statuses retain the existing active-phone
fallback and bounded message-lookup recovery; do not guess a historical clinic.
No client clinic ID or a currently reassigned phone can override immutable ownership.

A provider-only receipt can arrive before the transport response records its
provider ID, after the phone has moved to another clinic. Mark fallback status
routing provisional (`routingVerified: false`) instead of treating current phone
ownership as proof. Once a provider fact binds the global claim, a leased,
bounded recovery worker revalidates matching unprojected receipts, moves them to
the proven clinic/connection/lane, and queues status projection again. Preserve
the first payload/hash, creation time and lifetime attempts; extend only the
local processing budget, with a SYSTEM audit. No provider request is replayed.
This also recovers terminal unknown-message lookup failures and abandoned leases.
Do not steal a live receipt/lane lease or move a receipt with committed effects.
This refines ADR045/046: normalized receipt content stays immutable; only
unverified, unprojected destination metadata can move under new owned evidence.

Discovery queries are hints outside transactions; every repair fences the owner,
receipt, actual message and old lane. Intake writers fence the same absent/present
owner document, so a provisional view cannot commit after the owner is bound.
New receipts after binding are verified, making bounded page completion safe.
Use a revisioned Firestore trigger plus a minute due-work sweep. Deployment needs
the checked-in receipt-lookup and ownership-recovery indexes. A provisional clinic
is not authority to discard a potentially different clinic's delivery during
deletion; final deletion/tombstone coordination remains a separate package.

Check duplicate receipt tuples before current destination lookup. App, phone,
event key and known event type must agree; retain the first normalized content.
This acknowledges genuine replays after number replacement or message retention
without recreating messages. Preserve all-or-nothing receipt batching and fence
every ownership/message/connection read with the receipt commit.

Update connection webhook/success metadata only for the matching current app,
connection and phone. An old number's delivery must not make a replacement number
look healthy. Historical status processing still produces no new patient, bot
reply or appointment action.

This fresh backend has not been deployed with production message data. Provider
claims are created by this release's transport facts and status projections.
An existing native dataset must have ownership claims backfilled and checked
before phone migration when provider callbacks omit correlation; missing evidence
fails closed. Deletion sagas must preserve/remove routing evidence consistently
with their message tombstones; full deletion lifecycle remains separate work.

Live Meta, cloud acceptance, explicit uncertain-send reconciliation, templates,
deterministic bot sends, read acknowledgement and full Inbox/SSE remain pending.
