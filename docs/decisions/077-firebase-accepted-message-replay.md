# ADR 077 — Accepted-message replay with separate transport history

Status: implemented and verified locally; cloud/live acceptance remains separate.

Complete the retained ordinary-message replay API, including provider-accepted
messages subsequently reported failed. Preserve PostgreSQL. Reuse ADR076 for
demonstrably unsent failures; never reset an uncertain or accepted transport into
an unsent attempt.

For accepted delivery failure, require the current failed message, settled
accepted transport and matching processed provider failure evidence. Create a
fresh message/outbox UUID and Graph correlation ID. Preserve original provider
IDs, routes, messages and payloads. Atomically link the predecessor to its child,
audit the retrying operator, update Inbox state and persist the new work. One
predecessor can have only one recovery child; subsequent failure is recovered
through that child. Exclude superseded failures from the failure directory.

Each child carries the immediate predecessor and original authority message IDs.
Dispatch revalidates that lineage, immutable original content/sender/scope,
current predecessor failure evidence and the current recovering operator. Origin
services validate their original receipt/challenge/notification while applying
current channel, recipient, mode, template and appointment rules. Recapture only
the revision of the same current connection, allowing credential repair without
changing phone/account ownership or recipient.

Notifications retain their original message/grant authority and separately track
the current recovery message. Late historical callbacks update only their own
message; they cannot settle the new attempt. Reuse the existing portal grant
instead of issuing another. Reminder-origin sends remain reserved for the next
dedicated reminder-recovery package. Retention/other modules remain in scope.

Verify signed provider failures, independent-client contention, historical late
callbacks before/after dispatch, current permissions/policy, repeated recovery,
notification/grant settlement, source integrity and existing outbound journeys.
Only then mount/register the retained route and update its parity acknowledgement.

Verification: affected recovery/outbound/confirmation/portal integration passes
129/129 across five suites (490.19s). Final accepted recovery, template transport
and operational directory checks pass 59/59 across three suites (165.98s),
including all 14 accepted-recovery cases. These cover BOT receipts after same-
connection repair, unexpired OTP challenge/code reuse, active confirmation grant
reuse, current operator revocation, independent-client contention, repeated leaf
recovery, late delivery before/after dispatch, legacy/minimal failure evidence,
and paging past unsigned acknowledgements and projected non-failure statuses.
The send claim writes the clinic query gate when it checks replay proof. New
transport acceptance facts explicitly report SENT; legacy acknowledgements with
no signed webhook cannot be selected as failure proof.

Workspace unit tasks 17/17 (native 82 tests), lint 20/20, typecheck 24/24 and build
12/12 pass. Six parity guard cases pass; all 151 prior operations are preserved
and there are no dangling OpenAPI references. Retained PostgreSQL operations
integration passes 5/5 (20.74s), after all 32 migrations on fresh disposable
persistence; its temporary project was removed and the existing database remains
untouched. OpenAPI now has 152 native operations, 141 shared retained routes,
12 missing routes and two unresolved asynchronous template contracts.

Exported Functions HTTP/trigger regression passes with live providers disabled,
including registration/authentication and missing-resource responses for message
replay. Positive retries use the direct persistence/worker integration tests.
Local runtime is Node26; deployed Node24/browser/real provider acceptance remains
separate. Dedicated reminder recovery and retention are next.
