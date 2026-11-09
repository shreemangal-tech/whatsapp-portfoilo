# ADR 052 — Inbound-bound native bot reply delivery

Status: Locally verified: affected integration 122/122, native units 44/44,
retained API 155/155 and actual Functions disabled-interactive trigger pass.
Deterministic workflow consumption and full backend/cloud acceptance remain pending.

The next dependency of the full native backend is BOT TEXT/INTERACTIVE delivery.
Reuse the durable outbound worker, acknowledgement journal and immutable delivery
ownership. Do not create a generic public BOT/SYSTEM sending endpoint or invent a
staff identity. SYSTEM notification origins, full deterministic booking/workflow
processing, read acknowledgements and the rest of the backend remain required.

Move the retained pure outbound payload schemas into the shared WhatsApp package
without changing their validation. The SQL module re-exports those schemas. Native
session replies use the same text/interactive bounds, including the ten-row limit
across all list sections. No Prisma/Nest dependency enters the shared package.

An internal domain transaction prepares a reply from one real projected inbound
automation job. Verify its processed signed-webhook journal, tenant/conversation,
inbound message/provider identity, current patient/peer, active clinic, automation
entitlement, ready current connection/claims, BOT mode epoch and service window.
An optional provider reply target must be that source message. A source older
than the service window cannot be revived by a newer inbound message.

Stage exactly one reply per automation job using an immutable private provenance
receipt. The receipt, real BOT message, outbound job, source completion, audit and
tenant event commit atomically with the caller's domain changes. Prepare performs
all reads before its returned apply function writes. Replaying identical content
returns the same message; changed content conflicts. Historical staff jobs default
to STAFF origin and retain their existing actor/session rules. BOT jobs use a null
staff actor and carry a validated automation origin/content hash.

Every new external attempt revalidates the receipt and input journal plus current
clinic/plan, patient, connection revision/claims, BOT epoch and window. Validate
the actual message content against the provenance hash before dispatch. Human
takeover or a later mode cycle blocks an unsent reply. A provider acknowledgement
after those changes remains an external fact and may require review; it must not
be erased or resent. The existing known-rejection retry and unknown-outcome
quarantine rules remain unchanged. Signed delivery accepts owned BOT messages as
well as USER messages, without granting sending authority.

This package supplies the internal transactional reply primitive, not a fabricated
workflow processor. Existing pending input jobs remain pending until the actual
deterministic workflow consumes them. That processor must own conversation order,
fresh domain validation and atomic booking/cancellation/reschedule before invoking
the primitive; merely trusting an old observed conversation revision would drop
valid queued input and is not an acceptable substitute.

Verify signed intake through projection, transactional reply staging, captured
text/interactive transport, concurrent replay, tenant/source mismatch, takeover,
plan/connection/window changes, crash recovery, unknown outcomes and historical
signed BOT delivery. Check the actual exported disabled-provider trigger. Keep
PostgreSQL available; no live Meta message or production cutover is authorized.
