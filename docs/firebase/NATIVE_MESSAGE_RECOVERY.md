# Message recovery implementation

`POST /api/v1/operations/messages/:id/replay` implements the retained ordinary-
message contract under ADR076/077. It requires current WHATSAPP_MANAGE access,
a strict empty body and clinic-scoped UUID lookup, returning 201 with the selected
failure ID and QUEUED status. A per-operator rate limit bounds retry requests.
PostgreSQL remains available and unchanged by this package.

Demonstrably unsent failures reuse the persisted message/outbox pair: terminal
FAILED state, no pending work/lease, no provider ID/acceptance timestamp, and
rejected/not-started message state. Counter overflow, corrupted descriptors and
foreign resources fail before queuing. UNCERTAIN outcomes cannot enter this path.

Provider-accepted delivery failures require a settled accepted transport, a current
failed message and matching processed signed failure evidence. Recovery creates a
fresh message/outbox UUID and Graph correlation ID, leaving original provider IDs,
delivery routes and messages intact. A conditional predecessor-to-child link
permits one child per failed attempt. A failed child can be recovered through that
child. The failure directory skips superseded failures while filling its page.

Each replay retains original content/sender and root origin authority. The
recovering operator is recorded separately and checked again during dispatch.
Current permissions, tenant, HUMAN/BOT mode, patient, connection, messaging window,
template, challenge and appointment rules still apply. Only the revision of the
same connection can be recaptured after repair. Dispatch rechecks the predecessor
failure and immutable lineage before sending; a historical delivery received
before dispatch cancels the pending retry. Historical callbacks after dispatch
remain attached to their own message and provider route.

Confirmation jobs retain their original message/grant authority and separately
track the current recovery message. Old callbacks cannot settle that new attempt.
Existing active portal grants are reused. Unexpired portal verification challenges
and BOT response receipts similarly retain their original authority. Reminder-
origin sends are rejected here and use their dedicated ADR078 reminder replay
endpoint and policy lifecycle.

Processed provider facts now retain the reported provider status separately from
the projected message status, so a late SENT event that leaves a message FAILED
cannot serve as failure proof. Legacy facts use their retained raw event; new
minimal proof survives raw-payload retention. Queuing, Inbox invalidation and
OPERATION_REPLAY_QUEUED audit share one conditional commit. Provider calls remain
in the existing worker. The worker's send claim writes the shared clinic query
gate when it checks replay evidence, preventing a concurrent delivery update
from invalidating the failure check unnoticed.

Affected recovery/outbound/confirmation/portal integration passes 129/129 across
five suites (490.19s). Final accepted recovery, template transport and failure
directory integration passes 59/59 across three suites (165.98s), including all
14 accepted-recovery cases. Workspace unit tasks 17/17 (native 82 tests), lint
20/20, typecheck 24/24 and build 12/12 pass, alongside six parity guard cases.
Retained SQL operations passes 5/5 after 32 fresh disposable migrations; existing
data is untouched and the temporary Docker project was removed.

Full verification is recorded in `docs/IMPLEMENTATION_STATUS.md`. Local transports
inject provider outcomes; no real recipient or live provider is used. Exported
Functions tests check handler registration/authentication and missing-resource
behavior with providers disabled; positive recovery is tested through real
emulator persistence and the outbound worker. Local Node26, deployed Node24,
frontend/browser and real provider acceptance remain separate.

The current parity register has 154 native operations, 10 missing retained routes
and two unresolved template-processing contracts. ADR078/079 add reminder replay
and retention. Deletion and metrics APIs remain pending.
Cloud, frontend and live provider acceptance remain separate.
