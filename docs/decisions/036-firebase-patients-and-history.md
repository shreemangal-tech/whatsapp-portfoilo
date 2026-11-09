# ADR 036 — Native patients and appointment-history projection

Status: Accepted for local implementation; cloud acceptance pending.

Patient directory/reference handling is a dependency of the next appointment
work package. Keep PostgreSQL and implement native create/list/detail contracts.
Store only appointment/contact fields: canonical WhatsApp E.164, nullable name
and email, ACTIVE/BLOCKED status, timestamps and reversible-deletion metadata.
No clinical fields, sample patients or startup data are introduced.

Creation conditionally commits a clinic-scoped hashed phone claim, patient, clinic
gate and audit. A gated duplicate lookup also detects retained records lacking a
claim; malformed or inconsistent claims fail closed. All future patient writers
must maintain the same claim and clinic gate. Retained records keep their phone
allocation until permanent deletion. Lists exclude removed patients; detail
continues to expose retained history to PATIENT_READ, matching the SQL service.
Deletion/restore/purge endpoints remain a separate package.

List search preserves case-insensitive substring semantics across name/email and
literal phone substring matching. Firestore cannot supply that SQL predicate, so
scan ordered patient pages until 250 matches or exhaustion, with deterministic
lastSeenAt-descending/ID-ascending order and de-duplication. Search is validated
and no caller regex is executed. Cloud scan cost/latency still needs acceptance.
The index explicitly declares the document-ID direction required by that tie
ordering; see [Firestore index ordering](https://firebase.google.com/docs/firestore/query-data/index-overview#default_ordering_and_the_name_field).

Use aggregate counts and bounded/paged preview/history queries rather than fake
summary counters. Detail returns the latest 100 appointments and latest stored
conversation. Doctor/service and token entry/session references are clinic scoped
and revalidated; missing/non-matching references fail rather than invent names,
queue data or histories. Queue presentation uses the current session start/end.
All future appointment/session/entry/conversation writers must touch the clinic
gate protecting query payloads.

Share pure patient presentation/history rules with SQL. Preserve its distinction:
directory next/previous uses slot start or queue session end, while bounded detail
classifies upcoming by end and active state. Counts include all stored statuses;
Doctor/service history references include retained inactive resources. An empty
history is returned only when the corresponding stored query is empty.

This package defines projection/reference shapes for upcoming writers; it does
not claim appointment creation, queue lifecycle, messaging, deletion or full
backend completion. Index deployment, IAM, Node24/cloud contention/cost and browser
acceptance remain staging work. No production switch or real provider send occurs.
