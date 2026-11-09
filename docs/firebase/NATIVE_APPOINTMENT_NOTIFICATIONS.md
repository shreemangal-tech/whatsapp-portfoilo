# Native appointment confirmations and portal-link delivery

ADR064 adds authenticated GET `/api/v1/appointments/:id/notification` and POST
`/api/v1/appointments/:id/send-new-link`. Read/write appointment permissions are
rechecked from current clinic membership. Doctor accounts do not receive clinic-
wide access through these routes. Extra query/body authority fields are rejected;
an empty resend body is supported. Responses use the retained notification status/
dispatch contracts and never contain a bearer token or portal URL.

## Automatic durable work

New CONFIRMED booking, confirmation and reschedule commits create a notification
intent with the domain event and clinic-scoped latest-intent pointer. Its stored
snapshot binds patient, doctor/service, booking mode, current status/timing,
quoted terms, booking reference, queue references and update version. Stale,
cancelled or superseded intents cannot send or activate a replacement link.
Existing historical appointments can obtain a new intent through staff resend.
PostgreSQL remains available.

`appointmentNotificationReady` stages a narrowly authorized SYSTEM outbound job
through the existing messaging worker. `appointmentNotificationRecovery` drains
at most 25 due intents per pass. Origin/keyring, connection and approved-template
blockers persist as redacted failure codes with five-minute retry, bounded to ten
staging attempts. There is no provider effect in a domain/Firestore transaction.
Queued jobs remain recoverable while transport settles; poll times advance to keep
the bounded recovery queue moving. Quarantined/failed sends stop periodic polling.
A later signed success still enters evidence-based settlement without resending.

Inside the current messaging window, send text with the real clinic, doctor,
clinic-local appointment/session time, booking reference and private portal link.
Outside it, select a current approved UTILITY confirmation template with compatible
body mappings including PORTAL_URL. The actual provider fact and optional blueprint
must match; selection shares the retained SQL validation helper. Window, plan,
patient phone, current connection claims/revision and captured template bindings/
content are rechecked before the send lease. HUMAN mode permits transactional
SYSTEM confirmations without allowing automated BOT workflow replies.

## Link authority and secrets

Always stage a PENDING grant, preserving the previous active link. Raw grant tokens
are encrypted with the existing versioned keyring and tenant/notification/purpose
AAD. Only non-secret notification descriptors appear in messages/outbound records,
audits and public responses. Render/decrypt the link transiently for a claimed
provider attempt. Text delivery disables link previews.

Normal provider acceptance is captured before local projection. That projection
activates only the still-current pending grant and revokes the previous active
grant atomically with notification/message status. A newer request, appointment
change, recipient change or revoked grant prevents stale activation. Captured
external facts remain recorded even when current authority no longer allows link
activation; status records APPOINTMENT_LINK_NOT_ACTIVATED in that case.

Unknown transport outcomes are quarantined and cannot be blindly resent. Signed
status processing can independently establish immutable message ownership and
settle a send. `appointmentNotificationDeliverySettled` and bounded recovery then
check the stored job, acknowledged message and matching non-conflicted provider
route before activating the link. Failed-delivery evidence cannot activate it.
Known rejected retryable requests use the existing bounded transport retry and
the same encrypted link. Final/uncertain failures stay visible; staff can explicitly
request a new link.

## Verification

Initial focused Auth/Firestore integration passes 20/20 (64.84s). Expanded affected
integration passes 172/172 across seven suites (570.87s), including 24 confirmation
cases, native appointment and token-queue concurrency, staff/template outbound,
OTP and portal reschedule regressions. It verifies signed recovery of unknown
outcomes, paused approval, encryption rollback and unconfigured portal blockers.
Final focused verification passes 25/25 (83.29s), including quarantined polling
cessation with later signed recovery and an unchanged approved template refresh.
The final affected native build/lint/typecheck also pass after those refinements.

Workspace build (12 tasks), lint (20 tasks), typecheck (24 tasks), native units
65/65, retained API units 155/155 and shared contracts 104/104 pass. Earlier
OpenAPI contracts and Firestore indexes are semantically preserved apart from two
new routes/DTOs and one recovery index. Tests use actual native domain/Auth/
Firestore services and an injected provider transport. No live WhatsApp messages,
deployment or production data changes occur.

Actual exported Functions runtime smoke passes: a real API booking creates an
intent and invokes the notification trigger, the unavailable live provider yields
a durable redacted blocker, and authenticated status/resend routes return the
expected contracts. Existing portal and WhatsApp runtime journeys also pass.
Successful delivery, signature recovery and activation use injected-transport
integration; the runtime does not send real messages. The local host uses Node 26
while deployment targets Node 24. Pub/Sub was not started, so scheduled timer/IAM
acceptance is not claimed. OpenAPI contains 132 operations, not an overall backend
completion percentage.

Scheduled reminder dispatch is the next package; timing/invalidation already
exists. Full deterministic consumer registration, remaining Inbox/dashboard/
deletion/API parity, private-record cleanup, frontend/browser and real provider/
cloud/Scheduler/IAM acceptance remain pending under the full backend objective.
