# Operations API

Operations routes are clinic scoped. Failure inspection requires `DASHBOARD_READ`; replay and retention mutations require `WHATSAPP_MANAGE` (owner in V1). IDs are always revalidated against the authenticated clinic.

## Failure inspection

`GET /api/v1/operations/failures?limit=50` returns the newest failed webhook events, standalone outbound messages, and reminders. `limit` is bounded by the request contract. Reminder-owned messages are shown only as reminders to avoid offering two recovery paths for one failure.

The response contains operational identifiers and stable error codes, not provider payloads, access tokens, or message text.

## Recovery routes

- `POST /api/v1/operations/webhooks/:id/replay`
- `POST /api/v1/operations/messages/:id/replay`
- `POST /api/v1/operations/reminders/:id/replay`

Each route returns `{ id, status: "QUEUED" }`, records an audit event, and restores the failed database state if queue submission fails. A webhook can be replayed only while its original payload remains retained. A reminder replay resets its attached failed message as part of the same operation.

## Payload retention

`POST /api/v1/operations/retention/run` performs a clinic-scoped retention pass and returns redacted counts. Processed or ignored webhook envelopes and provider response payloads older than the configured retention window are removed. Failed or unprocessed webhook envelopes remain available for recovery.

Production runs retention automatically once at startup and daily afterward. Set `RAW_PROVIDER_PAYLOAD_RETENTION_DAYS` from 1 to 365 and use `PAYLOAD_RETENTION_ENABLED` to opt in outside production.
