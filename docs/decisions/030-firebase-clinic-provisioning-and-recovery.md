# ADR 030 — Firebase clinic provisioning and invitation recovery

Status: implemented locally; cloud deployment/provider acceptance pending.

Retain the existing five Platform Owner operations: clinic create/list/status,
invitation resend and pending owner email correction. Use shared request/response
contracts and HTTP statuses. Read current Platform Owner profile and device session
inside every mutation's conditional transaction; role/session changes fence commit.
Clinic Owners cannot use these platform operations or acquire another clinic's scope.

Atomically reserve the clinic slug and owner email identity, create the configured
clinic with the existing schema defaults, pending owner, bound OWNER membership,
tenant audit and durable onboarding job. No plan, schedule, fake doctor or sample
operational data is inserted. The clinic starts RESTRICTED as in PostgreSQL.

The clinic's server-owned `ownerUids` index lists owners in creation order. Future
membership mutations must update that index with the clinic in the same atomic
commit. It is not an authorization grant: current membership role, status and user
ownership are revalidated whenever it is consumed. Slug/email claims are retained
until their deliberate lifecycle changes; pending email correction atomically
releases its old claim, reserves the new claim, changes credential version, clears
old link gates, resets onboarding and audits. Confirmation racing correction has
one winner; active accounts cannot be changed through this invitation endpoint.

Firebase Auth is outside Firestore transactions. A leased onboarding job creates
the stable UID identity, then queues encrypted activation email. Clinic owner
identities use UID only; canonical email/loginId and passwords remain in Firestore
and the shared Argon2 bridge. Email correction therefore needs no unsafe dual
email synchronization. Bootstrap's initial Platform Owner behavior is unchanged.

API completion attempts onboarding immediately; create events and an indexed
minute sweep recover missed dispatches and expired 60-second leases. SDK calls
and mail preparation happen outside retry callbacks. Five attempts, backoff and
sanitized failure codes bound automatic recovery. Protected resend resets failed
work using the same clinic/user identity. An old lease cannot finish newer work.
The response distinguishes queued PENDING, observed SENT and actual FAILED;
onboarding failure takes precedence over stale successful delivery information.

Live vendor mail is disabled in demo emulators. Integration injects a captured
provider and tests real Auth/Firestore with synthetic accounts. Background
onboarding is enabled only with complete cloud mail configuration; missing mail
setup is reported rather than treated as delivery success. Production must bind
mail/setup secrets, deploy indexes, verify trigger/Scheduler IAM and real provider
delivery. No cloud resource, real email or PostgreSQL data is changed here.
