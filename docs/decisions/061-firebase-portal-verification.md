# ADR 061 — Portal verification and durable authentication-template delivery

Status: Accepted; OTP module locally verified.

Preserve PostgreSQL. Share the retained random six-digit generator and challenge-
bound HMAC comparison. A configured canonical 256-bit pepper and explicitly named
authentication template/language are required. Portal session/origin/JSON/CSRF
authority derives the clinic, appointment, patient and delivery phone; browser
identity fields never select a recipient.

Create the challenge, encrypted code and SYSTEM outbound intent in one conditional
commit. Reuse the existing durable worker, provider authentication adapter, leases,
bounded known-rejection retries, uncertain-outcome quarantine and delivery routing.
Never manufacture a staff actor or store a code in message content, public JSON,
audit data or provider failure text. The credential keyring seals the code using
tenant/challenge/purpose AAD; HMAC checks bind both its challenge and pepper.

Resolve neutral conversation identity through the same helper as inbound intake,
without fabricating an inbound timestamp or changing HUMAN/BOT ownership. OTP is
an explicit patient security request and an approved AUTHENTICATION template;
it may send outside the conversation window and while staff own the conversation.
It is not an automated workflow reply. Current plan/patient/session/grant,
connection claims and identity and current catalogue approval/content bindings
are checked again at dispatch. No general SYSTEM send API is introduced.

One minute cooldown, three requests per session in fifteen minutes and five per
appointment in twenty-four hours are enforced under durable point-record fences.
Pending replacement invalidates the earlier challenge without losing its budget.
Five failed guesses and five-minute expiry are strict; failed attempts must commit
before returning a rejection. A successful code is single use, grants at most ten
minutes of step-up within session/grant retention, and is invalid across sessions,
grant rotation, current phone changes or configuration changes.

Public mutation actions/options, notification links and activation, full consumer
registration, cleanup/browser/cloud acceptance remain required by the full goal.

Final affected Auth/Firestore integration passes 208/208 across nine suites
(474.83s), including 28 verification cases, signed SYSTEM status acknowledgement,
absolute session bounds and existing portal/outbound/template/BOT/handoff/webhook
regression. No timeouts or authority/concurrency assertions were relaxed. See
`docs/firebase/NATIVE_PORTAL_VERIFICATION.md` for configuration and remaining scope.

Final native units 63/63, retained API units 155/155, workspace build/lint/typecheck
and actual exported Functions runtime smoke pass. Runtime OTP assertions exercise
protected fail-closed guards with the live provider disabled; the successful
authentication delivery/verification path is covered by emulator integration with
an injected provider transport. Browser and real provider/cloud acceptance remain
pending.
