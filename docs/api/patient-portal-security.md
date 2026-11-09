# Patient portal grant and session security — WP-PT-005

## Scope

WP-PT-005 implements read-only patient access for one appointment. It exposes grant exchange, the session-bound appointment projection, and logout. Cancellation, rescheduling, OTP verification, CSRF, action intents, notification delivery, and the `/a` browser UI remain in later work packages.

## Grant lifecycle

`PortalGrantService.issueForAppointment` generates 32 cryptographically random bytes and returns the canonical unpadded base64url credential once. PostgreSQL stores only its lowercase SHA-256 digest. The patient URL has the form `https://portal.example/a#p=<grant>` so the secret remains in the URL fragment and is not sent in HTTP requests or query-string logs.

A grant expires seven days after the time-slot appointment end or token queue session end. Issuance locks the clinic-scoped appointment row. Reissuing for the same appointment revokes the previous active grant and all of its browser sessions in the same transaction, then writes an audit event containing identifiers and expiry only. Historical appointments whose retention window has already elapsed cannot receive a new active grant.

## Public endpoints

### `POST /api/v1/patient-portal/exchange`

The body must contain only `{ "portalToken": "<canonical 32-byte base64url value>" }`. The endpoint hashes the supplied value for lookup, returns the privacy projection, and writes a hash-only browser session. Unknown, expired, and revoked grants return the same `PORTAL_LINK_INVALID` response. Exchange attempts are limited to ten per source per minute.

The response sets `__Host-clinic_portal_session` with `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, an absolute expiry, and no `Domain`. Sessions have a 12-hour absolute lifetime, a 30-minute idle lifetime, and a bounded five-minute last-use write interval. Their lifetime never extends beyond the grant expiry.

### `GET /api/v1/patient-portal/appointment`

The session digest resolves the stored session, grant, appointment, and clinic. Client-supplied clinic headers are ignored. Revoked grants and sessions are denied; idle and absolute expiry persist session revocation. Grant expiry marks the grant expired and revokes all of its sessions.

The strict response contains only the linked appointment's booking reference and status, clinic contact/location, doctor, service and fee snapshot, masked patient identity, and either exact local time-slot details or token session/current/ahead details. It excludes internal IDs, email, full WhatsApp number, conversations, clinical fields, other appointments, and other patients.

### `POST /api/v1/patient-portal/logout`

Logout revokes the matching session digest and clears the host-only cookie. It is safe when no valid session cookie is present.

## Response and logging policy

Every patient portal API response, including errors, receives `Cache-Control: no-store, private, max-age=0`, `Pragma: no-cache`, `X-Robots-Tag: noindex, nofollow, noarchive`, and the application-wide `Referrer-Policy: no-referrer`. Structured logging redacts request URLs, cookies, set-cookie headers, and `portalToken` values at nested and request-body paths.

## Configuration

Set `PATIENT_PORTAL_BASE_URL` to the public HTTPS portal origin. Grant generation uses `ADMIN_BASE_URL` as a development fallback. Production must serve the generated origin over HTTPS because the session cookie is always secure.

## Verification

Focused unit and integration coverage verifies 256-bit generation, canonical encoding, hash-only persistence, raw-secret omission from audit records, fragment links, cookie flags, response headers, strict input, generic invalid-link handling, tenant-header resistance, privacy masking, rotation, idle and absolute expiry, persisted revocation, logout, and both appointment modes. Integration tests deploy all migrations to a disposable `_test` database and remove it after the run.
