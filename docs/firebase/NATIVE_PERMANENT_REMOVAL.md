# Firebase permanent removal

ADR081 adds the retained
`POST /api/v1/platform/record-deletion/:resource/:id/permanent` endpoint and native
`GET /api/v1/platform/record-deletion-jobs/:id` progress endpoint. Tenant resources
require a `clinicId` query after current Platform Owner authorization. Root clinic
and plan removal reject a clinic override. The strict body contains the current
password and `confirmation: "DELETE PERMANENTLY"`.

Acceptance checks current authority again after password verification, including
the password hash/version. It rechecks archive state, fresh relation counts and
all permanent-removal blockers in the conditional commit that reserves the target.
The immutable request claim makes duplicate/concurrent requests reuse one job.
The target cannot be restored or referenced by new work after acceptance.

Cleanup uses a durable lease, bounded conditional batches, explicit ownership
queries and a private trigger/minute sweep. An expired lease can be reclaimed.
An accepted job can finish after the accepting session expires. Progress includes
status, stage, removed-record count and a stable failure code; failure and completion
are audited. Failed cleanup remains frozen and visible until repaired and retried
with current password confirmation. No password or provider credential is stored
in the removal job or progress response.

The retained 201 result is returned only after cleanup completes. Long-running or
failed cleanup returns 503 `DELETION_IN_PROGRESS` or `DELETION_CLEANUP_FAILED`, with
`jobId` and `progressUrl`. Inspect progress before retrying. Do not interpret a
503 as proof that removal was never accepted: the target may already be frozen.

Patients lose owned appointment/queue/reminder/portal and conversation/message
graphs, related outbox/automation/receipt/webhook work and phone/identity claims.
Doctors/services cannot be removed while appointment or queue history requires
them; eligible removal clears reciprocal assignments and linked staff/schedules.
Staff removal clears doctor links and only that clinic's membership cache entry.
Shared global user/Auth identities remain. Unassigned archived plans release only
their own code claim. Clinic cleanup removes owned records, nested template facts,
provider credentials/phone claims and subscriptions; it adjusts plan assignment
counts and leaves a minimal inactive clinic root plus audits.
Platform subscription lists reread current records and omit frozen/removed
subscriptions, so cleanup of one clinic cannot interrupt billing for other
clinics. Their plan assignments remain intact.

Clinic removal is blocked by immutable payment receipts, active appointments,
unresolved outbound/webhook/provider/template work and unfinished/failed child
removal jobs. Shared provider account locks are preserved. Operational audits are
retained under the existing audit boundary and can contain historical snapshots.

Patient contact gates prevent new raw events while cleanup runs. Minimal opaque
app/phone/provider or message UUID markers suppress signed old inbound/delivery
events before destination resolution, including after phone ownership changes.
These markers contain no patient name, recipient phone, message body or token.
Contact gates disappear when the patient is finally removed. New genuinely new
inbound messages may create a new identity after removal; old IDs stay suppressed.

See `docs/IMPLEMENTATION_STATUS.md` for verification. Cloud index deployment,
trigger/scheduler IAM and real-provider acceptance remain deployment gates.
PostgreSQL and its data are preserved.
