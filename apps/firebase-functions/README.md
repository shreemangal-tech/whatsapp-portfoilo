# Fresh Firebase backend (implementation in progress)

This app is independent of `apps/api`. It does not import Prisma, PostgreSQL,
Redis or BullMQ, and does not replace the legacy app. Pure permission decisions
are shared through `@clinic/contracts`; legacy imports re-export the same engine.

Implemented groups: health, authentication, tenancy memberships/context,
Platform Owner setup, clinic/invitation management, plans, subscriptions, Team,
clinic settings, catalog, scheduling, patients, staff/Doctor appointments/queues
and encrypted WhatsApp connections/durable provider operations.
Native OpenAPI lists the 119 implemented
operations; regenerate with `pnpm --filter @clinic/firebase-functions contracts:export`.
Of these, 109 match the original 153-route audit and 10 are additional native
progress/recovery routes. This is route-surface coverage, not overall completion:
background workflows, browser integration and cloud acceptance need separate proof.
Authentication verifies Firebase ID tokens with revocation and server-stored
user state. Clinic authorization reads current user/clinic/membership within the
domain transaction, checks membership ownership, role/overrides, suspension,
password-change gate and revocation epoch. Platform privileges come from current
server profile, not custom claims. Doctor own scope is derived server-side.
Messaging, patient portal and remaining product APIs are still being implemented;
this app is not a complete backend yet.

Native staff takeover/resumption and durable manual text replies are implemented.
See [outbound scope](../../docs/firebase/NATIVE_OUTBOUND.md) for idempotency,
current-authority dispatch, unknown-result quarantine and remaining messaging work.
Historical delivery now keeps original ownership across phone replacement/transfer,
including provisional early-receipt recovery. See
[historical delivery scope](../../docs/firebase/NATIVE_HISTORICAL_DELIVERY.md).

Firestore/Storage Rules deny all browser access. Emulator configurations use demo
IDs and distinct ports. Cloud configuration requires explicit environment/project
and approval flag; never use emulator environment variables in cloud processes.
No production clinic identities or sample operational data are created at startup.

```powershell
pnpm --filter @clinic/contracts build
pnpm --filter @clinic/firestore build
pnpm --filter @clinic/security build
pnpm --filter @clinic/scheduling build
pnpm --filter @clinic/whatsapp build
pnpm --filter @clinic/firebase-functions typecheck
pnpm --filter @clinic/firebase-functions lint
pnpm --filter @clinic/firebase-functions build
pnpm --filter @clinic/firebase-functions test
pnpm --filter @clinic/firebase-poc exec firebase emulators:start --project demo-clinic-firebase-backend --config ../../apps/firebase-functions/firebase.json --only firestore,auth,functions
```

Java21 must be available for Firestore. Backend function sources bundle shared
contracts into `dist/index.js`; a standalone cloud deployment manifest and
approved project/IAM/secrets will be validated before any deployment. No cloud
deploy command is part of this local workflow. Emulator currently runs the local
Node runtime; staging must use the supported Node24 cloud runtime.

Authoritative user record shape: `users/{firebaseUid}` contains `profile` matching
the existing authenticatedUser contract, `status`, `validAfterSeconds`,
`credentialVersion`, `passwordHash`, `emailVerifiedAt` and `membershipClinics`.
Hashed identityLookup claims resolve email/loginId. Session-bound Firebase tokens
require a current `authSessions` device record; direct Firebase password sign-in
does not grant application access. See ADR027 for refresh/revocation semantics.
Membership: `clinics/{clinicUuid}/members/{firebaseUid}` with immutable userId
application UUID, membership UUID, role, status, explicit overrides and doctorId.
Clinics retain status/deletion flags. No client can write those authorization docs.

The integration suite uses its separate emulators on loopback 8280/9299,
using random synthetic IDs and cleaning up only its own documents. Production
deployment, data migration and actual phone sends remain separate acceptance.

Set `FIREBASE_WEB_API_KEY` and explicit comma-separated `FIREBASE_ALLOWED_ORIGINS`
for cloud configuration; only demo emulators receive local defaults. Existing
Strict cookies require same-site frontend/backend domains. Configure TTL for
`authRateLimits.expiresAt` and validate cloud ingress throttling before production.
There is no seeded account. Configure `FIREBASE_PLATFORM_BOOTSTRAP_TOKEN` with an
operator-chosen secret of at least 32 characters, then POST the existing shared
`{email, name, password}` contract to `/api/v1/platform/bootstrap`, supplying the
secret in `x-platform-bootstrap-token`. This creates the first real Platform Owner
without a clinic. The route is disabled when the secret is absent. No account is
created automatically. See ADR028 for resumable provider failure and singleton
behavior. Bind this secret through Secret Manager before cloud deployment.
Platform Owners can now create/list clinics, update clinic status, resend owner
invitations and correct a pending owner's email through the retained platform
routes. Creation is durable even if Firebase Auth or mail fails. Responses expose
PENDING/SENT/FAILED; resend recovers the same owner identity. See ADR030.
Current login uses authoritative provisioned identity
records, never production sample users.

Owner activation/reset requests use a durable encrypted mail outbox. Configure
all four settings in the example: encryption key, mail API key, verified sender
and HTTPS Admin base URL. With none configured, request routes uniformly return
503 `MAIL_PROVIDER_NOT_CONFIGURED`; partial configuration fails startup. Link
confirmation remains available for previously delivered links. Firestore create
events initiate delivery; the minute Scheduler sweep recovers failures and expired
leases. Deploy the checked-in composite index and bind secrets/IAM before staging.
Integration uses an in-memory provider adapter and sends no real emails. See ADR029.
Live mail configuration is rejected in demo emulators; use the injected captured
provider integration suite for local email workflows. Cloud onboarding workers
require complete mail configuration and the checked-in onboarding composite index.
Background jobs use stable owner UIDs, leases and bounded retry; they do not create
sample accounts. Remaining messaging/portal/business APIs are still being implemented.

`@clinic/whatsapp` shares the tested Meta provider with PostgreSQL. The native
provider factory requires explicit version/app-secret configuration and an injected
test transport in emulator mode. Encrypted connection routes use this adapter
for credential validation, durable provider operations and Embedded Signup.
Platform Owner review/password-confirmed uncertain-effect reconciliation is
implemented and verified locally, including the actual Functions HTTP journey.
Signed raw receipt, callback verification and leased message/status projection
pass full native 268/268 and actual Functions checks. Per-conversation dispatch
lanes and scoped processing status/retry are implemented. Bot workflows and
outbound/delivery integration remain pending. See
[webhook scope](../../docs/firebase/NATIVE_WEBHOOK_INGESTION.md) and
[processing scope](../../docs/firebase/NATIVE_MESSAGE_PROCESSING.md).
See [operator reconciliation](../../docs/firebase/NATIVE_PROVIDER_RECONCILIATION.md)
for the required settled-provider evidence and the audit/recovery protocol.
See [provider scope and pending work](../../docs/firebase/NATIVE_WHATSAPP.md).
See [connection configuration](../../docs/firebase/NATIVE_WHATSAPP_CONNECTIONS.md)
for encryption keys and the isolated Functions smoke runner.
See [durable provider operations](../../docs/firebase/NATIVE_WHATSAPP_OPERATIONS.md)
for shared-account gates, recovery, uncertain outcomes and remaining acceptance.
Platform Owner signup-session/completion/progress APIs use an encrypted background
workflow with one-use code exchange. Captured setup returns a signup ID while it
is pending; exact callbacks can observe completion without exchanging again.
See [Embedded Signup](../../docs/firebase/NATIVE_EMBEDDED_SIGNUP.md) for the optional
configuration group, pending-status contract and remaining real Meta acceptance.

Plans and clinic subscriptions preserve explicit dependency checks, immutable
assigned versions, lifecycle denials and structured API errors. New clinics are
RESTRICTED with no paid features until a plan is explicitly assigned. Current
subscription and plan reads are fenced inside operational transactions. Seat
limits use gated aggregate counts; future doctor/staff writers must update the
same clinic gate, or commit is rejected. Subscription changes enqueue bounded
reconciliation of unsent bot messages and reminders. Staff messages and system
appointment confirmations are preserved. See ADR031; full message/reminder
workers and payment/deletion flows remain unfinished.

Team APIs now support staff creation, role/status changes, deactivation, custom
permissions and temporary-password recovery. New identities must change their
password before protected access. Shared identities retain existing credentials;
cross-clinic, Owner and Platform credentials cannot be reset through one clinic.
Doctor logins bind an existing active local profile; disabling access retains
its operational history. Doctor own-scope validation, catalog and Doctor resource
endpoints are implemented. Staff identity jobs are leased,
retryable and backed by a sweep; an SDK outage reports saved-state recovery
instead of false success. See ADR032. Temporary passwords are limited to 128
characters, matching login/change/reset in both backends.

Run domain integration with Auth/Firestore only. It invokes workers explicitly
with captured test providers. Run `scripts/runtime-smoke.mjs` separately against
the full Functions/Auth/Firestore emulators to check exported routes and an actual
Firestore reconciliation trigger. That smoke cleans its own random demo records.
CI includes
both independent stages; full real-provider/staging verification is still pending.

Native template catalogue/option/capability routes use a durable paged refresh.
POST refresh returns 202; poll its redacted template-operation status before
refetching evidence/options. Provider approval requires a complete current-account
snapshot. Configure real message options with `templates:import <file> --check`
and an explicit audited `--apply`; nothing is seeded automatically. Template
creation/setup and approved staff TEMPLATE sends are implemented below. See
[template scope](../../docs/firebase/NATIVE_TEMPLATES.md) and ADR049.

Configured template setup now has a private durable journal, shared-account
creation claims and password-confirmed uncertain-outcome reconciliation (ADR050).
POST the configured option's setup action with `{}` to receive 202, then poll
`template-setups/{id}` and refetch actual catalogue readiness. Acknowledgement
does not mean approval; no unknown request is blindly repeated. See
[setup scope](../../docs/firebase/NATIVE_TEMPLATE_SETUP.md). Approved staff TEMPLATE
message dispatch is locally verified under ADR051; native frontend
integration remains pending. See
[staff template sends](../../docs/firebase/NATIVE_TEMPLATE_SENDS.md).

Internal BOT text/interactive reply delivery is locally verified under ADR052.
It requires a real processed signed input and an atomic private
provenance receipt, with no staff identity or public BOT/SYSTEM sender. Pending
input jobs still await the deterministic workflow consumer; no sample reply worker
is started. See [bot reply scope](../../docs/firebase/NATIVE_BOT_REPLIES.md).
