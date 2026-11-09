# ADR 026 — Firestore conditional atomic commits

Status: implementation and emulator verification; real-cloud acceptance pending.

The server SDK's pessimistic transaction path repeatedly stalled on emulator
read-lock upgrades under 100-way contention. Increasing retries did not produce
repeatable bounded progress. Keep that failed evidence; do not claim it passed.

Implement `@clinic/firestore` using strong document reads, update-time/existence
preconditions, and one atomic Firestore WriteBatch commit. Every read document is
conditionally fenced during the commit, including user, clinic, membership and
otherwise read-only references. Existing read-only records receive only an
internal `_commitFence` field update; missing reads use a conditional absent
delete, which cannot delete a subsequently created record. Mutations on those
records use the observed update version. Any failed precondition aborts the whole
batch and retries with bounded jitter. Callbacks contain no external effects.

Queries are allowed only with an explicitly read AND written domain gate, and
all writers affecting query membership must update that gate. Captured result
document versions protect changed/deleted results; the gate protects phantoms.
Do not use this protocol for an unfenced range query. Booking occupancy is keyed
by doctor/minute; token allocation and transitions share session fencing.

The transaction linearizes at successful atomic commit: every document used by
the decision must still match its observed version. A concurrent authorization,
doctor, patient or booking change therefore prevents commit. Per-attempt state is
local only; no mutex or request serialization is authoritative.

This adds writes to read dependencies and can contend on authorization documents.
Measure costs, latency and real-cloud semantics before staging acceptance. The
adapter rejects >450 operations/read documents by default rather than splitting an atomic
business mutation. Deletion workflows must use explicit bounded sagas. SDK
timestamps remain authoritative preconditions; no JS numeric revision alone.

ADR084 adds an explicit bounded budget for validated signed webhook intake,
preserving the default and every conditional read fence. It does not split
receipt acceptance or change scheduling/deletion transaction limits.

References: [atomic Commit](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/commit),
[write preconditions](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/Write).
