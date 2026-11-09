# Human Handoff

WP-019 implements the deterministic BOT/HUMAN ownership boundary for a conversation.

## Patient-requested handoff

The global `reception`, `human`, and `agent` intents, and the root-menu reception action, switch the clinic-scoped conversation to `HUMAN`, set `bot_state` to `HANDOFF`, and record `handoff_requested_at`. The same inbound transaction writes an append-only patient-actor audit event and returns one acknowledgement. Every later inbound message is still persisted and increments unread state, but automation exits before running a state transition or creating a bot response.

## Staff operations

Authenticated clinic members with `CONVERSATION_WRITE` can:

- `POST /api/v1/conversations/:id/handoff`
- `POST /api/v1/conversations/:id/messages`
- `POST /api/v1/conversations/:id/resume-bot`

Conversation IDs are always combined with the clinic derived from the active membership. Switching modes is serialized with a PostgreSQL transaction advisory lock. Resuming clears the active handoff timestamp and starts a fresh root-menu context rather than restoring a stale booking draft.

Manual text can only be sent while the conversation is in `HUMAN` mode. It is stored in the same message history as `OUTBOUND`, `USER`, with the authenticated sender ID, and is staged durably before its BullMQ job is enqueued. The centralized WhatsApp messaging-window policy remains authoritative. A temporary queue failure leaves the message visible as pending with `OUTBOUND_QUEUE_UNAVAILABLE`; worker reconciliation retries it automatically after Redis recovers.

Handoff, manual-send, and resume actions are audited without duplicating message content into the audit record. The WP-020 inbox consumes these domain operations and adds tenant-scoped queries and live events.
