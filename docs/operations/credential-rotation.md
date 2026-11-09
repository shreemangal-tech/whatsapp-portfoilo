# Provider credential encryption-key rotation

Clinic WhatsApp access and webhook verification tokens are stored with an encryption-key version. `TOKEN_ENCRYPTION_KEY` and `TOKEN_ENCRYPTION_KEY_VERSION` define the current write key. `TOKEN_ENCRYPTION_KEYS_JSON` temporarily maps prior versions to their base64url keys.

## Rotation procedure

1. Generate a new 32-byte key in the deployment secret manager; never print or commit it.
2. Move the old key into `TOKEN_ENCRYPTION_KEYS_JSON`, increment `TOKEN_ENCRYPTION_KEY_VERSION`, and deploy with both versions available.
3. For each configured clinic, authenticate as its owner and call `POST /api/v1/whatsapp/connection/rotate-credentials`.
4. Verify the connection remains configured and run the normal connection test with an approved zero-parameter template.
5. Confirm no connection rows retain the old key version using a read-only, access-controlled database query.
6. Remove the old key from `TOKEN_ENCRYPTION_KEYS_JSON` only after every row is migrated and rollback retention has elapsed.

Rotation decrypts with the stored version and re-encrypts transactionally with the current version. The response and audit record contain versions/status only—never plaintext or ciphertext credentials. If any clinic fails, retain the prior key, correct that clinic, and retry; removing a key early makes its credentials unrecoverable.
