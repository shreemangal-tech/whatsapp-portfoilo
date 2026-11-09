# Conversation State Machine

WP-015 establishes the deterministic automation boundary for inbound WhatsApp messages. The state engine has no AI or probabilistic dependency and runs in the same PostgreSQL transaction that persists an inbound message.

## State and context

Conversation state is one of the root states defined in the master plan, from `IDLE` and `ROOT_MENU` through booking, appointment-management, information, and `HANDOFF` states. `botContextJson` is parsed as a strict version-1 document containing the booking draft, selected appointment, last menu time, and state update time. Missing, malformed, or unsupported context versions reset safely to empty V1 context without deleting messages.

The default inactivity timeout is 30 minutes and is configurable with `CONVERSATION_INACTIVITY_MINUTES` from 5 to 1,440 minutes. An expired partial workflow is discarded before the next message is processed.

## Global behavior

- `menu`, `hi`, `hello`, and `start` reset to `ROOT_MENU`.
- `cancel` resets to `ROOT_MENU`; `back` follows an explicit deterministic parent-state map.
- `reception`, `human`, and `agent` atomically set `HANDOFF`, record the handoff request time, and switch the conversation to `HUMAN` mode.
- In `HUMAN` mode, inbound messages remain persisted and unread counts advance, but automation does not evaluate or update bot state.
- New `IDLE` conversations enter `ROOT_MENU` on their first inbound message.

Inbound processing takes a PostgreSQL advisory lock on the conversation, preventing two workers from mutating its state concurrently. Webhook and message idempotency still ensure that a duplicate provider delivery cannot advance state twice.

## Interaction payloads

Dynamic interactive IDs use a compact HMAC-SHA256 token with a 128-bit authentication tag, bound to the clinic, conversation, expiry, action, optional UUID entity ID, and optional short scalar value. Decoding fails closed for tampering, expiry, malformed input, or a clinic/conversation mismatch. Compact UUID encoding keeps the token within WhatsApp list rows' 200-character ID limit.

The key is read from `WHATSAPP_INTERACTION_SIGNING_SECRET`, with the existing 32-byte `TOKEN_ENCRYPTION_KEY` as a fallback. A process without either key can run non-WhatsApp API paths, but dynamic-token creation fails and token decoding fails closed. The token establishes scope and integrity; booking and appointment flows must still query the active clinic and revalidate every referenced entity before applying a transition.
