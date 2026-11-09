# ADR 049 — Account-bound Firebase template catalogue

Status: Accepted for the additive native implementation under ADR025.

Meta approval is external provider evidence. Client settings, reference options
and arbitrary local `approvalStatus` fields must never grant template readiness.
Keep stable clinic/app/WABA/name/language bindings separate from immutable provider
facts. Preserve the PostgreSQL implementation and extract its pure adoption,
linked-content and option-status rules into shared contracts without changing them.

An authenticated current Platform Owner queues a refresh for an operational,
entitled clinic and its ready, claim-verified connection. A private durable job
captures that actor/session and connection revision. Every page claim and result
commit rereads current authority, plan, connection and catalogue ownership. Leases
fence competing workers and late results; expired reads may safely repeat because
provider catalogue reads do not mutate Meta. Retry five times per page with bounded
backoff, and retain a terminal redacted failure instead of publishing partial proof.

Read at most 100 templates per page and 20 pages per refresh. Store only an opaque
pagination cursor; rebuild requests for the configured Graph version and WABA.
Never persist Meta pagination URLs, which can contain access tokens. Reject unsafe
account/host/version pagination, duplicate identities, cursor cycles and oversized
facts. A complete snapshot becomes active in the final page's atomic conditional
commit. Queueing or failing a refresh disables approval readiness until completion.
Missing provider templates are exposed as DISABLED while stable local settings
and identities remain available for later refreshes.

Message options are explicit operator reference configuration, validated by the
retained purpose/placeholder rules and audited on replacement. No startup seed,
hardcoded template name or synthetic approval is installed. An empty directory
produces no options. Strict actual provider content permits first adoption;
subsequent readiness also checks the configured mappings, purpose and category.
Native readiness additionally requires the configured component count; unexpected
provider components require review instead of implicitly enabling a workflow.
Provider facts alone cannot grant an unconfigured appointment workflow.

Native refresh intentionally returns 202 with a resumable operation DTO, replacing
the retained SQL endpoint's immediate 200 aggregate only in the separate native
API. A native frontend must poll operation status and refetch options/evidence.
The existing SQL frontend/backend remain in place. This package adds catalogue,
readiness and synchronization only: durable template creation/setup, outbound
TEMPLATE dispatch, workflow execution, reminders and full client parity remain
subsequent work. No cloud deployment or live provider acceptance is implied.
