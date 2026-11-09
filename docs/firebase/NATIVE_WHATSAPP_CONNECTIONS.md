# Native WhatsApp connection storage and validation

This separate Firebase implementation retains PostgreSQL. See
[ADR041](../decisions/041-firebase-whatsapp-connection-storage.md) and the
[shared provider boundary](NATIVE_WHATSAPP.md). Verification is recorded in
[implementation status](../IMPLEMENTATION_STATUS.md).

## Implemented API

All operations authenticate a session-bound Firebase token, then re-read the
current clinic/user/membership/session and WhatsApp plan entitlement. Clinic
selection is authorized by membership; client IDs never grant access.

| Operation                                             | Behavior                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| GET `/api/v1/whatsapp/connection`                     | Current stored state/readiness and actual scoped template statistics                            |
| POST `/api/v1/whatsapp/connection`                    | Save/reset manually supplied credentials and assets; returns 201/PENDING                        |
| POST `/api/v1/whatsapp/connection/validate`           | Validate stored credentials against their exact WABA/phone; returns 201                         |
| POST `/api/v1/whatsapp/connection/access-token`       | Validate replacement token, preserve webhook/PIN material, then atomically publish; returns 201 |
| POST `/api/v1/whatsapp/connection/rotate-credentials` | Re-encrypt all credential fields using the configured current key; returns 201                  |

Strict input rejects tenant, registration, callback, subscription, ready state,
key-version and clinical fields. Public DTOs and audits contain no plaintext,
encrypted envelopes or verify-token hashes. Readiness rules are shared with SQL.
Saving details or validating credentials does not register a phone, verify a
callback or subscribe the WABA.

## Storage and concurrency

`clinics/{clinicId}/whatsappConnections/main` contains one stable application ID,
revision, operational state and encrypted credentials. Global
`whatsappPhoneClaims/{sha256(phoneNumberId)}` and
`whatsappVerifyClaims/{sha256(verifyToken)}` map a unique identity to that clinic
and connection. Replacement verifies all old/new claims and publishes removals,
new claims, connection, clinic gate and audit in one conditional commit. Missing
or mismatched owned claims fail closed. A failed competing claim cannot partially
replace a connection or consume the new identities.

Each credential uses AES-GCM through the shared SecretBox. Authenticated context
includes clinic ID, connection ID and field purpose, preventing ciphertext reuse
across tenants/resources/fields. Versioned previous keys support rotation. Reads
of decrypted webhook material revalidate its stored lookup digest.

Meta validation performs read-only provider requests outside retryable database
callbacks. The final commit re-authorizes and compares the captured connection
revision. Concurrent replacement or rotation invalidates the response. Provider
failure during validation records sanitized failure state only for that same
current revision. Rejected replacement credentials leave the old record intact.

## Configuration and local execution

Optional storage configuration:

- `FIREBASE_WHATSAPP_ENCRYPTION_KEY`: current 64-character hexadecimal AES key.
- `FIREBASE_WHATSAPP_ENCRYPTION_KEY_VERSION`: positive integer, default 1.
- `FIREBASE_WHATSAPP_ENCRYPTION_KEYS_JSON`: optional JSON map of previous versions
  to 64-character hexadecimal keys. Conflicting/noncanonical versions fail startup.

No storage key means GET remains available and mutations requiring encryption
return 503. Cloud Secret Manager bindings remain deployment work. Partial/malformed
configuration fails startup. Storage can be configured independently of networking.

Cloud provider configuration additionally requires explicit
`WHATSAPP_GRAPH_API_VERSION` and `META_APP_SECRET`; optional
`WHATSAPP_REQUEST_TIMEOUT_MS` is bounded 500–60000 (default 10000). A configured
live provider is rejected in emulators. Unit/integration tests inject transports;
no fake provider is wired into operational application startup.

The Functions runtime smoke runner generates a fresh encryption key only in its
child-process environment and rejects live provider configuration. It stores
synthetic details through HTTP, checks encrypted persistence/claims/redaction,
checks rotation and observes 503 provider-not-configured without asserting fake
validation success. It cleans its own connection/claim records. Run after build
with Java21 available:

```powershell
pnpm --filter @clinic/firebase-functions exec node scripts/runtime-smoke-runner.mjs
```

## Remaining work

Subscribe/disconnect/status and internal registration are covered by
[durable provider operations](NATIVE_WHATSAPP_OPERATIONS.md). Native
[Embedded Signup routes](NATIVE_EMBEDDED_SIGNUP.md) are implemented separately;
real Meta/browser acceptance remains pending. Explicit
[operator reconciliation](NATIVE_PROVIDER_RECONCILIATION.md) is implemented as a
separate package with local integration and actual Functions verification passing.
Test sends depend on real conversation/template policy
and durable outbound processing. Signed/deduplicated
[webhook receipt](NATIVE_WEBHOOK_INGESTION.md) is implemented separately. Template
lifecycle, deterministic booking, inbox/takeover/live updates, actual notifications
and patient portal remain pending. No production database, routing, recipient or
cloud resource was changed. Leased message/status
[projection](NATIVE_MESSAGE_PROCESSING.md) is implemented separately. Local
evidence does not prove live Meta/cloud parity.
