# ADR 044 — Native provider outcome reconciliation

Status: Implemented; native integration 233/233, native unit 23/23, contracts
104/104 and retained API 155/155 pass. Actual Functions review/password rejection,
resolution/replay and audit verification pass. Live Meta/cloud/browser acceptance
and operator rehearsal remain pending.

Retain PostgreSQL. Add Platform Owner review and password-confirmed reconciliation
for uncertain native provider mutations. This is an explicit trusted operator
attestation of a provider fact after all original dispatches have settled, not a
timeout-based unlock or automated retry. A lease timeout alone cannot prove that
the original request will never complete.

The operator must establish the result with Meta/provider support, ensure no
original request can still take effect, and reference the retained incident
evidence using an opaque non-secret reference. Do not put tokens, passwords,
patient details or clinical information in evidence references. If quiescence or
outcome cannot be established, leave the operation UNCERTAIN and its locks held.

Require current Platform Owner, clinic/session/plan checks, password revalidation
outside retryable callbacks followed by fenced hash/credential-version checks,
per-user durable throttling, the original connection revision and dispatch lease,
expired uncertain dispatch and a strict requestsSettled attestation. No arbitrary
connection edit or provider call occurs. Existing active dispatches and corrupted
ownership fail closed. Record an immutable audit and one receipt atomically.

APPLIED records CONFIRMED then uses durable fact projection; a crash recovers
without replaying a remote mutation. NOT_APPLIED records a known terminal failure
and releases owned locks atomically. Both require fresh connection review before
further setup, suppress readiness, preserve historical attribution, and invalidate
the old dispatch lease. Exact repeated resolutions are idempotent; contradictory
or stale decisions conflict. Signup cleanup observes terminal child operations;
reconciliation never authorizes the parent's next provider step.

Evidence accuracy and absence of pending remote effects are operator prerequisites,
not facts this API can infer from a timeout or a read-only state query. Real cloud,
Meta and browser acceptance remain separate from emulator verification.
