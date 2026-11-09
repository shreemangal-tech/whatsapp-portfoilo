# ADR 064 — Native appointment confirmations and portal-link delivery

Status: Accepted; appointment confirmation/link module locally verified.

Preserve PostgreSQL. This work package completes appointment confirmation/link
delivery and staff status/resend APIs. Scheduled reminder dispatch follows as a
separate package using the same durable transport; reminder timing/invalidation
already exists and is preserved.

Appointment creation, confirmation and reschedule commits stage a durable global
notification intent and clinic-scoped latest-intent pointer alongside domain
events. No provider call occurs in a domain transaction. Current stored intent,
appointment/patient/plan and latest pointer authorize SYSTEM grant staging without
fabricating a staff or inbound actor. Changed/cancelled/superseded work must not
send stale appointment details or rotate a newer link.

Use the existing outbound worker and provider adapter, leases, bounded known-
rejection retries, unknown-outcome quarantine and immutable delivery ownership.
Inside the messaging window use confirmation text; outside use a currently
approved compatible UTILITY appointment-confirmation template. Recheck recipient,
connection/claims, window or template content at dispatch. SYSTEM transactional
notifications may send during HUMAN ownership; automated workflow replies remain
suppressed.

Always stage a PENDING grant, preserving the existing active link. Encrypt its raw
token with tenant/notification/purpose AAD. Store no bearer URL in messages, jobs'
public descriptors, audit or status responses. Decrypt/render only for a claimed
transport attempt. Activate only the still-current pending grant from captured
provider acceptance and matching appointment/recipient authority; revoke the old
active grant in that same projection transaction. Late/superseded evidence must
never invalidate a newer link. Unknown sends cannot trigger blind resend.

Unconfigured connection/template/origin/keyring are explicit durable blockers,
recoverable before dispatch with bounded retry. Permanent/uncertain outbound
failure stays visible through status; staff can explicitly request a fresh link.
Triggers and bounded scheduled recovery are registered locally. Live provider,
browser and cloud/Scheduler/IAM acceptance are separate from local completion.

Affected Auth/Firestore integration passes 172/172 across seven suites (570.87s),
including the initial 24 confirmation cases and booking/queue concurrency,
outbound/template, OTP and portal move regression. Final focused verification
passes 25/25 (83.29s), including quarantined polling cessation with later signed
recovery and an unchanged approved template refresh. Native units 65/65, retained
API units 155/155, shared contracts 104/104, workspace checks and actual exported
Functions runtime smoke pass. Runtime verifies automatic intent processing and
status/resend routes with live provider disabled; successful provider paths use
injected transport in integration. Scheduled recovery timers, Node 24 cloud,
browser and real Meta acceptance remain pending.
