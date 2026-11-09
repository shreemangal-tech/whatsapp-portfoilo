# Native Embedded Signup

The separate Firebase backend retains PostgreSQL. See
[ADR043](../decisions/043-firebase-embedded-signup.md),
[durable provider operations](NATIVE_WHATSAPP_OPERATIONS.md) and
[implementation status](../IMPLEMENTATION_STATUS.md).

## API and authority

| Operation                                                           | Result                                                                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| POST `/api/v1/platform/clinics/{clinicId}/whatsapp/signup-session`  | Ten-minute random state and configured public Meta SDK settings, 201                                                 |
| POST `/api/v1/platform/clinics/{clinicId}/whatsapp/complete-signup` | Claim/capture authorization; 503 with signup ID while setup is pending; 201 connection DTO on completed exact replay |
| GET `/api/v1/platform/clinics/{clinicId}/whatsapp/signup/{id}`      | Redacted current progress, failure code and child-operation reference                                                |

Current Platform Owner, active clinic, WhatsApp feature entitlement and a valid
application session are required. Completion state is bound to its creating user,
clinic, application session and provider configuration. Current owner authority
is rechecked before validation, staging and every provider operation. A regular
clinic Owner cannot use these platform routes. Strict inputs reject caller
identity/readiness/state fields; mismatched clinic/signup IDs do not disclose
another clinic's progress.

## One-use exchange and recovery

`whatsappSignupSessions/{id}`, hashed `whatsappSignupStates/{stateHash}` and a
clinic signup gate coordinate callbacks. Plaintext state, authorization code and
tokens are never persisted. The request digest binds the exact code/WABA/phone
combination; changing the payload cannot reuse the state. Tokens captured from
Meta use versioned encryption bound to the clinic and signup ID, then are
re-encrypted for the final connection. Transient copies are erased after staging
or terminal failure.

The exchange is claimed before Meta is called outside database transactions.
Duplicate callbacks do not exchange again. Unknown exchange outcomes or an expired
exchange lease require fresh authorization; the original code is never replayed.
A late original response is accepted only while the same signup still owns its
clinic gate. Fresh authorization can supersede an uncertain exchange, since that
attempt dispatched no registration/subscription. This differs from an uncertain
provider mutation, whose WABA lock remains held for reconciliation.

After capture, leased read-only validation, staging, registration and subscription
run in background steps. Firestore changes, child-operation settlement and minute
recovery sweeps advance eligible work. Validation retries are bounded and respect
Retry-After. Captured work may finish after the popup's ten-minute state expiry;
current approving authority is still required, with a one-day workflow bound.
Exact authenticated completion retries can refresh approval only within the same
application session and request digest.

The connection fingerprint captured at signup creation prevents an old attempt
from overwriting manual changes. Staging atomically updates credentials, unique
phone/verify claims and a workflow binding. Same-phone setup preserves its stored
registration PIN. Reconnecting an erased disconnected credential does not require
its retired encryption key when no PIN is stored. Manual mutation/disconnect is blocked while signup owns the
connection. Child operations additionally verify parent phase, platform authority,
binding and provider configuration, so a stale child cannot continue failed setup.

Readiness remains suppressed until parent completion and still requires real
callback verification. Missing provider display data remains null under the
existing nullable public contract. Successful exact retries read the same guarded
connection revision; they cannot resurrect a later replacement. Known failures
clear safe bindings; uncertain mutation outcomes retain bindings/locks until the
child outcome is reconciled. Confirmed provider facts are retained for audit.

## Configuration

In addition to the configured provider and credential-storage key, supply all
three optional Embedded Signup settings together:

- `META_APP_ID`
- `META_EMBEDDED_SIGNUP_CONFIG_ID`
- `META_EMBEDDED_SIGNUP_REDIRECT_URI` (HTTPS; no credentials or fragment)

The provider's explicit `WHATSAPP_GRAPH_API_VERSION` and `META_APP_SECRET` are
part of the configuration fingerprint. Partial configuration fails startup.
No configured signup provider means authorized session/completion requests return
503; no sample app IDs or fake provider are wired into operational startup.
Secret Manager bindings and actual provider/browser setup remain staging work.

## Verification boundary

Focused integration covers single exchange across independent clients, full
captured-to-registered/subscribed flow, exact replay, expiry/session/owner/clinic/
plan guards, stale/manual changes, encrypted persistence, transient erasure,
late exchange outcomes, read-only retry limits, PIN reuse, driver contention,
configuration changes, uncertain mutations and HTTP contracts. An additional
case checks readiness between child subscription and parent completion, and a
reconnect regression covers retired encryption keys on erased credentials with
no saved PIN. All 22 signup cases and the full native 217/217 suite pass, as do
native unit 23/23, contracts 102/102, retained API 155/155 and workspace lint,
strict typecheck and build. Detailed results are recorded in implementation status.

Functions runtime checks use an ephemeral encryption key and no live provider:
authorization/configuration denials, progress reads and an actual created
workflow's safe cleanup; all pass. A synthetic persisted workflow fixture is not evidence
of live Meta authorization. Audited uncertain-effect reconciliation is implemented
in the subsequent [operator package](NATIVE_PROVIDER_RECONCILIATION.md). Real
Meta/browser acceptance, templates,
inbox/workflows/delivery, portal and deployment remain pending. Callback
verification and signed/deduplicated [receipt](NATIVE_WEBHOOK_INGESTION.md) are
implemented separately, as is leased message/status
[projection](NATIVE_MESSAGE_PROCESSING.md). No
production routing, SQL schema/data or real recipient was changed.
