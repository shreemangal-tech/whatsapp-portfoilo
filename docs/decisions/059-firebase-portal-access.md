# ADR 059 — Native portal grants and session authority

Status: Accepted; internal grant/session integration verified locally.

Preserve PostgreSQL and share its canonical 256-bit credential generator and
SHA-256 storage hash. Add private native grant/session/CSRF primitives before
issuing patient links through notification delivery or registering public portal
routes. Require explicit valid portal origin configuration; no production
localhost fallback is introduced.

Grant issuance requires current staff appointment-write authority or a verified
patient inbound source owning the appointment. Derive every scope from those
records. Queue access retention uses the actual queue session end plus seven
days. Store hashes only. One per-appointment pointer chooses the current active
and staged pending grant; rotation/revocation invalidates existing sessions by
pointer revalidation, without unbounded session-update transactions. Staging a
replacement preserves the current active link. Notification-bound pending-grant
activation is not exposed until its delivery proof exists.

Session exchange accepts only a canonical portal token. Sessions are hashed,
last at most twelve hours and the current grant retention boundary, expire after
thirty idle minutes and touch at five-minute intervals. Every access rechecks
current clinic, appointment, patient, plan, grant and active pointer. Session
scope never accepts clinic/patient IDs from a request. CSRF requires exact origin,
JSON content type, a current session-bound hash and a thirty-minute bound. Mutation
authority requires a recent verified step-up; no synthetic verification setter is
provided here.

Public cookies/routes/read models, OTP delivery/verification, action intents and
atomic cancel/reschedule, notification staging/activation, recovery and full cloud
acceptance remain required by the backend goal. These internal primitives alone
do not make a patient portal or usable delivered appointment link complete.

Final isolated Auth/Firestore integration passes 21/21 (43.12s), including a
revocation racing session creation and a valid foreign grant in a corrupted token
lookup. The initial suite exposed conditional-writer metadata in persisted
records; private persistence readers now strip that metadata consistently with
existing native readers. Public token/request schemas remain strict. See
`docs/firebase/NATIVE_PORTAL_ACCESS.md` for verification limits.
