# ADR 068 — Scheduled Firebase reminder delivery

Status: accepted; locally verified.

Preserve PostgreSQL. Use the existing appointment notification outbox and outbound
adapter for due reminders, adding a REMINDER source rather than a second transport.
Reminder records remain clinic scoped. A bounded Scheduler sweep discovers due
records; idempotent staging uses the reminder's existing UUID as notification ID.
Each notification and send lease revalidates current appointment, queue-session
anchor, reminder policy, plan and recipient. Cancellation/rescheduling continues
to invalidate reminder records in the same domain transaction.

Reminders use a current approved UTILITY APPOINTMENT_REMINDER template, including
inside the messaging window, matching the retained backend. Reuse template shape,
binding and blueprint validation. Render only current configured appointment
data; reminder mappings exclude portal credentials and preserve the active link.
Keep a still-pending confirmation/link request ahead of a reminder; never replace
an unresolved send with another automatic send. Provider effects stay outside
transactions. Known rejections retain bounded transport retries; uncertain sends
are quarantined until signed delivery evidence resolves ownership.

Mirror notification settlement and stable failure codes to the existing reminder
record. A cancelled record remains cancelled even when late provider evidence
arrives. Register scheduled recovery and test real emulator persistence,
concurrent sweeps, stale-policy/appointment rejection and transport settlement.

Affected integration passes 68/68 across three suites (193.57s), including 17
reminder cases. Workspace units pass all 17 tasks (native 65, contracts 117,
retained API 155, Admin 213). Native/shared lint/typecheck and all 12 workspace build tasks pass.
The exported Functions runtime smoke passes with live networking disabled,
including direct invocation of the exported Scheduler handler; cloud timer,
IAM/index, Node24 and real Meta acceptance remain separate commissioning gates.
