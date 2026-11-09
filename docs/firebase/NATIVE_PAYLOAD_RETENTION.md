# Raw provider payload cleanup

`POST /api/v1/operations/retention/run` requires current WHATSAPP_MANAGE clinic
access and a strict empty body. It returns the retained 201 count response:
`messagePayloadsRedacted` and `webhookPayloadsRedacted`. The server-side
`RAW_PROVIDER_PAYLOAD_RETENTION_DAYS` setting accepts 1–365 days and defaults to 30. Callers cannot change the cutoff in the request.

The action pages over old scoped messages and webhook metadata, using bounded
conditional commits. Every batch rechecks current permissions and document
versions. Concurrent callers count a changed payload once. Committed batches
record a PROVIDER_PAYLOADS_REDACTED audit with only kind/count/cutoff. Partial
progress during a large first-run timeout remains audited and idempotent; repeat
the action to finish remaining payloads. Automatic cloud scheduling is a separate
commissioning step from this retained HTTP action.

Only providerPayloadJson/payloadJson are cleared. Appointment/message content,
patient records, delivery IDs/routes, webhook hashes, status history and audits
remain. Exact-cutoff and recent records are retained. Failed, unfinished, leased
or provisionally routed webhooks keep their payloads for recovery. Before a
processed status payload is cleared, its actual provider status is preserved in
the matching minimal delivery fact, including legacy facts. Inconsistent proof
fails closed with a stable operational-data error. This preserves accepted-send
failure proof after raw retention without treating projected FAILED/SENT records
as actual failure reports.

Verification uses real emulator persistence and owned synthetic records, not an
existing database or real recipient. Evidence is maintained in
`docs/IMPLEMENTATION_STATUS.md`. PostgreSQL is preserved.
