# ADR 069 — Register the deterministic Firebase receptionist consumer

Status: accepted; locally verified.

Connect the verified booking/appointment/information/handoff coordinator to stored
automation jobs through Firestore triggers and bounded scheduled recovery. Reuse
the transactional executor and outbound adapter; do not introduce controller
business logic, another state machine, a fabricated staff identity or AI.

Use an explicit 32-byte workflow signing key from Secret Manager. A configured
live provider requires the key at startup. Receive-only deployments may omit it;
pending work then records a visible bounded configuration failure rather than
fabricating a response. Key rotation invalidates old menu signatures safely.

The worker respects persisted next-attempt times and original per-conversation
ordering, redirects a later job to its pending head, and bounds migration/processing
steps per invocation. Retry transient failures with a stable sanitized code and
bounded attempts. Terminal failures leave the pending queue and remain observable
for operator review. A persistent recovery cursor prevents a blocked clinic from
starving others. Duplicate triggers cannot repeat transactional domain effects.

Retain existing tenant, current connection/recipient, messaging-window, feature
and HUMAN suppression checks. Test registration/configuration, ordered recovery,
concurrent dispatch, missing configuration and terminal/transient failures, along
with the retained booking/appointment/information/handoff journeys.

Affected integration passes 75/75 across five suites (340.50s); final worker and
booking checks pass 27/27 (109.61s), including a corrupted legacy queue's inability
to modify another clinic. Workspace units pass all 17 tasks (native 71), workspace
build all 12 tasks, native lint/typecheck and actual exported Functions smoke pass.
The runtime consumer rejects requeued suppressed webhook provenance without a
reply. Live provider, deployed Node24 timers/IAM/index and browser acceptance
remain commissioning gates.
