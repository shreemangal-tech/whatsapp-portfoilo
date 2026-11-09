# ADR 042 — Durable native WhatsApp provider mutations

Status: Implemented; full native integration 195/195, native unit 20/20,
contracts 102/102 and retained API 155/155 pass locally on 2026-10-18.
The actual Functions local-disconnect/status/created-worker journey also passes;
live Meta/cloud acceptance and
explicit uncertain-effect reconciliation tooling remain pending.

Keep PostgreSQL. Persist authenticated operation intent before registration,
subscription or disconnect. Hold a server-owned WABA lock across the external
operation. Every native connection create/replacement/membership change reads
the old/new WABA locks and updates a registry gate; scoped collection-group
membership reads use that same gate. Count actual non-disabled connections before
unsubscribing; disconnecting a sibling must never unsubscribe a shared account.
Bound membership scans at 300 records and fail visibly beyond that bound.

PENDING work can be recovered. One conditional claim publishes DISPATCHING before
calling the provider outside transactions. Persist CONFIRMED before applying the
provider fact. Recovery finalizes CONFIRMED without repeating the call. Expired
DISPATCHING or unknown transport/5xx outcomes become UNCERTAIN and retain the
WABA lock; no automatic replay or automatic lease-based unlock. Our shared adapter
does not transmit an externally enforced fencing token: treating an expired lease as cancelling an in-flight
unsubscribe could disrupt a newer connection. Explicit operator reconciliation
of uncertain effects remains required before release; no unsafe unlock API is
introduced. Known 4xx rejections can fail/retry within bounded attempts/backoff.
The original lease owner may record a late definitive response; no replacement
owner is dispatched while that outcome is uncertain.
Native registration transport uses one attempt; the SQL default remains unchanged.

Authorize current session/membership/clinic/plan immediately before dispatch.
An already confirmed external fact must still be journaled after revocation;
this is a system reconciliation, not a new grant of authority. Post-dispatch
revocation suppresses activation, flags review and prevents further steps.
Confirmed disconnect erases credential material and projects the observed removal.
Purely local shared-WABA disconnect still requires current authorization.

Expose subscribe/disconnect and a clinic-scoped operation status contract.
Preserve successful retained connection DTOs; pending/failure responses include
only stable operation IDs/codes. Internal registration support is used by the
dependent Embedded Signup package; do not invent a public registration shortcut.
Persist encrypted PIN once and reuse it. Registration/signup routes, callback
verification, templates, webhook processing and actual sends remain dependent
work until implemented and verified.

No cloud resources, live provider calls, SQL deletion or production switch are
performed during local verification. The full Firebase goal remains incomplete.
