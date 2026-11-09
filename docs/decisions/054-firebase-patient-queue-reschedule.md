# ADR 054 — Native patient queue rescheduling

Status: Accepted; internal patient queue moves locally verified.

Preserve the retained SQL patient queue reschedule behavior: move a WAITING entry
to a different current OPEN session of the same doctor, keep appointment/reference/
entry identity and quoted money, allocate a fresh monotonic target token and leave
the original session counter unchanged. Called or terminal entries cannot move.
Revalidate patient ownership, original-start cutoff, active catalog, derived
session range and fresh capacity in the committing conditional transaction.

Extend ADR053's internal patient adapter, without a public endpoint or invented
staff actor. The queue service prepares session/entry/counter changes; the existing
appointment reschedule kernel prepares appointment/event/audit/reminder changes.
All reads precede apply, allowing workflow state, source completion and reply to
commit atomically. The native appointment's denormalized queue session ID must
move with its entry. PostgreSQL is retained unchanged.

Verify successful move and reminder anchors, preserved fee/IDs/history/counters,
same-session/current/terminal/cross-doctor/cross-clinic rejection, stale/full target,
rollback with reply, concurrent allocation and final-commit authority changes.
Full deterministic consumer, portal grants, notifications and cloud acceptance
remain required parts of the active backend goal.

Local verification: the expanded run passes all 79 existing affected patient/
staff/Doctor/queue/BOT tests; its only failure (94/95) was the new plan-denial
assertion expecting feature denial instead of the existing unassigned-subscription
code. After correcting that assertion, the final queue-move repeat passes 16/16
(48.09s). Workspace build 12/12, lint 20/20, typecheck 24/24, native units 44/44,
retained API units 155/155 and actual Functions runtime regression pass.
