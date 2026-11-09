# Native WhatsApp webhook receipt

Keep PostgreSQL. The separate Firebase backend implements GET and POST
`/webhooks/whatsapp`; see [ADR045](../decisions/045-firebase-webhook-ingestion.md).
Focused integration 17/17, full native 250/250, native unit 26/26, contracts
104/104, retained API 155/155 and workspace lint/typecheck/build pass. Actual
Functions raw signature/receipt/replay, callback audit and Firestore-trigger
projection pass with ephemeral receive-only credentials and no live Meta transport.

## Receive configuration

Configure `FIREBASE_META_WEBHOOK_APP_ID` and `FIREBASE_META_WEBHOOK_APP_SECRET`
together. The optional `FIREBASE_META_WEBHOOK_VERIFY_TOKEN` selects platform
verification mode. With it absent, GET verifies the encrypted per-clinic token
through its stored unique lookup claim. Partial or conflicting configuration
fails startup without echoing secrets. App/secret values must match
`META_APP_ID`/`META_APP_SECRET` when those outbound/signup settings are present.
Bind both secret environment names to the same Secret Manager secret in cloud.
Receive-only configuration constructs no outbound HTTP transport and needs no
sample token, clinic or real Meta request. No configuration returns stable 503.

GET requires scalar `hub.mode=subscribe`, a bounded verify token and a bounded
nonempty challenge. It returns that exact challenge as text after verification
and durable storage. Platform mode cannot be bypassed with a clinic token.
Verification writes a secret-free SYSTEM audit. No raw challenge or verify token
is retained in audit. A verified callback does not approve credentials, assets,
registration, subscription or disputed provider outcomes.

## Durable receipt

POST authenticates `X-Hub-Signature-256` over the exact raw bytes before JSON
parsing, using the same pure HMAC verifier as the retained SQL adapter. Functions'
existing rawBody is used directly; standalone Express uses a raw parser registered
before JSON middleware. Compressed/non-JSON, malformed, forged and oversized
requests fail visibly. The bounds are 256 KiB, 100 distinct events and 25 phone
destinations per request. Unsupported provider envelopes normalize to no work.

ADR084 retains one all-or-nothing receipt commit and every ownership, absent
tombstone and purge-contact check. Signed intake explicitly selects a bounded
1,250-operation conditional-commit budget; other domain callers retain the
450-operation default. This accommodates the deletion safeguards at the existing
100-event maximum without reducing accepted input or omitting read fences. See
[the commit-budget decision](../decisions/084-bounded-webhook-commit-budget.md).

Resolve new inbound through the server-owned current phone claim and stored
clinic/connection. Signed delivery first uses immutable outbound ownership or
owned job correlation, including after number replacement/reassignment (ADR048).
Resolve events independently even when one phone has old and new clinic work in
the same batch. Caller clinic fields/headers cannot select the destination.
Missing or inconsistent routing fails before the atomic batch commits. See
[historical delivery scope](NATIVE_HISTORICAL_DELIVERY.md).
Record normalized events in `whatsappWebhookEvents/{sha256(provider,eventKey)}`;
do not store the raw envelope. Event IDs deduplicate across requests and independent
clients; cross-connection ID reuse conflicts and changed retries cannot overwrite
the first content. Stored status events retain real provider message IDs.

Active destinations receive immutable normalized payloads plus RECEIVED pending
work, next-attempt time and attempt count. Persist that work before returning
`{accepted:true,duplicateCount,enqueuedCount}`. Known inactive/deleted clinic or
disabled connection inbound events become minimized SUPPRESSED tombstones with no message
payload; acknowledged old events stay suppressed after reactivation. Duplicate
receipts do not create another work item. Last-webhook metadata updates only for
new accepted work and does not change the connection's configuration revision.
The subsequent processor package retains delivery facts for already-stored
outbound messages after operational revocation; those facts create no new patient
or bot action.

**Receipt is not message processing.** The subsequent
[processor package](NATIVE_MESSAGE_PROCESSING.md) now consumes durable work with
current-state checks and real message/conversation projection. Intake itself
creates no bot reply, appointment or outbound delivery. Deploy the due-work and
processing-lane indexes before enabling cloud recovery. Workflows and sending
remain incomplete.

## Callback recovery and app changes

Platform verification atomically records an app-bound callback fact and
`whatsappCallbackJobs/META`. Firestore delivery and a minute sweep process at most
50 connections per commit, preserving a resumable document cursor. Every observed
row and clinic plus the membership query gate is fenced; concurrent connection
creation invalidates stale scans. New connection writers inherit the current
verified app fact, including rows inserted behind an existing cursor.

Callback metadata retains configuration revision and does not invalidate an
approved provider lease. Workflow locks and review-required flags still suppress
readiness. Connection validation and readiness bind to the configured app. After
an app change, validation resets registration/subscription approval rather than
inheriting another app's setup. Dispatch checks the app recorded at approval;
confirmed historical facts remain recoverable with review required.

## Acceptance limits

The isolated runtime runner supplies ephemeral receive-only app/secret/token
values in the child environment and rejects preconfigured live provider values.
It checks the real Functions raw-body path and actual callback trigger without
contacting Meta. Node24/cloud IAM/indexes/timers, live Meta callback registration,
ingress throttling/costs and browser acceptance remain pending. Templates,
deterministic workflows, inbox/live updates, delivery and patient portal
are unfinished. No production routing, SQL data or real recipient is changed.
