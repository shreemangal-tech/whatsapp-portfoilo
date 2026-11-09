# ADR 055 — Ordered native booking workflow

Status: Accepted; internal ordered booking locally verified. Complete consumer pending.

Implement an internal deterministic workflow executor on the signed inbound and
patient appointment plans. Keep PostgreSQL available. New input jobs carry an
immutable Firestore server enqueue timestamp. Before consuming a conversation,
bounded migration pages assign legacy pending inputs their document create time.
The executor processes only the earliest pending enqueue timestamp/document ID
under the existing clinic query fence. Projection revisions do not discard valid
backlogged input. No process-local lock or external provider call occurs in the
domain transaction.

Persist a tenant/conversation/patient/BOT-epoch-bound workflow state and current
menu grants. Opaque signed menu IDs bind the current menu revision, action ID,
scope and expiry. The action data remains server-side and resource IDs are still
revalidated. Every new prompt replaces the grant revision so an older confirm
cannot confirm a replacement draft. A signing key is injected; no sample secret
or production default is allowed.

New input jobs also capture their projection BOT epoch. Current authority blocks
them across takeover/resumption before staging any reply or mutation. Legacy jobs
may omit the epoch and remain subject to full provenance, current authority and
epoch-bound workflow state/grant validation. A server
versioned input with missing enqueue metadata requires review rather than skipping
ahead. Persisted PROCESSING/otherwise inconsistent active input is also held for
review; do not assume a previous worker's outcome.

Implement real service/doctor/date/time-slot or queue-session selection, fresh
quoted terms, explicit confirmation and transactional booking/reply/state/source
completion. Paginate all lists within provider limits. Stale capacity or terms
must re-prompt instead of booking. Plain text cannot confirm an appointment.

This package's executor remains internal until the complete root/information,
my-appointment/move/cancel and human-handoff behavior is implemented and accepted.
Do not register a production trigger exposing an incomplete replacement workflow.
Its booking flow is exercised by real signed emulator intake, not seeded intents.
Trigger/recovery registration, SYSTEM handoff/notification intents, remaining
workflow/portal/API/UI modules and cloud acceptance remain in the full goal.

Local evidence: final affected integration 93/93 (254.98s), including 18 signed
booking workflow cases and existing BOT/webhook/patient/queue regression; native
units 52/52 (8 grant cases), retained API units 155/155, workspace build 12/12,
lint 20/20 and typecheck 24/24 pass. Existing exported Functions runtime regression
passes with live provider disabled; the new internal executor is deliberately not
registered as a trigger. No full-backend or cloud completion claim is made.
