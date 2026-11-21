# WhatsApp AI diagnostics — tracing a silent customer reply

All event logs intentionally omit message text, phone numbers, tokens, Meta message identifiers and model prompts. Join logs by `clinicId`, `conversationId`, `messageId`, `webhookEventId` and the 16-character `sourceTrace` (SHA-256 fingerprint).

## Expected event sequence

1. `WHATSAPP_WEBHOOK_ACCEPTED` — signed Meta payload persisted and queued.
2. `WHATSAPP_WEBHOOK_PROCESSING` — inbound worker started.
3. `WHATSAPP_CHAT_TURN_DECISION` — routing intent, workflow stage, greeting recovery and AI queue decision.
4. `WHATSAPP_INBOUND_ROUTED` — automated response chosen, or suppressed in HUMAN mode.
5. `WHATSAPP_WEBHOOK_PROCESSED` — inbound transaction committed; `outboundJobStaged` is not proof of delivery.
6. `WHATSAPP_OUTBOUND_PROCESSING` — outbound worker claimed the message.
7. `WHATSAPP_AI_PREPARE_STARTED` and `WHATSAPP_AI_MODEL_CALL` — grounding and verification call outcomes and duration, if AI was needed.
8. `WHATSAPP_AI_REPLY_DECISION` — whether verification passed, a custom owner fallback was available, and an Inbox follow-up was saved.
9. `WHATSAPP_OUTBOUND_SENT` — Meta accepted the outbound send. Final delivery/read still relies on Meta status webhooks.

## Failure signals

- `WHATSAPP_AI_REPLY_NOT_SENT` — no verified reply and no owner-authored fallback. Inspect `failureReason`; customer question is persisted in the owner Inbox for follow-up.
- `WHATSAPP_AI_REPLY_SUPERSEDED` — later inbound, takeover or owner knowledge change prevented an old reply.
- `WHATSAPP_WEBHOOK_ENQUEUE_FAILED` — inbound payload persisted, Redis enqueue failed; the worker recovery scan checks old `RECEIVED` events.
- `WHATSAPP_RECEIVED_WEBHOOK_RECOVERY_CHECKED` — stale persisted inbound event has been checked/requeued in BullMQ without creating a second message.
- `WHATSAPP_RECEIVED_WEBHOOK_RECOVERY_ENQUEUE_FAILED` — queue still unavailable; the next scan can retry.
- `WHATSAPP_WEBHOOK_PROCESSING_FAILED` — inspect stored webhook error and retry count.
- `WHATSAPP_OUTBOUND_REJECTED` — a message was marked failed before it could be sent.
- `WHATSAPP_OUTBOUND_SEND_FAILED` — provider transport or authorization failed; uncertain sends require reconciliation.
- `WHATSAPP_STALE_AI_PLAN_DISCARDED` — optional older planning result was dropped while preserving the incoming customer message.

## Database cross-check

Run against the production database with read-only access; restrict by business / tenant ID:

```sql
SELECT id, event_key, processing_status, error, retry_count, received_at
FROM webhook_events
WHERE clinic_id = :clinic_id
ORDER BY received_at DESC LIMIT 30;

SELECT id, conversation_id, direction, sender_type, status,
       outbound_send_state, failure_code, created_at
FROM messages
WHERE clinic_id = :clinic_id
ORDER BY created_at DESC LIMIT 50;
```

Never paste message bodies, customer numbers, secrets or complete provider payloads into support tickets.

## Screenshot regression checklist

- Customer says `Hi` → configured greeting delivered.
- `I am looking for a website` → a grounded AI reply, or an owner-visible inquiry plus a reason-coded send failure; never silently drop it.
- `I want website like amazon` → no invented price or guarantee; ask about requirements if published facts support the service.
- Customer says `Hi` again after a failed non-greeting AI response → retry the saved unanswered topic (if AI is configured and within 24 hours), not an endless greeting loop.
- Send two questions quickly → old answer is not sent out of order and the current turn must account for unresolved earlier questions.
- Disable AI credentials or exhaust budget → owner case must exist, and logs show why there was no customer response; never send an application-authored business promise.
- Verify send status separately from signed webhook acceptance; a green tick in customer WhatsApp does not prove the bot generated any reply.

The trace logs explain server-side decisions. They do **not** prove that live Meta credentials, OpenRouter model behavior, or message templates are functioning without an end-to-end test.
