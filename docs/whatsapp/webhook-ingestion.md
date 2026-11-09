# WhatsApp webhook ingestion

Meta calls version-neutral `GET /webhooks/whatsapp` and `POST /webhooks/whatsapp`. They are excluded from the `/api` prefix because Meta stores one exact callback URL.

## Callback verification

Production uses one platform-level `META_WEBHOOK_VERIFY_TOKEN` because the provider owns one Meta app callback. A successful challenge is stored in `whatsapp_platform_state` and copied to active clinic connections as one readiness signal. Legacy per-clinic tokens remain supported only when the platform token is absent.

The plaintext token is never stored in PostgreSQL or logged. A valid `hub.mode=subscribe` request returns `hub.challenge` unchanged and records callback verification. It does not by itself mark an unvalidated or unsubscribed clinic connection connected. Invalid or malformed verification fails with `WEBHOOK_SUBSCRIPTION_INVALID`.

## POST processing

The request path performs only durable acceptance:

1. preserve exact raw bytes;
2. verify `X-Hub-Signature-256` with the Meta app secret;
3. normalize the envelope through the provider adapter;
4. resolve clinic only from the stored phone-number connection;
5. persist payload hash, tenant, connection, provider event key, and only the normalized event-specific replay payload;
6. enqueue a tenant-scoped BullMQ job with the PostgreSQL event UUID;
7. return 200 quickly.

The webhook POST uses the existing Nest throttler with a high webhook-specific limit. HMAC verification still occurs before parsing, routing, or database work.

Repeated callbacks reuse the same database row and job ID. If PostgreSQL accepts an event but Redis is unavailable, Meta receives 503; its retry reuses the `RECEIVED` row and reconstructs the missing queue job. A duplicate for a `FAILED` event uses the queue replay path so a retained failed BullMQ job is retried instead of being silently returned by `queue.add`.

Unknown phone identities are rejected. Correctly signed callbacks for a known disabled phone identity are acknowledged and ignored so they do not create work or provider retry storms. Event-key collisions across clinic connections fail closed.

The webhook worker applies an advisory lock, validates the stored normalized event, persists inbound messages or status transitions idempotently, runs the deterministic workflow, and stages outbound work. It also stages a separate provider read-receipt job. Read-receipt failure never rolls back inbound persistence and never changes the staff UI's independent local unread state.

## Secrets and retention

`TOKEN_ENCRYPTION_KEY` is a base64url 32-byte key. Activate a new key version only after rotating stored credentials. Request logging redacts verification, signature, authorization/cookie, provider-token, and app-secret values.

Whole Meta envelopes are not stored per event. Each row retains only the normalized event required for deterministic replay plus the envelope hash and processing metadata.
