# ADR 039 — Native token queue operations

Status: Implemented; native integration verified locally on 2026-10-18.
Original POC regression passes 28/28; the real Functions emulator staff/Doctor
queue journey passes. Cloud acceptance remains pending.

Keep PostgreSQL and implement staff and Doctor queue contracts on Firestore.
Share pure session derivation and entry transitions with SQL. Sessions are the
configured Doctor working ranges, including exceptions; breaks reduce booking
capacity rather than splitting session identity. Existing closed/counter state
survives repeated materialization. A scoped deterministic window UUID matches
SQL's clinic/Doctor/start/end uniqueness.

Every session/entry/appointment/event writer touches the clinic gate. Current
session counters and authorization documents are fenced in the conditional
commit. Allocate the earliest fresh available interval inside the selected
current configured session and increment its counter only with the appointment,
entry, reference, events, audits and session-anchored reminders. No process-local
mutex, client token number, stale slot or counter-only reservation is accepted.

Initial native 100-way allocation exposed 69 premature domain rejections when
fresh query rows were compared with older cached session/capacity reads. Extend
ADR026: before surfacing a callback rejection, strongly re-read its observed
dependencies and retry if versions/existence changed. Reject stable errors once;
never publish a rejected attempt's staged mutations. Successful writes retain
the original single conditional atomic commit. This retry is shared across
native domains, so the full integration/concurrency proof must be rerun.

The first retry fix reached 99/100 allocations with one exhausted request. Reuse
the same fresh capacity result within each transaction attempt (keyed by clinic,
Doctor/service/date/exclusion); copies prevent caller mutation, and the cache
cannot be used after staging writes. Commit gates still validate that view. Keep
64 attempts and increase capped full jitter from one to two seconds to reduce
repeated contention. No test-only serialization or reduced concurrency is used.

The resulting full native suite passes 156/156, including 100 simultaneous
allocations across two independent clients, capacity-cache boundary checks and
four rejected-callback retry/rollback cases. Earlier failed results above are
retained as evidence of the issue and its correction.

Appointment create/terminal mutations expose internal read/prepare/apply plans
so queues reuse their capacity, money, state, reminder and audit rules in ONE
commit. Read every dependency before applying plans. Queue advance compares the
expected current entry, finishes it and calls the next waiting token atomically.
Repeated call-first returns the existing current token; stale advance fails.
Close requires no waiting/current entries and remains closed.

Doctor routes resolve current linked Doctor and token_queue entitlement inside
that same transaction. They cannot select or mutate another Doctor's session.
Staff booking additionally requires APPOINTMENT_WRITE. History and snapshots
revalidate stored tenant and appointment/entry/session/reference relationships.

Portal/bot identity, patient reschedule/aggregate endpoints and actual message
delivery remain dependent unfinished packages. No cloud deployment, real
recipient send, SQL removal or production switch occurs here. Full Firebase
completion remains unproven.
