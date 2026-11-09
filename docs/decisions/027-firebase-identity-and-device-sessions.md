# ADR 027 — Firebase identity and device sessions

Status: Implemented locally. Activation, reset and invitations were completed under
ADR028–032; current account parity and identity-claim hardening are verified under
ADR065. Cloud acceptance remains pending.

Keep the existing email/loginId and Argon2 password contracts. Staff with a login
ID do not need a manufactured email. Share the exact Argon2 implementation with
the PostgreSQL API through `@clinic/security`.

Server credentials resolve through hashed uniqueness claims in Firestore. Login
verifies the password outside the retry callback, then fences claims, the user
and current memberships while creating a device session and audit records. Firebase
custom-token exchange issues an ID token carrying only a device session ID.
Provider SDK refresh tokens are never returned to clients or persisted.

Every protected request checks Firebase authenticity/revocation plus current
Firestore user, session binding, credential version, membership eligibility and
session expiry. Enforce an application lifetime of 15 minutes even though a
Firebase ID token has a longer provider lifetime. Business transactions reread
the session with authorization documents so concurrent logout prevents commit.

An opaque 30-day absolute refresh cookie stores a random device ID/secret pair;
only its SHA256 secret hash is stored. Rotation is atomic and single use. Token
exchange happens before the commit and outside retry callbacks; provider failure
does not strand the prior refresh cookie. A just-rotated previous cookie may revoke
its device for 60 seconds, handling logout racing refresh. It cannot refresh.
Required password change increments the credential version while updating the
current session; all other devices immediately fail current-state checks.

HTTP cookies retain the old name/path, HttpOnly and SameSite Strict; cloud cookies
are Secure. Explicit origins are checked before cookie mutations; cloud origins
must be HTTPS. Direct server calls without Origin remain supported. Firestore
rate-limit buckets enforce limits across instances; configure TTL on `expiresAt`
before cloud rollout. Requests use the direct transport IP, ignoring untrusted
forwarding headers. Cloud proxy addresses can share a bucket; validate a trusted
ingress/IP strategy before production to avoid shared throttling.

Cloud service identity needs custom-token signing permission and Firebase Auth
API access. Real IAM, domain/cookie behavior and browser parity remain staging
gates. PostgreSQL credentials, database and API remain available; no cloud resources
or live data are changed by this package.
