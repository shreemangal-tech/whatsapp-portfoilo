# Authentication API

All routes are versioned under `/api/v1/auth`. Request bodies are validated and errors expose stable machine-readable codes.

## Login

`POST /api/v1/auth/login`

Body:

```json
{
  "identifier": "owner@example.com",
  "password": "user-supplied password"
}
```

`identifier` accepts a real owner/platform email or a staff login ID such as
`reception@clinic12`. Both are normalized to lowercase for lookup; a login ID
is not treated as a deliverable email address.

Success returns `200` with an access token, its lifetime in seconds, and the
authenticated user's public identity, including `mustChangePassword`. It also
sets the opaque refresh token in the `clinic_refresh` cookie. The cookie is
`HttpOnly`, `SameSite=Strict`, scoped to `/api/v1/auth`, and `Secure` in
production.

Invalid credentials, users without any active clinic access, inactive users,
and unverified Clinic Owners return the same `401 AUTHENTICATION_FAILED`
response. Login is limited to five attempts per minute per resolved client
address.

## Clinic Owner activation

New Clinic Owners are provisioned as `PENDING_VERIFICATION` without a password.
The platform sends a 256-bit, single-use activation secret through the
transactional mail adapter; PostgreSQL stores only its SHA-256 digest. The link
uses the Admin URL fragment so the raw secret is not sent to the static web
server.

`POST /api/v1/auth/owner/activate/request` accepts `{ "email": "..." }`, is
rate limited, invalidates older unused activation links, and always returns the
same `202` message for eligible and unknown accounts.

`POST /api/v1/auth/owner/activate/confirm` accepts a raw activation `token` and
a new password of 12–128 characters. A valid, unexpired token is claimed
atomically, the email is verified, an Argon2id password hash is created, the
owner becomes active, and an audit event is recorded. Reuse, expiry, and invalid
tokens return `409 OWNER_ACTIVATION_INVALID`.

Production API startup requires `MAIL_PROVIDER=resend`, `MAIL_FROM`, and
`MAIL_API_KEY`. Provider details remain behind `MailService`; delivery uses an
idempotency key and failures are returned to the Platform workspace as
`activationEmailSent: false`, allowing the generic resend flow to recover.

## Refresh

`POST /api/v1/auth/refresh`

The endpoint reads the refresh cookie, atomically rotates its secret, and returns a new short-lived access token. A token can be used successfully only once; malformed, expired, revoked, and replayed tokens return `401 AUTHENTICATION_FAILED`.

## Logout

`POST /api/v1/auth/logout`

Revokes the current server-side session, clears the refresh cookie, and returns `204`. The operation is idempotent and does not reveal whether a supplied token was valid.

## Current user

`GET /api/v1/auth/me`

Requires `Authorization: Bearer <access-token>`. The API verifies the signature and expiry, then revalidates the backing session and active user in PostgreSQL. Success returns:

```json
{
  "id": "user-uuid",
  "email": "owner@example.com",
  "loginId": null,
  "mustChangePassword": false,
  "name": "Clinic Owner",
  "platformRole": null
}
```

Clinic memberships and permissions are resolved separately from the
authenticated public identity.

## Browser storage and CSRF boundary

The admin application keeps access tokens in memory and cannot read refresh tokens. Cookie-backed mutations are POST-only and use a strict same-site cookie with credentialed CORS limited to `ADMIN_BASE_URL`. Deploy the admin and API on the same site. If that topology changes, add an explicit anti-CSRF token before enabling cross-site refresh cookies.

## Clinic Owner password recovery

`POST /api/v1/auth/forgot-password` accepts `{ "email": "..." }`. Recovery is
available to active, email-verified users with an active Clinic `OWNER`
membership. The endpoint is rate limited and always returns `202` with the same
message for eligible and unknown addresses:

```json
{
  "message": "If an eligible account exists, a reset link has been sent."
}
```

Issuing a reset invalidates older unused records. PostgreSQL stores only a
SHA-256 digest of the 256-bit secret, which expires after one hour. The email
places the secret in the Admin URL fragment so it is not sent in an HTTP request
to the static web server.

`POST /api/v1/auth/reset-password` accepts a raw `token` and a new password of
12–128 characters. Success atomically consumes all outstanding reset records
for the user, writes an Argon2id password hash, revokes all active sessions, and
records tenant-scoped audit events. Invalid, expired, and reused links return
`409 PASSWORD_RESET_INVALID`. The Admin sign-in screen supports both requesting
and completing this flow.

## Required staff password change

New staff accounts and Owner-reset staff accounts have
`mustChangePassword: true`. Login and refresh are allowed so the Admin app can
show the required-change screen, but the shared access-token guard rejects all
other protected routes with `403 PASSWORD_CHANGE_REQUIRED`.

`POST /api/v1/auth/change-password` requires the temporary-password access
token and accepts `{ "password": "..." }` with 12–128 characters. It is only
valid while the flag is set, rejects reuse of the temporary password with
`400 PASSWORD_MUST_DIFFER`, writes a new Argon2id hash, clears the flag, revokes
all other sessions, preserves the current session, and records tenant-scoped
`STAFF_PASSWORD_CHANGED` audit events. Repeating it returns
`409 PASSWORD_CHANGE_NOT_REQUIRED`.

Staff login IDs do not imply a deliverable email address. Recovery is therefore
Owner-managed through the Team API rather than email.
