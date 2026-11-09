# WhatsApp connection API

Connection responses include `phoneRegistrationStatus` and `phoneRegisteredAt`, but never include the encrypted registration PIN, plaintext PIN, access token, or verify token. `ready` and `CONNECTED` require validated credentials/assets, `REGISTERED` phone status, a subscribed WABA, and verified callback.

All management routes require `WHATSAPP_MANAGE` for the authenticated active clinic.

## Routes

- `GET /api/v1/whatsapp/connection` returns configuration status, business phone identity, last webhook, last successful outbound, and template synchronization counts. It never returns provider credentials.
- `POST /api/v1/whatsapp/connection` creates or replaces the clinic connection. Access and webhook verification tokens are AES-256-GCM encrypted at rest; the response and audit snapshot are secret-free.
- `POST /api/v1/whatsapp/connection/test` queues a template test for an existing clinic conversation. Input is `{ conversationId, templateId }`; only active approved zero-parameter templates are accepted.
- `POST /api/v1/whatsapp/connection/rotate-credentials` re-encrypts the connection secrets with the currently configured key version. Prior versions must remain available through `TOKEN_ENCRYPTION_KEYS_JSON` until every clinic is migrated.
- `DELETE /api/v1/whatsapp/connection` first asks Meta to unsubscribe the WABA when no other active connection shares it. If Meta does not confirm teardown, the request fails with `WHATSAPP_DISCONNECT_FAILED` and the local connection remains active for safe retry. On success, the connection becomes `DISABLED`, both encrypted secrets are replaced with random tombstones, the verify-token lookup hash is cleared, and operational history remains intact. A shared WABA stays subscribed for its other active phone connections.

One stored connection is allowed per clinic, and provider phone-number identity remains unique across clinics. Duplicate ownership returns `WHATSAPP_CONNECTION_CONFLICT`.

The test endpoint returns `{ messageId, status: "QUEUED" }`. It uses the regular outbound queue so provider message IDs and sent/delivered/read/failed states are recorded by the normal worker path.
