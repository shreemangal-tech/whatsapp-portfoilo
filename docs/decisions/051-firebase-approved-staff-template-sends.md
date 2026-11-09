# ADR 051 — Native approved staff template sends

Status: Accepted; locally verified with captured provider transports and actual
Functions routes/disabled-provider trigger. Live Meta and cloud acceptance remain pending.

The native backend must support the retained conversation template-list and
template-message routes. This is the next dependency of FB-WHATSAPP-011H3B;
interactive/bot/system sends, reminders and the complete Firebase backend remain
required subsequent work. PostgreSQL remains available.

Staff can select only an active, configured PATIENT_CONTACT template with actual
current-account APPROVED UTILITY evidence and zero parameters, matching the
retained staff flow. Clients supply a template ID, never provider names, language,
approval, content, components or parameter values. Selection must match an active
configured blueprint and its actual provider content. A catalogue refresh in
progress, untrusted/missing evidence, stale source or changed configuration cannot
authorize sending.

Reuse the existing durable outbound queue, idempotency claims, per-user limits,
dispatch leases, original authority checks and immutable delivery ownership. Queue
the message and audit atomically. Add a private discriminated content descriptor
to the send job, defaulting historical jobs to TEXT. A TEMPLATE descriptor records
the selected binding configuration hash, configured blueprint hash and provider
identity. Provider refresh updates the binding's metadata revision, so revision
equality alone must not reject a newer snapshot of unchanged configuration.
It does not permit a new arbitrary content path.

Before every external attempt, transactionally revalidate the current operator
session, tenant/RBAC/plan, HUMAN mode epoch, patient/peer, connection revision and
claims, current trusted catalogue, approval/category, binding configuration and exact
configured content. A newer complete snapshot may authorize the same unchanged
template; changed configuration or evidence must fail before dispatch. Store and
validate the message type and provider identity against the captured job. Read
and write fences must cover both queried configuration and immutable evidence.

The messaging policy requires the service window for TEXT. A validated TEMPLATE
path may operate outside that window. Merely labelling a message TEMPLATE cannot
bypass template selection or current approval checks. Provider calls remain behind
the shared adapter and outside retryable transaction callbacks.

Reuse acknowledgement-first journaling and monotonic delivery projection. Only
explicit known-rejected 4xx requests may retry, with the existing bounded policy;
network failures, ambiguous 5xx, malformed success and expired dispatch leases
remain uncertain and must never automatically resend. Once a request is confirmed,
later approval/authority changes may flag review but cannot erase the external
fact or cause another send. Signed delivery may settle the same owned job.

Verify real persistence, cross-tenant IDs, current approval/configuration changes,
mode/session/plan/connection changes, concurrent idempotency, template versus text
window policy, bounded retry, unknown-outcome quarantine and provider/delivery
recovery with captured transports. Exercise exported HTTP routes and disabled
provider behavior in the Functions emulator. No live Meta message, cloud resource
or production cutover is authorized by this local implementation package.
