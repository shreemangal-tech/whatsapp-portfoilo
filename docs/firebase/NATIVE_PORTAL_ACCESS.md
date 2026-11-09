# Internal Firebase portal access foundation

ADR059 adds grant, session and request-security primitives for the patient portal.
PostgreSQL remains available. Its canonical credential functions and policy
constants now come from the same shared security package with unchanged values.
Public exchange/read/CSRF/logout handlers are added by ADR060; see
[public portal reads](NATIVE_PORTAL_READS.md). This foundation package does not
enable notification link delivery.

## Grants and current ownership

Issuance requires current staff APPOINTMENT_WRITE authority or a verified BOT
inbound source belonging to the appointment patient. The staff primitive excludes
Doctor clinic-wide access; Doctor self-service scope is not widened by an override.
All appointment/patient/queue references are checked within the same conditional
transaction. No patient or clinic identity from a browser body is accepted.

Grant records and global token lookups contain hashes of canonical random 256-bit
credentials. Raw credentials are returned only to the internal issuing caller;
they are not stored or audited. Links require an explicit configured HTTPS origin,
with HTTP allowed only for local emulator origins. The token goes in the `/a`
URL fragment, never the query string.

A clinic-scoped per-appointment pointer selects the active and staged pending
grant. Active rotation revokes earlier active/pending grants and immediately
invalidates their session authority through pointer revalidation. Staging a
pending replacement preserves the existing active link and sessions and revokes
only an earlier pending replacement. Pending tokens cannot exchange for a session.
ADR064 adds notification-bound activation from captured delivery evidence.

Grant retention ends seven days after the appointment end or, for queue bookings,
the real queue-session end. Current retention is checked again when the appointment
changes; a link cannot extend its originally issued expiry. Staff revocation also
works when the patient has become inactive.

## Sessions and request security

Exchange accepts only the shared strict portal-token body. It resolves clinic,
patient and appointment from the hashed lookup and current grant, creates a new
hashed session, and rechecks current clinic/patient status and appointment plan
access. Each subsequent internal session read repeats these current checks. A
session lasts at most twelve hours, the grant expiry and current appointment
retention. It expires after thirty idle minutes and touches activity at five-minute
intervals. Future/inconsistent timestamps and revoked sessions are rejected;
logout is idempotent.

CSRF issuance requires the exact configured origin and current session. Only its
hash is persisted, for at most thirty minutes and the absolute session boundary.
Mutation authorization requires that origin, JSON content type and the current
session-bound CSRF token, compared using a constant-time hash check. Protected
mutations additionally require a verified step-up within ten minutes. This package
provides no method to fabricate verification and performs no appointment mutation.

## Verification and remaining work

Focused Auth/Firestore integration passes 21/21 (43.12s). It covers hashed-only
storage, scoped staff and verified-patient issuance, current RBAC and Doctor
restriction, foreign-tenant grants in a corrupted token lookup, rotation and
pending replacement, concurrent rotation, revocation racing session creation,
revocation with an inactive patient, rollback, exact idle/absolute expiry,
periodic touch, logout, current clinic/patient/plan checks, current appointment
retention, queue-session retention, CSRF origin/content/session/rotation/expiry,
required step-up and rejection of extra client authority fields.

The initial integration exposed transaction `_commitFence` metadata in stored
records. Persistence readers now strip transport metadata like existing native
readers; public request contracts retain strict unknown-key rejection. No tenant,
permission or expiry guard was relaxed. Fixtures use real local Auth/Firestore,
isolated clinic records and the existing appointment and signed-inbound services.
Production code has no seed-data dependency.

Workspace build 12/12, lint 20/20, strict typecheck 24/24, native units 60/60 and
retained API units 155/155 pass. The native units include seven explicit portal
origin cases; retained API credential tests exercise the extracted shared crypto
functions. Public HTTP/OpenAPI operations are unchanged. No browser/public portal
E2E is claimed for these unregistered internal primitives.

Existing exported Functions runtime smoke also passes with live provider disabled.
It verifies the existing handlers and shared bundle; it does not register a portal
consumer or test a public portal journey. The local host uses Node 26 rather than
the configured cloud target Node 24. Scheduled recovery and cloud acceptance are
still pending. Existing Firestore rules deny direct client access to all records;
the new grant/session collections remain server-only.

ADR061 adds [OTP verification](NATIVE_PORTAL_VERIFICATION.md); ADR062/063 add
[prepared cancellation](NATIVE_PORTAL_CANCELLATION.md) and
[rescheduling](NATIVE_PORTAL_RESCHEDULING.md). ADR064 adds durable
[notification staging/delivery/activation](NATIVE_APPOINTMENT_NOTIFICATIONS.md).
Scheduled reminders, cleanup, full workflow/browser/cloud acceptance remain
required by the full backend objective.
