# ADR 043 — Native Embedded Signup

Status: Implemented; full native 217/217 and unit 23/23 pass locally.
Actual Functions signup authorization/progress/created-worker verification passes.
Live Meta/cloud/browser acceptance remains pending.

Keep PostgreSQL. Implement Platform Owner signup-session/complete-signup and a
clinic-scoped progress endpoint using the shared contracts and provider adapter.
Bind random ten-minute state to the current Platform Owner, clinic, application
session and Meta configuration fingerprint. Persist only its hash. Strict input
and current platform/clinic/plan checks apply at every approval/dispatch boundary.

Claim one-use code exchange before calling Meta outside transactions. Store only
a request digest, never the code or plaintext state. Capture returned tokens in
versioned, tenant/session-bound encryption before background work. Expired or
unknown exchange attempts become EXCHANGE_UNCERTAIN; never replay the code.
An original late response may be captured only while its session still owns the
clinic gate. A fresh authorization can supersede an uncertain exchange because
no registration/subscription was dispatched from it. Exact authenticated retries
may observe/resume captured work; changed requests cannot consume the same state.

Leased read-only asset validation can recover safely. Stage configured assets,
encrypted credentials, global uniqueness claims and workflow binding in one
conditional commit, only if the original connection fingerprint remains current.
Preserve a saved same-phone registration PIN. Missing provider display data stays
null under the public contract. An erased disconnected credential needs no old
key when there is no saved PIN to preserve. Keep manual mutation/disconnect
blocked while signup owns the connection. Use the existing durable registration
and subscription engine; one leased workflow step per invocation avoids holding
an HTTP request across the entire provider setup chain.

Firestore changes and scheduled sweeps recover captured/staged work. Child
operation settlement wakes its parent. Confirmed facts and failure cleanup are
idempotent; no new provider step follows revoked authority or changed config.
Unknown mutation outcomes retain their account/workflow locks for explicit
reconciliation. Success clears transient token copies and the workflow binding;
readiness still requires real callback verification. Pending HTTP responses
include a stable signup ID and progress state, not fabricated setup success.

No live Meta calls, cloud provisioning, SQL deletion or production switch occur
during local verification. ADR044 adds audited uncertain-operation reconciliation.
Webhook verification/ingestion, templates, messaging/portal and deployment remain pending.
