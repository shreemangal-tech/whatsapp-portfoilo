# Firebase public portal session and appointment reads

ADR060 registers four native endpoints using the existing patient portal DTOs:

- POST `/api/v1/patient-portal/exchange`
- GET `/api/v1/patient-portal/appointment`
- GET `/api/v1/patient-portal/csrf`
- POST `/api/v1/patient-portal/logout`

PostgreSQL remains available. Set `FIREBASE_PATIENT_PORTAL_BASE_URL` to the exact
portal origin and include it in `FIREBASE_ALLOWED_ORIGINS`. Production/staging
require HTTPS. Missing portal configuration gives `PORTAL_NOT_CONFIGURED` (503);
there is no production localhost fallback. Browser acceptance should use HTTPS.

## Browser session security

Exchange requires JSON and the exact portal Origin, resolves only the submitted
canonical grant token, and builds the redacted appointment response before
committing its new session. It sets `__Host-clinic_portal_session` with Secure,
HttpOnly, SameSite=Strict, Path=/ and no Domain. Grant and session credentials are
not included in JSON. All responses inherit no-store and no-referrer headers from the application.

Appointment access uses only that cookie; bearer tokens, clinic headers and body
identifiers cannot select a different patient. Duplicate or malformed session
cookies are rejected. An explicit Origin must match the portal even if it is an
otherwise allowed admin origin. CSRF issuance requires the portal Origin. Logout
checks origin, JSON, current session and session-bound CSRF and revokes the session
in one conditional transaction, then clears the matching cookie.

The existing durable limiter uses the direct transport address, with exchange at
ten requests per minute. Forwarded headers cannot change the bucket. CSRF CORS
preflight permits the dedicated header. Unknown query parameters and extra
exchange/logout body fields are rejected by strict request contracts.

## Current appointment and queue data

The read model validates referenced clinic, doctor, service, queue session and
queue entry ownership. It shows actual quoted fee/currency, configured clinic
contact/address, current doctor/service labels, appointment-local slot times and
queue-session-local dates/times. Retained SQL masking/address helpers are shared
unchanged. Patient IDs, full phone numbers, emails, internal event details and
other patients' information are excluded from the strict response DTO.

Queue state includes the patient's actual token number, current token and count
of earlier WAITING/CURRENT entries in that clinic/session. Cancelled entries are
excluded. More than one CURRENT entry fails closed as inconsistent. Queue query
reads and aggregate counts commit under the existing clinic writer gate, and the
deployment index includes clinic, session, status and token number. No whole-queue
patient details are loaded into the response. Closed/cancelled historical rows
remain readable while grant/session authority is valid.

Capabilities follow registered action modules and current appointment/queue state.
ADR061 adds [OTP verification](NATIVE_PORTAL_VERIFICATION.md); ADR062/063 add
[cancellation](NATIVE_PORTAL_CANCELLATION.md) and
[rescheduling](NATIVE_PORTAL_RESCHEDULING.md). Disabled modules advertise no action.
Failed read-model construction creates no session and sets no cookie.

## Verification and pending scope

Final HTTP and grant/session integration passes 33/33 (67.35s): twelve public
route/read cases plus all twenty-one grant/session regression cases. It covers
secure cookie flags and redaction, local-time/quoted-fee presentation, ignored
client clinic headers, strict inputs, missing/malformed/duplicate cookies, exact
origin, atomic CSRF logout, preflight, missing configuration, read-model rollback,
durable throttling despite forwarded-header spoofing, cancelled/inactive historical
references, absent services and actual queue counts with multiple-CURRENT rejection.

The first queue test caught the missing mandatory clinic gate write for aggregate
queries. Exchange/read now commit that gate after all reads, preserving the
existing query phantom protection. No guard or timeout was relaxed. Test records
are scoped synthetic fixtures in local Auth/Firestore; production behavior uses
stored data.

Workspace build 12/12, lint 20/20, strict typecheck 24/24, native units 60/60 and
retained API units 155/155 pass. OpenAPI has 123 operations; all earlier paths and
schemas are semantically unchanged after removing the four added portal routes,
their DTOs and cookie security scheme. Route count is not overall completion.

The actual exported Functions transport journey passes: a scoped synthetic grant
for a real API-created appointment is exchanged, the secure cookie and redacted
DTO are checked, appointment and CSRF reads succeed, logout returns 204 and the
same cookie subsequently receives 401. Prior runtime journeys also pass with live
provider calls disabled. The test supplies cookie headers explicitly; it does not
prove browser cookie storage or UI acceptance. The local host uses Node 26 while
the configured cloud target is Node 24; scheduled recovery and cloud index/IAM/
performance acceptance remain pending.

Prepared actions/options are covered by ADR062/063; ADR064 adds
[notification link delivery/activation](NATIVE_APPOINTMENT_NOTIFICATIONS.md).
Scheduled reminders, full workflow registration, browser acceptance and cloud
index/IAM/performance acceptance remain required. These four endpoints alone do
not complete the Firebase backend or the full patient portal.
