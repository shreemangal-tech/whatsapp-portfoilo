# ADR 075 — Native failure directory and webhook replay

Status: accepted and locally verified for this package.

Implement the retained failure directory and webhook replay as the first
operational package. Message/reminder replay and raw-payload retention follow;
do not mark the complete operational module finished yet. Preserve PostgreSQL.

The directory requires current DASHBOARD_READ and returns actual failed/uncertain
outbound messages, failed reminders with appointment references, and failed
webhooks, limited independently to 25 by default and 100 maximum. Exclude reminder
messages from the ordinary message section using their validated notification
source. Reuse existing clinic-scoped readers; never export provider payloads.

Native webhook keys are SHA256 digests while retained operational IDs are UUIDs.
Materialize immutable, clinic-scoped UUID lookup references only for selected
failed webhooks. Derive the UUID from a namespaced digest and validate collisions
and current source ownership in a conditional commit. Existing references need no
writes. These server-only lookup records do not replace or alter signed payloads,
event keys or deduplication. A missing/corrupted/foreign lookup cannot select work.

The retained replay route resolves that lookup, requires current WHATSAPP_MANAGE,
and reuses the existing durable retry service. Revalidate failure state during the
atomic queue/audit commit. Keep native SHA retry/status routes available. Record
OPERATION_REPLAY_QUEUED with the public UUID and native source ID. Do not retry
suppressed or payload-free records or let retry counters overflow.

Failed message reads may page over reminder-origin messages to fill the requested
ordinary-message limit. Reads scale with matching failed records, not the entire
message ledger. Failure queries use current clinic/parent scope and bounded pages;
authorization is checked again before returning results. Register required indexes
and verify persistence, lookup integrity, concurrency, RBAC and worker idempotency.
Cloud indexes/cost/IAM/Node24 and live provider/browser acceptance remain gates.

Native operational/webhook integration passes 26/26; retained SQL operations
passes 5/5 after 32 fresh migrations. Workspace unit tasks 17/17 (native 82),
lint 20/20, typecheck 24/24, build 12/12 and parity guard 6/6 pass. Exported
Functions runtime confirms the directory/UUID replay routes invoke the existing
trigger and suppress a stale connection after number replacement without adding
inbound messages. Prior runtime journeys pass with live providers disabled.
Local Node26 is verified; deployed Node24 acceptance remains pending.
