# ADR 045 — Native WhatsApp callback verification and durable ingestion

Status: Implemented; full native integration 250/250, native unit 26/26,
contracts 104/104 and retained API 155/155 pass. Actual Functions raw signed
receipt/replay, callback audit and Firestore-trigger projection pass. Live
Meta/cloud/browser acceptance remains pending.

Retain PostgreSQL. Share the existing Meta parser and extract its unchanged pure
HMAC verifier so the native receive path cannot construct an outbound transport.
Use independent optional webhook app/secret settings; when common Meta settings
also exist they must match. Configure a platform verify token or use the existing
encrypted per-connection token claims. No sample secrets or startup connections.

Authenticate the exact raw bytes before parsing JSON. Firebase Functions already
supplies rawBody; ordinary Express requests use an uninflated bounded raw parser.
Reject compressed bodies, invalid signatures, malformed/non-object JSON and
oversized batches. Normalize only supported provider events; never persist the
raw envelope or log message content. Route from server-owned phone claims and
verify the owning stored connection/clinic in the same conditional commit.

Persist immutable event-key receipts and RECEIVED work atomically before 200.
Concurrent requests deduplicate globally; cross-connection event identity reuse
fails closed. Active clinic/connection events remain pending for the next message
processor package. Known inactive/disabled destinations get minimized SUPPRESSED
tombstones so later reactivation cannot revive an acknowledged old event. Unknown
or inconsistent destinations return a visible retryable error. No bot response,
message projection or appointment action occurs in the HTTP handler.

Platform callback verification saves the app-bound fact and a bounded resumable
fanout job in one commit. Pages fence registry membership and every observed row;
new connection writers inherit the current verified fact. Callback/last-webhook
metadata does not change configuration revision or invalidate an in-flight
provider operation. It never clears review/workflow locks or fabricates provider
asset, registration or subscription approval. Runtime configuration binds callback
facts to the current app. Per-connection challenges verify encrypted token equality.

Actual message/status projection, deterministic flows, templates, inbox, outbound
policy/delivery and portal remain separate incomplete work. Local signed fixtures
prove only local behavior; live Meta/cloud/operator/browser acceptance is pending.
