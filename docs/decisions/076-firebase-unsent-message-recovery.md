# ADR 076 — Recovery of demonstrably unsent messages

Status: recovery foundation verified locally; retained route remains pending.

Follow-up: ADR077 completes accepted-provider ordinary-message recovery and exposes
the retained message route. The foundation-only scope and verification below are
historical; reminder recovery remains a separate work package.

Keep the full operational recovery scope. Implement the known-unsent path first,
then accepted-provider failure attempts and reminder recovery before declaring
retained message/reminder replay complete. Do not mount a partial retained API or
remove its parity acknowledgement yet.

Retry a terminal failed outbox/message pair only when both have no provider ID or
accepted-send timestamp, the message is rejected/not-started, and no work/lease is
pending. Reuse current origin-specific authorization and one shared outbound
message/descriptor identity validator. Preserve the original content and sender;
capture the authenticated operator separately as recoveryActor, rechecking that
operator's WHATSAPP_MANAGE grant/session during dispatch. Ordinary staff retries
still require HUMAN mode, current recipient/connection and messaging policy.

One conditional commit resets the existing unsent transport/message state,
restores a non-reminder notification's settlement tracking if applicable, stages
the live Inbox update and records the operational audit. Provider calls remain
outside transactions. Concurrent recovery cannot enqueue two attempts.

Accepted provider outcomes and UNCERTAIN/DISPATCHING states cannot enter this
path. Accepted-provider failures require a separate fresh transport attempt with
historical callback isolation; that remains required work. Reminder-origin sends
must use their dedicated recovery/policy checks. PostgreSQL remains intact.

Verification: initial affected regression 123/123 across recovery/outbound/
templates/appointment notifications (348.86s). Final focused recovery passes 9/9
(20.92s), including cross-client contention, original sender preservation,
operator revocation, BOT recovery, confirmation/grant settlement, current mode,
uncertainty/acceptance guards, isolation/descriptor corruption and counter safety.
Workspace units 17/17, lint 20/20, typecheck 24/24 and build 12/12 pass; final
native lint/typecheck also pass. Exported Functions regression passes all prior
journeys with live providers disabled. The recovery foundation is exercised by
the direct persistence/worker tests; no new public handler is exposed. Local
Node26/cloud Node24/browser acceptance remain separate.
