# Native Firebase Inbox and live updates

The backend adds these seven retained operations to the existing manual/template
send, takeover and delivery APIs:

| Method | Route under `/api/v1`         | Behavior                                                                      |
| ------ | ----------------------------- | ----------------------------------------------------------------------------- |
| GET    | `/conversations`              | Patient name/phone search, mode/status/handoff filters and cursor pagination  |
| GET    | `/conversations/assignees`    | Current active clinic staff                                                   |
| GET    | `/conversations/:id`          | Patient, ownership, latest message and actual upcoming slot/queue appointment |
| GET    | `/conversations/:id/messages` | Chronological message pages with timestamp/ID tie-breaking                    |
| POST   | `/conversations/:id/assign`   | Assign an active local user or clear assignment                               |
| POST   | `/conversations/:id/read`     | Reset local unread state with transactional concurrency protection            |
| GET    | `/conversations/events`       | Tenant-scoped SSE invalidation and heartbeat stream                           |

Use the session-bound bearer token and `X-Clinic-Id` selection header. The header
does not grant membership. Current user/session, membership, clinic status, plan
and permission are checked server-side. Doctor accounts cannot use clinic-wide
Inbox APIs even with a read override. Assignment target membership and active
identity are checked in the same conditional commit as conversation, audit and
durable event updates. Repeated already-read actions do not generate a feedback
loop. Fresh inbound messages and unread reset serialize on the conversation and
clinic gate.

The public DTOs exclude private provider payloads, connection credentials,
outbound job state and bot context. Display payloads use an explicit allowlist;
SYSTEM OTP/portal-link descriptors and text are redacted. Public failure codes
and delivery status remain visible, without provider error text. Manual staff
messages retain their sender identity in the same conversation history.

SSE sends `connected`, `conversation` and `heartbeat` frames. Conversation data
contains only the existing live-event contract: `type: CONVERSATION_UPDATED` and
`occurredAt`. It is a coalesced full-Inbox invalidation; the retained client already
refetches the list and selected thread when conversation ID is absent. There is
no promise of replaying every historical event. Every connection/reconnection
invalidates immediately so clients recover missed updates by reading current
state. No phone numbers, message text or foreign clinic IDs are streamed.

Every two seconds the server checks current authorization and the durable clinic
document revision, including the conversation fence maintained by message and
status writers. Patient/team changes also refresh displayed names. At 15-second
heartbeats the Firebase token is reverified for provider revocation/disabled state.
Revoked access emits a redacted error and closes the stream. Streams close after
100 seconds within the Function's 120-second timeout; disconnect and backpressure
stop work. There is no process-local event bus or unbounded listener registry.

The checked-in conversation/message indexes must be deployed. Default-deny
Firestore rules remain unchanged; clients access this data through authorized
Functions. Real streaming behavior, proxy buffering, polling cost and provider
credentials/IAM are commissioning checks. No real WhatsApp message was sent by
the emulator tests. Frontend deployment/configuration remains separate.

For real-provider acceptance, use an operator-configured Meta test connection and
a specifically authorized recipient. Verify a signed inbound message appears
once in Inbox, delivery/read callbacks update the same message, manual/template
sends follow the current window policy, HUMAN takeover suppresses workflow
responses and another clinic cannot observe the conversation or stream. Record
only redacted IDs/status/timestamps, never access tokens or message credentials.
Real-provider acceptance is pending until that setup and test are completed.

Local verification: affected WhatsApp integration 160/160 across seven suites;
final focused Inbox 14/14; workspace unit checks pass (native 65, shared contracts
105, retained API 155 and Admin 213 cases). Workspace build 12/12, lint 20/20 and
typecheck 24/24 pass. Actual exported Functions Inbox/history, signed delivery
READ status, assignment, unread reset and SSE refresh pass along with prior
runtime journeys. Old runtime fixtures with nonexistent staff senders were repaired
using actual local staff/session references; the API continues to reject dangling
sender references. OpenAPI adds seven operations (139 total) without changing any
prior operation/schema. The Windows emulator uses Node26; deployed Node24, real
Meta/provider/browser/IAM/Scheduler/index and streaming cost acceptance are not
claimed by these checks.
