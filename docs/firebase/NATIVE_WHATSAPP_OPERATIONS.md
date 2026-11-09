# Native durable WhatsApp provider operations

See [ADR042](../decisions/042-firebase-provider-operations.md),
[connection storage](NATIVE_WHATSAPP_CONNECTIONS.md) and
[implementation status](../IMPLEMENTATION_STATUS.md). PostgreSQL is retained.

## API and scope

POST `/api/v1/whatsapp/connection/subscribe` and DELETE
`/api/v1/whatsapp/connection` retain their success connection DTOs (201 and 200).
GET `/api/v1/whatsapp/connection/operations/{id}` returns a current clinic-scoped
operation status. Connection GET also includes an optional active-operation
summary; this contract extension is compatible with the retained SQL response.
Current WHATSAPP_MANAGE, clinic/session/membership and plan authority are required.
Caller identity/state fields are rejected. Foreign operation IDs return 404.

The internal registration worker generates and encrypts one six-digit PIN, then
reuses it across confirmed rejection retries. It is used by the subsequent
[Embedded Signup package](NATIVE_EMBEDDED_SIGNUP.md), which adds guarded native
session/code-exchange/completion/progress routes. There is no public registration
shortcut or fabricated phone-registration state.

## Coordination and state

`whatsappOperations/{id}` stores the authenticated request stamp, connection
revision, operation kind, phase, bounded attempt count and lease metadata. No
plaintext token or PIN is stored in it. Public status omits authorization,
encrypted material and internal connection/account data.

`whatsappAccounts/{sha256(wabaId)}` holds an operation ID until completion or
reconciliation. Connection membership writers read old/new account locks and
update `whatsappAccountRegistry/main`; collection-group membership scans use that
registry gate to reject stale last-owner decisions. Actual non-disabled stored
connections determine membership. Scans exceeding 300 records fail with a stable
503 before external writes. Deploy the included collection-group/due-job indexes
before staging; emulator success does not prove deployed index availability.

| Phase       | Recovery behavior                                                   |
| ----------- | ------------------------------------------------------------------- |
| PENDING     | Re-authorize, claim once when due and dispatch outside transactions |
| DISPATCHING | Other workers wait; an expired lease becomes UNCERTAIN              |
| CONFIRMED   | Project the recorded provider fact without another provider call    |
| SUCCEEDED   | Terminal; repeated worker delivery has no effect                    |
| FAILED      | Terminal known failure; clear the owned lock and show a stable code |
| UNCERTAIN   | Retain account/connection lock and block conflicting configuration  |

Unknown transport outcomes, malformed success responses and 5xx responses are
not replayed. A late definitive response from the original lease owner may
complete its own operation. A lost owner requires explicit provider/operator
reconciliation; automated unlock/replay is deliberately absent. The subsequent
[operator reconciliation package](NATIVE_PROVIDER_RECONCILIATION.md) adds current
Platform Owner review and password-confirmed settled-effect attestation with an
immutable receipt. Do not remove a lock while an old request could still complete.

Known 4xx rejections can retry up to five attempts with backoff and the provider's
Retry-After delay. Excessive/invalid retry windows fail visibly. Intent dispatch
also requires the approving session/token authority to remain current; delayed
work beyond that approval window fails without a new provider call and requires
a fresh authorized request. Native registration transport makes one attempt per
journal dispatch; the retained SQL retry default is preserved.

## Disconnect and authorization

A shared-account disconnect disables only its clinic, clears its verify-token
claim and erases credentials without unsubscribing the shared WABA. This local
path requires the storage key but no live provider configuration. Last-owner
disconnect requires a confirmed provider unsubscribe before erasing credentials.
It retains the SQL-equivalent phone identity claim. Unknown outcomes preserve
credentials and locks until their disposition is known.

Authority is checked again immediately before dispatch. Confirmed external facts
are journaled even if authority is revoked while the request is in flight. A
confirmed subscription/registration after revocation sets review-required state
and suppresses readiness; it does not trigger another setup step. Purely local
disconnect requires current authority at finalization. Operational changes have
request/confirmation/failure audits with historical user attribution and system
reconciliation identity.

## Verification boundary

Integration covers cross-client duplicate workers, stale membership/permission
commits, shared-account teardown, locks on conflicting writers, stored PIN reuse,
bounded retries, unknown/5xx quarantine, expired leases, late-owner confirmation,
confirmed-result recovery, pre/post-dispatch revocation, corrupted flags, scan
limits, tenant/RBAC and HTTP contracts. Full native regression passes 195/195;
the actual Functions local-disconnect/status/created-worker journey also passes.
Detailed results are recorded in implementation status.

Functions runtime verification uses synthetic clinics with an ephemeral key and
no live provider. It exercises shared-account local disconnect/status and the
real Firestore-created worker's safe provider-disabled failure. It does not claim
live registration, subscription, unsubscribe, real Scheduler timing or Meta
acceptance. Embedded Signup and operator reconciliation are covered by subsequent
packages. Callback verification and signed durable receipt are covered by
[webhook ingestion](NATIVE_WEBHOOK_INGESTION.md); leased message/status
[projection](NATIVE_MESSAGE_PROCESSING.md) is also implemented. Templates,
workflows/inbox/outbound delivery, portal and cloud
deployment remain incomplete. No production data, routing or recipient changed.
