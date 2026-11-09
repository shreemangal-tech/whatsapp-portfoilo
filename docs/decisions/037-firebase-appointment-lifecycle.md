# ADR 037 — Native appointment lifecycle and atomic reminder staging

Status: Accepted and verified locally; cloud acceptance pending.

Keep PostgreSQL and implement the staff appointment contracts in the separate
Firebase backend. Share the deterministic state machine without changing SQL
behavior. Create CONFIRMED time-slot bookings using current active patient,
Doctor/service assignment, schedule, timezone, lead/horizon and effective terms.

Every appointment writer changes the clinic gate. Re-read current authorization,
catalog and half-open interval blockers in the conditional transaction. Fencing
that gate prevents concurrent inserts, schedule edits, deletion and timezone
changes from publishing against a stale view. No process-local lock is a
correctness boundary. All future queue, portal, webhook and deletion writers
must maintain this same gate.

The native lifecycle uses these gated overlap queries rather than the experiment's
minute occupancy rows described in ADR026. This keeps long visits within the
450-operation atomic commit bound. Clinic/auth contention and write cost require
real-cloud measurement before acceptance.

Prepare reminder reconciliation from proposed server-owned appointment state
before any writes. Apply appointment, events, audit, reference claim and reminder
changes in one commit. A lifecycle mutation encountering an oversized inconsistent
reminder backlog fails explicitly rather than publishing a partial cancellation
or reschedule; the existing bounded reconciliation worker can repair that backlog.
Already sent reminders remain sent. Actual delivery/portal notifications remain
separate unfinished modules.

Reschedule preserves the original fee/currency/timezone snapshots, as SQL does,
while validating the destination against current duration/capacity. A failed move
retains the old slot and reminders. Staff list/get returns stored references and
events; search retains SQL substring semantics through ordered scanning. Date
filters use clinic timezone for slots and session local dates for queues.

Time-slot create cannot allocate queue tokens. Queue transitions/reschedule use
the dedicated queue module; cancellation must also cancel a linked waiting/current
entry atomically. No sample data, cloud deployment, SQL deletion or production
switch is part of this package. Full Firebase completion remains unproven.
