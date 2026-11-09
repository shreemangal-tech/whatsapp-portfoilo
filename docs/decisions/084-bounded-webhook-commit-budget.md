# ADR 084 — Explicit budget for bounded webhook intake

Status: implemented; fresh affected integration passes 115/115, including seven
new budget/rollback cases, and the exported Node24 runtime passes. Full evidence
is recorded in `docs/firebase/LOCAL_TEST_VERIFICATION_2026-10-23.md`. Cloud
acceptance remains separate.

The full regression found that the existing maximum 100-event/25-phone webhook
test now exceeds ADR026's conservative 450-operation application budget. Permanent
removal adds absent/present provider and correlation tombstone checks and contact
purge guards. Removing those checks, splitting receipt acceptance into partial
commits, or reducing the accepted event count would break required behavior.

Keep 450 as the default conditional-commit budget for every existing caller.
Allow an explicit, validated server-side operation budget up to 1,250. Only signed
webhook intake selects the larger budget. Keep the existing 256 KiB raw envelope,
100 unique event and 25 phone limits, complete input validation, every read-version
and absent-document precondition, and one atomic commit for all receipt effects.
The larger bounded budget covers the per-event receipt, tombstones, ownership,
job, message, clinic, connection, contact and optional purge-job dependencies,
including historical recipients with different clinic owners. It is not a client
option and does not increase the limits of scheduling or deletion transactions.

Firestore removed its former 500-write Commit/transaction limit on March 29, 2023. The current API limit is 10 MiB per request, with separate per-document
field-transformation limits. Intake stores normalized individual events rather
than duplicating the entire envelope in every receipt; its small fence updates
and bounded payload remain well below that request-size limit. The installed
server SDK retains one Commit request for the write batch.

Verify that the original maximum-size delivery batch succeeds, invalid ownership
late in the envelope rolls back all earlier receipts, replays remain idempotent,
default callers still reject an oversized commit, the explicit budget also has a
hard ceiling, and a changed read aborts the entire larger commit. Rerun relevant
webhook, historical delivery, removal and shared conditional-commit regressions.

References:

- [Firestore release notes, March 29, 2023](https://docs.cloud.google.com/firestore/docs/release-notes#March_29_2023)
- [Firestore request and transaction limits](https://firebase.google.com/docs/firestore/quotas#writes_and_transactions)
