# Native portal OTP verification

ADR061 adds POST `/api/v1/patient-portal/verification/request` and POST
`/api/v1/patient-portal/verification/verify`. Both require a current portal cookie,
exact portal Origin, JSON and session-bound CSRF. Patient/clinic/appointment/phone
come from the current session/grant and stored records. No client recipient ID is
accepted. PostgreSQL remains available.

## Explicit configuration and approved delivery

Configure all three values together:

- `FIREBASE_PORTAL_OTP_PEPPER`: canonical base64url encoding of 32 random bytes.
- `FIREBASE_PORTAL_OTP_TEMPLATE_NAME`: the configured provider template name.
- `FIREBASE_PORTAL_OTP_TEMPLATE_LANGUAGE`: its exact language code.

Portal origin configuration and the WhatsApp encryption keyring are also required.
Partial or invalid configuration fails startup. With no verification configuration,
the endpoints return a stable unavailable error. No sample key/template, plaintext
test-code response or verification bypass exists in production code.

Requesting a code rechecks current appointment and WhatsApp plan access, provider
readiness/claims and a trusted catalogue containing that exact active, approved
AUTHENTICATION template. The current template binding/content hashes are captured
and checked again before dispatch. The existing authentication-template adapter
owns provider-specific message formatting.

One conditional commit creates the challenge, encrypted code, resend budgets,
SYSTEM message/outbound job, conversation event and patient audit. A neutral shared
conversation identity helper creates missing conversations without fabricating
inbound activity, and preserves existing HUMAN/BOT ownership. Explicit patient
security requests can use the approved authentication template outside the normal
conversation window and during HUMAN mode; ordinary BOT reply rules are unchanged.

## Secrets and temporary authority

Codes use the retained cryptographic random six-digit generator and a challenge-
bound peppered HMAC. Only a ciphertext and HMAC are stored privately. Encryption
uses tenant/challenge/purpose AAD and the existing versioned credential keyring.
Public challenge responses include only ID, expiry and masked destination.
Message content, audit records, JSON responses and failure text contain no code.
Decrypted code exists only in the worker's provider-call input.

The current pending challenge is session-bound and expires within five minutes,
session absolute expiry and grant/current appointment retention. Failed attempts
commit before rejection and lock the challenge after five guesses. Successful
verification is single use and grants at most ten minutes of step-up, within the
same session/grant boundaries. Other sessions, changed patient phone, grant
rotation, superseded challenges and configuration changes cannot reuse it.

Resend policy is durable: one minute cooldown, at most three requests per session
in fifteen minutes and five per appointment in twenty-four hours. New browser
sessions cannot reset the appointment budget. Concurrent requests/guesses use
conditional point-record commits, not process-local locks or unbounded scans.

## Durable worker and verification scope

The existing outbound worker supports a narrowly bound PORTAL_VERIFICATION origin
and AUTHENTICATION_TEMPLATE descriptor, with no fabricated staff actor or general
SYSTEM-send endpoint. Current session/grant/patient/plan, recipient, connection,
provider claims, approved template and challenge/configuration checks precede a
send lease. Known rejections retry with the same code; unknown outcomes remain
quarantined for evidence-based reconciliation and are never resent blindly.
Existing immutable delivery ownership also applies to SYSTEM authentication status
callbacks. Explicitly failed queued SYSTEM messages cannot be revived.

Focused initial integration passes 23/23 (78.72s). Final affected regression passes
208/208 across nine suites (474.83s), including all 28 expanded verification cases
and retained portal access/read, staff outbound, BOT, reception handoff, approved
template outbound and webhook intake/processing cases. It additionally proves a
signed READ callback for SYSTEM authentication, verification rejection after phone/
configuration/grant changes, absolute session bounds and no revival of failed
queued SYSTEM intents. No timeout or concurrency assertion was relaxed.

Final native units pass 63/63 and retained PostgreSQL API units pass 155/155.
Workspace build (12 tasks), lint (20 tasks) and typecheck (24 tasks) pass.
Actual exported Functions runtime smoke passes, including protected OTP request
rejection when provider/template readiness is unavailable and rejection of an
unknown verification challenge, plus the existing portal and WhatsApp journeys.
This emulator runtime uses host Node 26; deployed Node 24 and scheduled recovery
timers were not accepted here. The generated OpenAPI contains 125 operations.

Synthetic local Auth/Firestore fixtures use a stub provider transport; no real
Meta messages are sent by tests. Public mutation capabilities follow registered
action modules and current appointment/queue state.

ADR062/063 add [cancellation](NATIVE_PORTAL_CANCELLATION.md) and
[reschedule actions/options](NATIVE_PORTAL_RESCHEDULING.md). ADR064 adds
[notification links/activation](NATIVE_APPOINTMENT_NOTIFICATIONS.md). Scheduled
reminders, full workflow registration, cleanup, browser and real cloud acceptance
remain pending.
