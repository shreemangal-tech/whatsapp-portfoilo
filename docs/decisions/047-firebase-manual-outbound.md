# ADR 047 — Firebase manual replies and conversation ownership

Status: Implemented locally; full native 287/287, affected integration 37/37 and
actual Functions runtime pass. Retired-phone/provisional delivery routing is
covered by ADR048; live/cloud and complete Inbox acceptance remain pending.

Keep the PostgreSQL backend available under ADR025. Add native staff takeover,
bot resumption, manual text queueing and redacted outbound progress. Reuse the
existing conversation action/queued receipt contracts and the unchanged shared
24-hour window boundary. Native dispatch also rejects future or invalid inbound
timestamps. No generic public BOT/SYSTEM sender or provider credentials are accepted.

Queue creation atomically writes the real message, durable job, idempotency
claim, conversation pointer, audit and tenant event. Current session, membership,
plan, HUMAN mode, active patient and ready app-bound connection are required.
An optional UUID Idempotency-Key scopes the original acceptance to user and
conversation; changed content conflicts. Exact replay returns that acceptance,
while status reports the current delivery attempt. Limit fresh messages to 60
per user/clinic/minute in the same commit; replays do not consume that limit.

Every takeover/resumption rotates an automation epoch. Dispatch rechecks that
epoch plus current authority, patient peer, connection revision/app and window
before atomically claiming a two-minute lease. The claim is the authorization
linearization point: an already claimed remote request may finish during a
later takeover/revocation. Its acknowledgement must still be recorded. Transport
acknowledgement projection flags review if current authorization no longer permits
it. No remote request
runs inside a retryable transaction. A reply's original access authorization
expires after the shared access-token lifetime; delayed retries need a new
explicit staff action rather than silently borrowing a new login.

Capture a provider acknowledgement as CONFIRMED before projecting it to the
message. A crash in that projection recovers without another send. Only explicit
KNOWN_REJECTED 4xx outcomes may retry, with five attempts and bounded Retry-After.
The shared adapter also labels some 5xx responses rejected; native dispatch
therefore checks the HTTP status as well. Timeout, malformed success, 5xx and
expired dispatch remain UNCERTAIN without automatic replay. The original lease
may capture a late result. A valid signed delivery webhook settles the same job
atomically with monotonic message status and prevents a stale transport result
from overriding it. Provider IDs cannot be rebound across message identities.

The Functions trigger starts ready work and the minute sweep recovers due work.
Cloud scheduler execution and live Meta acceptance are separate verification.
This package implements staff TEXT sends. Approved template lifecycle/sends,
interactive and deterministic bot sends, delivery follow-up/read acknowledgements,
explicit uncertain-send operator resolution and complete Inbox/SSE remain part of
the active full-backend goal. Their absence must not be represented as completion.
