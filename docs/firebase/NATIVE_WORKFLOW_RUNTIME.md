# Deterministic receptionist runtime

The Firebase consumer connects the existing ordered booking, appointment,
information and patient-handoff coordinator to durable inbound automation jobs.
PostgreSQL remains available. No AI or additional state machine is introduced.

## Configuration

Set `FIREBASE_WORKFLOW_SIGNING_KEY` to 32 securely generated random bytes encoded
as 64 hexadecimal characters. Keep it in Secret Manager, separate from provider
credentials and access-token encryption keys. A live provider configuration cannot
start without this key. Receive-only deployments may omit it; pending automation
then records `WORKFLOW_NOT_CONFIGURED` with bounded retries. Never use a sample
key in production. Rotating the key safely invalidates older menu signatures.

## Processing

`whatsAppAutomationReady` reacts to pending Firestore job writes. The worker
redirects a later input to its conversation's pending head, respects persisted
retry deadlines and bounds its steps. The existing conditional transaction owns
the state change, appointment effect, source completion, audit and outbound reply.
Provider calls remain in the separate durable sender. Duplicate invocations cannot
repeat booking/cancellation/rescheduling effects.

`whatsAppAutomationRecovery` runs every minute and scans at most 25 pending jobs,
continuing from a persistent cursor before wrapping. Temporary failures retry up
to ten processing attempts with capped backoff. Terminal failures stop pending
work and retain a stable error code for review. Private exception messages are
not persisted in those codes. Successful recovery clears the prior failure code.

All coordinator checks remain active: signed webhook provenance and menu actions,
clinic/connection/patient scope, current plan and messaging window, fresh booking
availability, atomic appointment transitions and HUMAN suppression. Reception
handoff stages only the existing bounded SYSTEM acknowledgement. A worker retry
does not resend an uncertain outbound reply.

## Verification and commissioning

Local verification passes under ADR069 / FB-WHATSAPP-011H5: 75 affected integration
cases across five suites, final worker/booking 27/27, all 17 workspace unit tasks,
all 12 workspace build tasks, native lint/typecheck and actual exported Functions
smoke. The registered consumer rejects requeued suppressed webhook provenance
without a reply. The HTTP contract remains unchanged. Unified operator
failure/replay APIs and live provider acceptance are tracked separately.

Deploy the existing workflow query indexes, configure Scheduler invocation/IAM
and the signing secret, and verify the deployed Node24 worker with an approved
recipient. Emulator tests use signed sanitized fixtures and injected transport;
they do not establish real Meta delivery or cloud timer acceptance.
