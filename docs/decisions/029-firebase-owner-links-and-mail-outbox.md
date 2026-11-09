# ADR 029 — Firebase owner links and durable transactional mail

Status: implemented locally; real mail/IAM/staging commissioning pending.

Retain existing owner activation/reset API paths, shared schemas, status codes,
generic request responses and link fragments. Owners must have a current active
OWNER membership. Activation requires a pending owner; reset requires a verified
active owner. Revalidate identity, email, membership, latest-link gate and credential
version inside the atomic confirmation. Confirmation consumes the link, changes
credentials, invalidates sibling links and device sessions, and audits atomically.
Activation expires in 24 hours; reset in one hour. Suppress duplicate successful
or pending activation requests for 60 seconds; explicit failed delivery permits resend.

Persist SHA256 link digests and a per-user/purpose latest-link gate. A resend cannot
leave two usable links. Raw secrets exist only inside an AES256-GCM encrypted mail
payload bound through authenticated additional data to its durable record ID.
The key is operator-supplied, with no production fallback. Erase encrypted payloads
after sent, permanently failed or superseded delivery. Never persist provider errors.
Changing the encryption key requires draining/reissuing pending jobs or adding a
key-ring migration; silent rotation is unsupported.

An initial Firestore create trigger claims a 60-second lease before sending outside
database retries. A minute Scheduler sweep recovers missed events, backoff and
expired leases using the checked-in status/nextAttemptAt index. Five attempts,
bounded exponential delay and stable provider idempotency keys bound duplicate work.
Resend is the existing product mail adapter; account secrets remain URL fragments.
Provider acceptance after a crash is replayed with the same idempotency key.
Production idempotency-window, trigger/Scheduler IAM and real delivery acceptance
must be verified before rollout. No live email is sent by the integration suite.
Resend documents a [24-hour idempotency lifetime](https://resend.com/changelog/idempotency-keys).
Jobs never retry beyond their original link expiry (at most 24 hours after creation),
so retries stay inside that window from the first provider attempt.

Mail requires all four settings: encryption key, provider API key, sender and Admin
base URL. Partial configuration fails startup. With none configured, public request
routes consistently return MAIL_PROVIDER_NOT_CONFIGURED, including unknown emails.
Confirmation remains available for previously delivered valid links. No fake mail
success or production sample accounts are introduced. Clinic provisioning and
invitation recovery APIs remain separate unfinished work.
