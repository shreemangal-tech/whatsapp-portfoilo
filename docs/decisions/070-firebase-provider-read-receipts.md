# ADR 070 — Durable provider read acknowledgements

Status: accepted; locally verified.

Preserve PostgreSQL. Inbound projection atomically stages a minimal read-receipt
intent with the stored patient message. Receipt delivery is independent of BOT or
HUMAN processing and cannot roll back inbound persistence or an appointment.
No public arbitrary provider-ID acknowledgement endpoint is added.

Use the shared provider adapter's markRead operation outside transactions. Before
every leased attempt, revalidate the processed signed webhook/message identity,
clinic, connection and current provider claims. Store no token or message text in
the job. Retry a failed/expired attempt at most five times with sanitized codes.
Unlike message sending, marking the same provider message read is idempotent, so
an unknown response or expired lease may safely retry that exact acknowledgement.

Register a Firestore trigger and bounded scheduled recovery, with a query index.
Keep permanent failures observable in the durable receipt record. Test real
emulator persistence, deduplication, concurrent claims, tenant isolation,
connection changes, expiry/retries, HUMAN mode and noninterference with workflow.

Receipt and retained webhook-processing integration passes 33/33 (82.81s), with
15 receipt cases. Workspace units pass all 17 tasks (native 71). Native
lint/typecheck/build and actual exported Functions runtime smoke pass. Runtime
verifies disabled transport remains a durable receipt blocker while the inbound
message stays RECEIVED. Node24 cloud scheduling/IAM/index and real Meta acceptance
remain commissioning gates.
