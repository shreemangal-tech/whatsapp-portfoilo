# ADR 066 — Native Inbox reads, ownership and live invalidation

Status: implemented and locally verified; real Meta/cloud acceptance pending.

Preserve the retained Inbox contracts and existing manual/template send, takeover
and delivery authorities. Add clinic-scoped list/detail/message history, active
assignees, assignment and unread reset. Resolve every referenced patient, message
and user through the authenticated clinic; never expose private outbound jobs,
provider payloads, tokens, portal credentials or bot context.

Use the existing clinic document revision as a durable invalidation source.
Every message projection, outbound status, takeover and new Inbox mutation changes
that fence atomically. Patient/team writers also change the clinic revision so
displayed names stay current. Each SSE connection polls every two seconds, rechecking
current session, membership, plan and permission before publishing. Firebase token
revocation is also checked at heartbeats. This works across Functions instances
without Redis or a process-local event registry. Events are coalesced generic
`CONVERSATION_UPDATED` invalidations; clients refetch the current Inbox/messages.
Connect/reconnect always invalidates, so reconnect requires no unbounded historical
event replay or client-trusted cursor. Existing audit/event records remain durable.

Bound each connection to 100 seconds within the existing 120-second HTTP timeout.
Stop on disconnect, authorization failure or slow-client backpressure. Heartbeats
permit dead-connection detection; clients use their existing reconnect flow.
Polling cost, deployed streaming/proxy behavior and real Meta send/delivery/read
acceptance remain cloud commissioning gates. No frontend rewrite or live message
send is part of isolated emulator verification. PostgreSQL is preserved.
