# Native operational visibility and recovery

ADR075 implements the first operational package:

- `GET /api/v1/operations/failures`
- `POST /api/v1/operations/webhooks/:id/replay`
- `POST /api/v1/operations/messages/:id/replay` (ADR076/077)
- `POST /api/v1/operations/reminders/:id/replay` (ADR078)
- `POST /api/v1/operations/retention/run` (ADR079)

All five retained operational APIs are implemented. Reminder recovery covers
pre-transport failures and safely isolated transport retries; retention clears
only eligible old raw payloads and preserves minimal failure proof. See
[reminder recovery](NATIVE_REMINDER_RECOVERY.md) and
[payload retention](NATIVE_PAYLOAD_RETENTION.md). PostgreSQL remains available.

Ordinary-message recovery handles demonstrably unsent failures and separately
identified attempts after signed provider delivery failures. Original provider
history remains intact and late historical callbacks cannot settle the fresh
attempt. See [message recovery](NATIVE_MESSAGE_RECOVERY.md) for current evidence.

The directory requires current DASHBOARD_READ and independently limits failed/
uncertain outbound messages, failed reminders and failed webhooks to 25 by default,
100 maximum. Results use current scoped patient/appointment references and stable
failure codes, excluding provider payloads and reminder-origin messages from the
ordinary-message section. Message queries page over matching failures until the
requested ordinary-message page is filled; total reads can include excluded
reminder messages. Authorization is checked again before results are returned.

Webhooks keep their native signed-payload hash, event key and SHA256 deduplication
ID. Failed rows receive immutable server-only lookup references under
`clinics/{clinicId}/operationalWebhookRefs/{uuid}`. The directory materializes only
selected references in a conditional commit, validating current source ownership
and rejecting conflicting/colliding references. Existing references need no
writes. This is lookup metadata, not a replacement event or transport attempt.

Retained UUID replay requires current WHATSAPP_MANAGE, validates the lookup and
source again, and delegates to the same durable processor used by native SHA retry
routes. Queue and OPERATION_REPLAY_QUEUED audit commit together. Concurrent
operators cannot queue the same terminal failure twice. Pending/recovered,
suppressed, payload-free or overflowing-counter records are not replayable.
Workers still revalidate current clinic/connection authority and deduplicate
already-persisted inbound work. A queued replay can safely become suppressed if
the clinic/connection changed.

Native directory/replay plus retained webhook-processing integration passes 26/26
(89.92s), including eight new operational cases. Tests cover actual persisted
processing/transport failures, all three failure categories, opaque lookup
integrity, independent-client contention, current permissions/tenant isolation,
retry guards, HTTP contracts, uncertain sends and paging past reminder messages.
Native units pass 82/82, including namespaced ID/query checks.

Retained PostgreSQL operations integration passes 5/5 (42.56s), with its recording
queue adapters and real isolated persistence, after all 32 fresh migrations. The
temporary Docker project was removed; the existing database was untouched.
Workspace unit tasks 17/17, lint 20/20, typecheck 24/24, build 12/12 and six parity
guard cases pass. Exported Functions runtime passes directory/UUID replay through
the registered trigger, stale-connection suppression after number replacement
without duplicate inbound messages, and prior journeys with live providers
disabled. The local runtime uses Node26; deployed Node24 acceptance is pending.

Cloud index/IAM/cost/Node24 and real provider/browser acceptance remain release
gates. See [current parity](CURRENT_API_PARITY.md) for the exact remaining routes.
