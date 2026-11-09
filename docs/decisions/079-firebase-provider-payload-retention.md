# ADR 079 — Provider payload retention API

Status: implemented and verified locally; cloud scheduling remains separate.

Preserve PostgreSQL. Implement the retained clinic-scoped retention action with
WHATSAPP_MANAGE authorization and an empty request. Use the existing configurable
1–365 day retention period, default 30 days, and return actual redaction counts.
Paginate old rows and commit bounded batches. Recheck current access and each
record version before every batch; concurrent runs count each change once.
Audit committed batches so interruption cannot leave an unaudited cleanup.

Redact only raw provider payload fields. Preserve domain message content,
appointments, provider IDs, hashes, delivery routes, webhook metadata and audits.
Retain unfinished/failed/leased webhooks and provisional routing evidence.
Before clearing a processed status payload, persist its reported provider status
in the matching minimal delivery fact, including legacy facts. This preserves
ADR077 failure proof after raw retention and distinguishes real failures from
projection status retained after a later SENT event.

This action performs no production cleanup during development. All verification
uses owned emulator records. Large first runs can commit partial progress before
a request timeout; committed redactions remain idempotent and audited, and the
next invocation continues safely by scanning the remaining original timestamps.
Automatic cloud scheduling/commissioning is separate from the retained HTTP API.

Verification: all 14 retention integration cases pass within the final 71-case
reminder/retention/outbound run (240.38s), including multi-page cleanup, concurrent
independent clients, exact cutoff, unfinished evidence, legacy failure proof,
corrupt stored data, tenant/RBAC and authenticated HTTP. Native units pass 89/89,
including seven retention configuration cases. Workspace unit tasks 17/17, lint
20/20, typecheck 24/24, build 12/12 and six parity guard cases pass. Retained SQL
operations passes 5/5 (6.36s) after all 32 fresh disposable migrations; temporary
containers were removed. Exported Functions regression passes authenticated
empty-clinic counts and prior journeys with live providers disabled. Positive
redaction uses real emulator persistence. Local Node26/cloud Node24 acceptance
remain distinct.
