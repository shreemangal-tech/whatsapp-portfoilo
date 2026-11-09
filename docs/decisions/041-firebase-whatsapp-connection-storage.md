# ADR 041 — Native encrypted WhatsApp connection storage and validation

Status: Implemented; full native integration 176/176, native unit 19/19, retained
API 155/155, workspace checks and the actual Functions encrypted-storage journey
pass locally on 2026-10-18. Live Meta/cloud acceptance remains pending.

Implement the retained GET/save/access-token/validate/rotate connection contracts
on Firestore with current clinic WHATSAPP_MANAGE/plan checks. Keep PostgreSQL.
One server-owned connection lives at `clinics/{clinicId}/whatsappConnections/main`.
Global hashed phone-ID and verify-token claims enforce SQL-equivalent uniqueness.
Read/validate both old claims before any replacement; update claims, connection,
clinic gate and redacted audit in one conditional commit. Corrupt/missing owned
claims fail closed. Returned DTOs contain no encrypted or plaintext credentials.

Use versioned AES-GCM through the existing SecretBox, binding every encrypted
field to its clinic, connection ID and field name. Explicit previous-key maps
support rotation without plaintext persistence; conflicting/malformed key config
fails startup. Encryption can be configured independently of provider networking.

Meta credential/asset validation is read-only and runs outside the retryable
transaction. Authorize and capture a connection revision before requesting Meta;
re-authorize and compare that revision before committing success/failure. Never
apply a stale result to replacement credentials or retry external calls inside
conditional commits. Replacing an access token validates it before publishing,
preserves and re-encrypts webhook/PIN material and leaves the old record intact
on provider rejection. Stable public error codes hide provider/private details.

GET reads actual scoped template counts/latest sync. Readiness rules are shared
with the retained API. No caller may assert callback, subscription, registration,
tenant, validation or ready state. A manually saved connection remains PENDING.

Provider subscription/unsubscription, shared-WABA concurrency, phone registration,
embedded signup, test-message delivery, templates and signed durable webhooks are
subsequent packages. Do not expose fabricated success for those operations.
Their external writes need durable intent/recovery and WABA coordination before
they can safely be implemented. No real provider calls, cloud deployment, SQL
deletion or production switch is performed by local verification.
