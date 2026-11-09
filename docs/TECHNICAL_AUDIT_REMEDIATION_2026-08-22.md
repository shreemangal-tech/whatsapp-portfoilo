# End-to-end technical audit remediation - 2026-08-22

Source audit: `End-to-End Technical Audit - clinic-whatsapp-receptionist main Branch.pdf`, pinned to repository SHA `40785b400607b3c2e15c0af0a3f919b546e84d42`.

## Finding disposition

- P1 - closed: duplicate `RECEIVED` and `FAILED` webhook events reconstruct or replay the stable BullMQ job after a PostgreSQL/Redis handoff failure.
- P2 - closed in application semantics: outbound messages persist an explicit send-attempt state before the Meta side effect. Unknown transport outcomes become `UNCERTAIN` and are not automatically resent. Meta status callbacks correlate through the local message UUID and attach the missing provider message ID.
- P3 - closed: raw-body HMAC verification occurs before parsing, routing, or database work, and the POST webhook uses the existing Nest throttler with a high webhook-specific limit instead of a controller-wide bypass.
- P4 - closed: disconnect performs provider-side WABA unsubscribe when safe, fails without changing local state when teardown is not confirmed, replaces stored credentials with random encrypted tombstones, clears the verify-token hash, and safely acknowledges callbacks for known disabled phones. Shared WABAs remain subscribed while another active connection uses them.
- P5 - closed: `WebhookEvent.payloadJson` contains one normalized event, not a copy of the complete Meta envelope. Inbound message provider payload uses the same minimized event.
- P6 - closed: a status callback that precedes local provider-ID persistence raises `OUTBOUND_MESSAGE_NOT_FOUND`, remains in retryable webhook state, and succeeds on bounded replay after the message becomes visible. Correlated uncertain sends can reconcile immediately.
- P7 - verification gate: run the production dependency audit from the committed lockfile as part of the release gate.
- P8 - external acceptance: real WABA ownership, token permissions, callback reachability, live sending, and delivery/read callbacks still require the clinic's Meta assets and cannot be certified statically.

## Data migration

Migration `20260822120000_outbound_send_reconciliation` adds `OutboundSendState`, attempt count, attempt start time, and a recovery index to `messages`. Existing outbound messages with a provider ID are backfilled as `ACKNOWLEDGED`; only failed outbound messages without a provider ID are backfilled as `REJECTED`.

## Regression coverage

Focused integration tests cover Redis-down acceptance recovery, failed-job replay, event-specific payload retention, callback-before-provider-ID retry, uncertain-send no-resend behavior, callback correlation, disconnect rollback on Meta failure, secret tombstoning, and disabled-phone callback acknowledgement.
