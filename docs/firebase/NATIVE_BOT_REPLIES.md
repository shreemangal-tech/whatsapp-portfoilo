# Native bot reply delivery

The internal ordered booking executor is now locally verified under ADR055;
see [booking workflow scope](NATIVE_BOOKING_WORKFLOW.md). Complete appointment/
information/handoff behavior and trigger/recovery registration are still required.

Implementation under ADR052 is locally verified. This supplies the internal
transactional BOT TEXT/INTERACTIVE reply primitive for the fresh Firebase backend.
The deterministic workflow consumer, booking/reschedule/cancel flows, SYSTEM
notifications and the full backend are still required. Pending input jobs remain
pending until a real workflow consumes them; no sample-response worker is started.
PostgreSQL remains available.

## Authority and atomic staging

`FirebaseBotReplyService.prepare` is internal domain code, with no public sending
route. It verifies the source `whatsappAutomationJobs` record against the processed
signed-webhook journal and real inbound message. Clinic, conversation, connection,
provider message/app/phone and peer must agree. Unverified/suppressed input cannot
grant authority. A reply target, if present, must be that inbound provider message.

Preparation also requires an active entitled clinic, current BOT mode, active
patient and a ready claim-verified connection. Both the conversation and source
inbound must remain inside the service window; a newer message cannot revive an
old input. These reads are fenced by the conditional transaction.

Preparation performs all reads before its returned apply function stages writes.
The caller commits real domain changes with the immutable `whatsappAutomationReplies`
receipt, BOT message, outbound job, source completion, audit and tenant event.
Exactly one response is accepted per source input. Same-content replay returns the
same message ID and adds no writes; changed content or tenant conflicts. The real
workflow must also guard its source status before performing domain actions.

The receipt stores source/response IDs, original delivery ownership, mode epoch
and a hash of canonical validated content. Undefined optional fields are removed
before persistence. No raw credentials or duplicated message content enter this
receipt. BOT messages have `sentByUserId: null`; no staff identity/session is
invented. Historical outbound jobs default to STAFF origin and preserve their
existing current-session rules. Historical input jobs default to a null response ID.

## Dispatch and recovery

The existing send worker handles TEXT and INTERACTIVE payloads through the shared
provider adapter. Payload validation and provider action normalization are shared
with the retained SQL backend, including the total ten-row list limit.

Every new attempt revalidates provenance and current clinic/plan, patient/peer,
connection revision/claims, BOT mode epoch and window. Human takeover and a later
mode cycle block pending sends. A queued reply cancelled by entitlement
reconciliation stays cancelled after plan restoration. Actual content must match
the immutable provenance hash before a lease can authorize transport.

Acknowledgements are captured before projection. Known-rejected 4xx outcomes use
the existing bounded retry; ambiguous effects quarantine without automatically
resending. Later authority changes may flag review but cannot discard a confirmed
provider fact. Signed delivery accepts the original BOT sender with no staff user,
retains historical phone ownership and preserves monotonic delivery status.

The existing outbound trigger/recovery sweep covers these jobs. This package
does not create a generic SYSTEM sender; notifications need their own verified
domain intent. Conversation ordering and state decisions belong to the upcoming
deterministic workflow consumer. Old observed projection revisions must not be
used to silently drop otherwise valid queued patient input.

## Verification

Workspace build 12/12, final affected native build, lint 20/20, typecheck 24/24,
retained API units 155/155 and final native units 44/44 pass. Expanded emulator
integration passes 122/122 (246.82s), including all 26 BOT cases plus staff text,
approved templates, webhook processing and billing regression. It exercises real
signed intake/projection, atomic rollback/replay, concurrent clients, both
interactive shapes, optional-field persistence, takeover/epoch/window/plan changes,
cancelled-message restoration prevention, transport recovery and signed historical
BOT delivery. Actual Functions BOT origin with a null staff actor and the
disabled-interactive outbound trigger pass with all previous runtime journeys.
All providers are captured or disabled in demo emulators.

The first BOT run passes 25/26: a later recovery sweep dispatched a valid reply
left queued by an earlier test. That test now completes its accepted reply before
leaving the case. The expanded repeat passes without relaxing retry assertions.
Node24 cloud and Scheduler execution are not proven by the installed Node26
Functions emulator.

Live Meta, native Inbox integration, Node24 cloud, Scheduler/IAM/index deployment,
coordinated deletion/retention and complete Firebase acceptance remain pending.
