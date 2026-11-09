# ADR 078 — Dedicated reminder recovery

Status: implemented and verified locally; cloud/live acceptance remains separate.

Preserve PostgreSQL. Add its retained reminder replay contract using the existing
reminder/notification/outbound pipeline. Clinic-scoped UUID lookup must resolve to
the persisted deterministic reminder key. Recheck current appointment, original
schedule, queue anchor, reminder policy, entitlements, notification pointer and
recipient. Never revive cancelled, superseded, future or expired work.

Pre-transport failures reopen durable staging with the current recovering actor.
Known-unsent transport failures reuse the existing transport; accepted delivery
failures reuse ADR077's separate attempts and historical callback isolation.
Reminder and notification current-message references move together. Keep ordinary
message replay unable to recover reminder-origin sends. Audit the reminder UUID
and preserve the original delivery history. Recheck the captured operator during
dispatch, including failures recovered before an outbound message exists.

Project a current signed delivery failure into reminder failure visibility even
when transport acceptance previously marked the reminder sent. Historical
callbacks cannot settle the new current attempt; cancellation remains terminal.
Verify all three recovery cases, concurrency, tenant/RBAC, stale policy/state,
operator revocation and existing confirmation/reminder journeys before completion.

Authentication expiry uses the identity layer's wall clock, consistently with
FirebaseAccessService. The injected appointment/scheduling clock must not change
the lifetime of a freshly authenticated recovering operator.

Verification: final reminder/retention/outbound integration passes 71/71 (240.38s),
with the last malformed reminder guard passing separately (1/1, 8.93s). All 22
reminder cases are covered; confirmation/ordinary-message suites pass 66 cases.
Workspace unit tasks 17/17 (native 89), lint 20/20, typecheck 24/24 and build 12/12
pass. Retained SQL operations passes 5/5 (6.36s) after all 32 migrations on fresh
disposable persistence; the project was removed. Exported Functions HTTP/trigger
regression passes reminder authentication/missing-resource handling and prior
journeys with providers disabled. Positive retries use direct persistence/worker
tests. Local Node26/cloud Node24/browser/provider acceptance remain separate.
