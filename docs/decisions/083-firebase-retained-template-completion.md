# ADR083 — Complete retained template API responses

Status: accepted; local verification is recorded in `docs/IMPLEMENTATION_STATUS.md`.

The retained setup and refresh paths return SQL-compatible 201 bodies only after
their durable workers finish. Setup returns ProviderMessageOption; refresh returns
ProviderMessageRefresh. Provider submission is not approval: a new PENDING template
remains PENDING and cannot enable outbound readiness.

The existing durable job, lease, deduplication, transport uncertainty, current
authority, provider identity and complete-snapshot rules remain mandatory. Inline
driving is bounded and respects stored retry times/active leases. Unfinished work
returns a visible 503 with the existing operation progress URL. A provider timeout
does not trigger another create request. A fresh successful response is assembled
under the clinic gate with current authorization and source identity.

Explicit `/refresh/async` and `/:optionId/setup/async` aliases preserve the native
202 job acknowledgement contracts and progress APIs. They are additional Firebase
operations; retained paths use the SQL product contracts. No provider calls are
enabled in the emulator runtime. Isolated persistence tests use controlled adapter
responses, and live-provider acceptance remains separate. PostgreSQL is preserved.
