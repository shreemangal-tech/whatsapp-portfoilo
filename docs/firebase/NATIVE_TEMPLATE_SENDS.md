# Native approved staff template messages

Implementation under ADR051 is locally verified. This extends the separate native
backend; the PostgreSQL API remains available. Deterministic bot/system sends,
reminders, the full Inbox and complete Firebase backend remain pending.

## Routes

| Method | Route                                         | Result                                        |
| ------ | --------------------------------------------- | --------------------------------------------- |
| GET    | `/api/v1/conversations/:id/templates`         | Configured approved fixed staff templates     |
| POST   | `/api/v1/conversations/:id/template-messages` | Strict `{templateId}`; **202** queued message |
| GET    | `/api/v1/whatsapp/outbound-messages/:id`      | Existing scoped/redacted dispatch status      |

Both conversation routes require the current authenticated clinic membership and
server-enforced permission. `X-Clinic-Id` selects a context and grants no access.
The send route accepts an optional UUID `Idempotency-Key` with the same per-user,
conversation-scoped semantics as manual text. Reusing it with another template or
text payload conflicts. Replay returns the original queued receipt without another
message or audit. Read current dispatch status separately.

Only current-account, active configured PATIENT_CONTACT assets with real
APPROVED UTILITY provider evidence and no parameters are eligible. Actual observed
content must match the active blueprint. Unconfigured assets, stale/in-progress
catalogues, changed content, disabled bindings, template variables (including in
footers) and other purposes cannot authorize dispatch. Clients cannot supply
provider names, language, approval, components or content. List queries fetch
evidence in bounded batches under the catalogue writer's clinic fence.

## Durable sending

The existing atomic message/job/audit/event queue and per-user rate limits are
shared with TEXT. Historical jobs default to TEXT; they are not rewritten or
resent. TEMPLATE jobs capture a private validated descriptor with provider
identity, binding configuration hash and blueprint hash. Provider catalogue
refresh changes metadata revision, so the configuration hash excludes that
revision. A newer complete snapshot may authorize the unchanged approved content.

Before each attempt, the same conditional transaction rechecks current session,
RBAC/plan, patient peer, HUMAN mode epoch, connection revision/claims, trusted
catalogue and current approval/configuration. The lease precedes any transport
call. Message type/provider identity must agree with the captured descriptor.
TEXT still requires the service window; only validated approved TEMPLATE content
can use the template path outside that window.

Shared provider calls run outside database retry callbacks. Acknowledgements are
journaled before message projection. Known-rejected 4xx responses use the existing
bounded retry; network/ambiguous 5xx/malformed success/expired leases quarantine
without automatically resending. A late original response or signed owned
delivery may settle the same job. Changes after acknowledgement may flag review
but cannot erase the external fact or generate a second send. Immutable delivery
ownership and monotonic status handling remain shared with TEXT.

## Verification

Build, native unit 44/44, native lint and strict typecheck pass.
Focused emulator integration passes 93/93 (216.11s), including 31 template-send
cases and existing outbound/catalogue regression. The initial missing catalogue
writer fence is fixed: dispatch and catalogue queries now share the clinic fence
in the lease commit. Final template coverage passes 32/32 (72.16s), including
signed original-owner delivery recovery after phone replacement, duplicate READ
and delayed SENT without resending or status regression. Actual exported Functions
HTTP routes, scoped status and the disabled-template outbound trigger pass along
with previous runtime journeys. Test transports are captured; no real Meta message
was sent. See `docs/IMPLEMENTATION_STATUS.md` for the verification boundaries.

Live Meta permissions/approval, native Inbox UI integration, Node24 cloud,
Scheduler/IAM/index deployment and production acceptance remain pending.
