# Internal patient reception handoff

ADR058 extends the internal Firebase coordinator with Talk to Reception and the
explicit global text intents `reception`, `human`, `agent` and `talk to reception`.
These intents work while reviewing a booking or appointment, without consuming
its confirmation. Appointment details also offer a current signed reception
choice. Signed choices remain bound to the current clinic, patient,
conversation, workflow state, menu revision, BOT epoch and expiry. PostgreSQL
remains available. No public workflow trigger is registered by this package.

## One committed request

The ordered executor verifies the real signed inbound source and current BOT
authority before staging a handoff. One conditional commit writes the HUMAN and
HANDOFF state, clears the booking draft and selected appointment fingerprint,
rotates the automation epoch, records the patient audit, settles the source and
stages one fixed SYSTEM acknowledgement. It leaves the request unassigned to any
staff user. A failed commit leaves the previous BOT state and pending input intact.

The shared durable outbound record retains AUTOMATION origin with a HANDOFF
purpose. Existing records without purpose default to REPLY. HANDOFF accepts only
the fixed acknowledgement as TEXT, with no reply target or preview options. The
source-bound receipt includes purpose, content hash, original source epoch,
resulting HUMAN epoch and immutable delivery identity. There is no arbitrary
SYSTEM messaging endpoint or fabricated staff actor.

## Dispatch and staff ownership

The single acknowledgement can dispatch only in the precise unassigned
HUMAN/HANDOFF epoch created by its request. Staff takeover, repeated takeover or
BOT resume changes the epoch and invalidates the unsent acknowledgement. Current
clinic, plan, patient, source window, connection readiness and provider identity
claims are checked again with the send lease. Delivery callbacks use the same
immutable outbound ownership and SYSTEM sender identity as the worker.

All ordinary BOT responses continue to require BOT mode and their original
epoch. Earlier queued BOT replies cannot dispatch after handoff. Already
projected workflow inputs are suppressed when processed; subsequent inbound
messages are persisted and marked HUMAN_MODE without new automation work. A
staff member can resume the bot through the existing authorized operation; a
patient message does not resume it automatically.

Provider sends happen outside retryable transactions. Known provider rejections
use bounded retry; unknown send outcomes are quarantined for reconciliation and
never retried blindly. Replaying a completed workflow source creates no second
request, audit or acknowledgement.

## Verification and remaining scope

Final handoff integration passes 18/18 (60.22s). It covers the atomic transition,
SYSTEM sender and signed delivered callback, one concurrent send, duplicate source
execution, stale BOT outbound suppression, all four text intents while reviewing
a booking, pending and subsequent inbound suppression, staff takeover/resume,
current patient/clinic/window/connection checks, failed-commit rollback, foreign
and expired choices, purpose tampering, unknown-outcome quarantine, known-rejection
retry and the signed appointment-details choice without appointment mutation.

The 92-case affected run passed all retained BOT (26), information (14), booking
(18) and appointment (17) cases. Its two remaining failures were handoff assertions
using message status SENT instead of outbound-job status SUCCEEDED; these were
corrected. After adding the appointment-details choice, retained appointment again
passed 17/17. The final handoff repeat passes all 18 cases, including its complete
interactive transport fixture and signed delivery callback. No production guard,
test timeout or concurrency assertion was relaxed.

Tests use isolated real Auth/Firestore emulators, signed inbound callbacks and a
stubbed provider transport; no external Meta calls are made. Public workflow
registration and its public-flow E2E remain pending.

Workspace build 12/12, lint 20/20, strict typecheck 24/24 and native units 53/53
pass. Public HTTP/OpenAPI operations are unchanged; the purpose/receipt changes
are private persistence contracts with backward-compatible REPLY defaults.

Existing exported Functions runtime smoke passes with live provider disabled,
including prior BOT-origin, staff-template, delivery-ownership and takeover/resume
journeys. It does not register or exercise a public handoff workflow consumer.
The local Functions host uses Node 26 while the configured cloud target is Node
24; real cloud and scheduled recovery acceptance remain pending.

Consumer signing configuration, ordered dispatch/retry/recovery registration,
appointment/reminder SYSTEM intents, patient portal, remaining APIs/UI and cloud
acceptance are still required. Local integration of this internal coordinator does
not prove the complete Firebase backend or a public browser journey.
