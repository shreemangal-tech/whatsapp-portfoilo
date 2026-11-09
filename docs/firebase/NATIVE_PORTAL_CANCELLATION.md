# Native patient portal cancellation

ADR062 adds two routes on the retained shared contracts:

- POST `/api/v1/patient-portal/actions/cancel/prepare`: empty JSON body; returns
  a bounded action intent with HTTP 201.
- POST `/api/v1/patient-portal/actions/cancel/commit`: `{ intentId }` and a UUID
  `Idempotency-Key`; returns `{ action: 'CANCEL', status: 'CANCELLED' }`.

Both require the current secure portal session, exact configured Origin, JSON,
session CSRF, current grant/patient/clinic/appointment entitlement, and fresh OTP
step-up. The actual VERIFIED challenge must still match that session, grant,
current phone and verification configuration. A synthetic session timestamp is
insufficient. Browser-supplied patient, appointment or clinic IDs are rejected.

Preparing does not cancel or reserve anything. It binds the current appointment
and queue snapshot to that session and grant for at most five minutes. Commit
checks the snapshot again and rejects stale confirmation after staff changes.
Only future HELD/CONFIRMED appointments are eligible; queue patients must still
be WAITING. Reception calling the patient invalidates the prepared cancellation.

Commit uses the existing atomic domain plan: appointment cancellation, linked
queue entry, reminder invalidation, event and audit are committed with intent
consumption and the idempotency result. PATIENT events identify the actual portal
session without fabricating a staff actor or automation job. Grant expiry may
shorten after cancellation and cannot be extended by it.

Same session/key/intent retries return the stored redacted result after current
security authorization. A changed intent under the same key conflicts. A consumed
intent cannot run again with a different key. Session revocation, grant rotation,
recipient/configuration changes and expired step-up still reject a replay.

The application advertises cancellation only when the module is configured and
the current appointment is eligible. ADR063 adds
[rescheduling](NATIVE_PORTAL_RESCHEDULING.md) through the shared action service.
PostgreSQL is preserved. No provider call occurs inside a cancellation transaction.

## Verification

Final cancellation integration passes 17/17 (74.51s). The five retained portal
verification/read/access and patient slot/queue domain suites pass 92/92 in the
affected run. Together these cover 109 current cases across separate runs; this
is not a claim that a new full native regression ran. Integration uses real native
booking, Auth/Firestore, approved-template OTP delivery through an injected
transport, and HTTP prepare/commit. No live Meta messages are sent.

The first affected run passed 107/108; the cancellation replay comparison counted
an internal `_commitFence` refresh from the intervening portal read as a domain
change. The semantic comparison now excludes only that internal field. The final
17-case run passes and also tests the separate five-minute code and ten-minute
step-up boundaries. No production guard, timeout or concurrency assertion changed.

Native build, lint, strict typecheck and units (63/63) pass. Actual exported
Functions runtime smoke passes, including cancellation prepare/commit rejection
for a valid but unverified portal session and prior journeys with live provider
disabled. Runtime uses host Node 26, not deployed Node 24; scheduled recovery
timers, browser cookies/UI and real provider delivery are not accepted here.
OpenAPI contains 127 operations; this is not a completion percentage.

ADR064 adds [notification links/delivery](NATIVE_APPOINTMENT_NOTIFICATIONS.md).
Scheduled reminder dispatch, complete automatic
workflow registration, temporary-record cleanup, browser and production cloud
acceptance remain pending under the full Firebase objective.
