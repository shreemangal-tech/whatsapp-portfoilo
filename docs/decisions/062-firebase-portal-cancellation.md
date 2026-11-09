# ADR 062 — Native patient portal cancellation

Status: Accepted; cancellation locally verified.

Preserve PostgreSQL. Add cancellation as a separate module before portal
rescheduling. Reuse the existing patient appointment mutation kernel so appointment,
queue cancellation, reminder invalidation, events and audit share one conditional
commit. Record a real portal-session patient actor; never fabricate a staff user or
inbound automation job.

Both prepare and commit require exact origin, JSON, CSRF, current session/grant/
patient/plan authority and a fresh step-up backed by its actual VERIFIED challenge.
Recheck the verified recipient and configuration, not only a session timestamp.
Preparing captures the current appointment and queue state for at most five
minutes. Commit rejects changed state, consumed/expired intent, and queue entries
which are no longer WAITING. It repeats the current domain time/status checks.

A UUID idempotency key is session-bound. Same-key/same-intent replays return the
persisted result after current security authorization without repeating domain
writes. Same-key/different-intent conflicts; a consumed intent cannot execute under
a new key. Grant retention after cancellation can only be shortened.

Advertise cancellation only when the action module is configured and the current
appointment is eligible. Reschedule remains unavailable until its own routes and
options are implemented. Notification delivery, browser and cloud acceptance remain
part of the full Firebase objective.

Final cancellation integration passes 17/17; the five affected retained portal
and patient booking/queue suites pass 92/92 in the preceding run. Native units
63/63, build, lint, strict typecheck and actual exported Functions runtime smoke
pass. Runtime asserts that prepare and commit reject a valid but unverified
portal session; successful OTP/cancellation HTTP behavior is exercised by real
Auth/Firestore integration with an injected provider transport. Live provider,
browser, Node 24 cloud and scheduled recovery acceptance remain pending.
