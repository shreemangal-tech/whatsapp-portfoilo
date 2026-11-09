# ADR 050 — Durable native WhatsApp template setup

Status: Accepted under ADR025; template creation/setup is locally verified.
Workflow message dispatch and production acceptance remain pending. Approved staff
template dispatch is locally verified separately under ADR051.

Keep the retained SQL backend intact. The native setup action uses configured
message options, not client-supplied content or approval. A Platform Owner with
current operational authority queues an operation and receives 202. The native
client polls its progress; SQL's synchronous setup response remains unchanged.

First complete a fresh account-bound catalogue refresh. Existing local provider
identities are never blindly recreated, including disabled/missing history.
Reject identity conflicts and competing active purposes as the retained service
does. Serialize in-flight purpose setup within the clinic/account, and reserve
the app/WABA/name/language globally before a provider mutation so sibling clinics
cannot submit the same asset concurrently. No process-local lock is sufficient.

Record DISPATCHING and its lease before POST. Recheck the original user's current
session, Platform Owner role, clinic/plan, connection revision/claims and configured
option content on every new attempt. Only explicitly known rejected 4xx responses
may retry, with bounded delay and five attempts. Transport failures, malformed
success, ambiguous 5xx and expired dispatch leases become UNCERTAIN; do not resend.
A late response from the same unresolved lease may still record the provider fact.

An acknowledgement is an external fact even after local authority changes. Store
it before further projection. Approval readiness still comes exclusively from a
complete real catalogue refresh, never from client fields or reconstructed POST
content. If original authority changes or the asset is not yet observable, retain
the confirmed result and expose that a fresh authorized refresh is required.
Link a known creation intent only after actual catalogue content matches the
configured option under the retained CRLF/LF normalization rule. Preserve other
assignments and active flags; never infer approval or compatibility from POST.
A new, explicitly authorized setup can consume a matching confirmed creation
intent to finish an unassigned compatible asset after the original session is
revoked. It performs a fresh catalogue check and no new POST, preserves active
purpose/assignment conflicts, and audits the source intent. Returning a completed
receipt with required follow-up must not prevent this new authorization.

Uncertain operations require a current Platform Owner, password confirmation,
matching lease/current-connection revision, explicit settled-request assertion and
an evidence reference. NOT_APPLIED releases the owned reservation without sending;
APPLIED records a durable receipt and requires real catalogue proof for readiness.
Resolution is audited and replay-safe. It must not overwrite a concurrently
arriving provider response or another operation's reservation.

Provider credentials stay in memory and the existing encrypted connection vault.
Public operation/review DTOs omit content, examples, raw provider responses, actor
session internals and credentials. Record private facts/journals, audited local
effects and stable failure codes. No live Meta mutation, cloud deployment or
production cutover is authorized by this local implementation package.
