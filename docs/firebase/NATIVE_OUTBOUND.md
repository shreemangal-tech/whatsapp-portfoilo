# Native manual WhatsApp replies

The separate Firebase backend supports these authenticated clinic-scoped routes:

| Route                                       | Purpose                                                         |
| ------------------------------------------- | --------------------------------------------------------------- |
| POST /api/v1/conversations/{id}/handoff     | Staff takes over replies; bot state becomes HANDOFF.            |
| POST /api/v1/conversations/{id}/resume-bot  | Reset deterministic context and return ownership to the bot.    |
| POST /api/v1/conversations/{id}/messages    | Queue a trimmed text reply; return 202 with message ID.         |
| GET /api/v1/whatsapp/outbound-messages/{id} | Read redacted send progress, attempts and failure/review state. |

Actions take an empty object. Manual text takes only `{ "text": "..." }`,
1–4096 characters after trimming. Send a stable UUID `Idempotency-Key` header
when retrying the same request. Omitting it represents a new intentional message.
Reuse with different text returns `OUTBOUND_IDEMPOTENCY_CONFLICT`. Replaying an
accepted key returns the original QUEUED receipt; consult the status route for
the current result. The authenticated session/membership, not X-Clinic-Id alone,
determines clinic access. Writing requires CONVERSATION_WRITE, reading progress
requires CONVERSATION_READ; current plan and session checks remain authoritative.

Staff text requires HUMAN mode, an active existing patient, a fresh 24-hour inbound
window, configured transport/vault and a ready app-bound connection. The service
does not manufacture an approved template or open a window when one is absent.
Fresh queue creation is limited atomically to 60 messages per user/clinic/minute.
Queued jobs recheck all send authority and the captured connection revision,
patient phone and conversation epoch. A failed preflight creates a visible FAILED
message without a transport attempt. Audits contain message IDs, never credentials
or message text. Conversation events are durable tenant records; streaming is pending.

Progress states are PENDING, DISPATCHING, CONFIRMED, SUCCEEDED, FAILED and UNCERTAIN.
SUCCEEDED means the provider request was acknowledged, not that the patient read
it. The conversation message's SENT/DELIVERED/READ/FAILED status tracks receipts.
Only known 4xx rejections retry automatically (at most five attempts). The retry
delay honors bounded Retry-After, but expired/revoked user authorization stops a
later send. Unknown outcomes stay quarantined. Do not manually reset uncertain
jobs or resend them without establishing the provider outcome; signed receipts
and a late original response can resolve them. An explicit operator resolver is
still pending. The existing connection-operation resolver does not resolve sends.

`whatsAppOutboundReady` and `whatsAppOutboundRecovery` drive durable work. The
checked-in index covers workPending/nextAttemptAt. Existing conversations read
with a null automation epoch; their first control action assigns one. All new
manual jobs bind it, including a HUMAN → BOT → HUMAN cycle. A request already
claimed before a change can finish; recording its external fact is mandatory.

Local verification uses captured synthetic transports and demo Auth/Firestore.
The final affected outbound/webhook suite passes 37/37 (139.85s), including 100
idempotent queue requests/independent dispatch attempts, commit-time authority
changes, retry limits, expired leases, response/projection recovery, provider-ID
conflicts and webhook-before-timeout reconciliation. Native unit 29/29, shared
contracts 104/104 and retained API 155/155 pass. The initial full native run was
286/287 because its recovery assertion counted other fixture jobs; the scoped
assertion is corrected. The clean full native rerun passes 287/287 in 607.24s.
The actual Functions smoke exercises takeover/resumption and a disabled-transport
trigger; it never claims real Meta delivery. Live Meta, cloud Scheduler/IAM/index
acceptance, workflow/system sends, reminders/portal notifications,
read acknowledgements and full Inbox/browser workflows remain pending.

Approved configured staff TEMPLATE sends are now locally verified under ADR051,
reusing this queue and immutable delivery ownership. Current approval/configuration
and catalogue writer fences are checked with the dispatch lease. Focused 93/93,
final template 32/32, units 44/44 and actual Functions pass. See
[staff template scope](NATIVE_TEMPLATE_SENDS.md). The full Firebase backend remains
incomplete.

BOT TEXT/INTERACTIVE delivery is locally verified under ADR052, including signed
input provenance, null staff identity, current BOT epoch/window/plan checks and
historical signed BOT delivery. Affected integration 122/122, units 44/44, retained
API 155/155 and actual Functions pass. The real deterministic workflow consumer and
SYSTEM domain intents remain required. See [bot reply scope](NATIVE_BOT_REPLIES.md).

Historical routing now uses immutable outbound ownership before current phone
claims (ADR048). Focused replacement, transfer/mixed-batch, uncertain-correlation
and provider-only cases pass. See [historical delivery scope](NATIVE_HISTORICAL_DELIVERY.md)
for verification, older native dataset backfill and deletion-lifecycle limits.
