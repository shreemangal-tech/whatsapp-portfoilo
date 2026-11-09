# ADR 067 — Compare Firebase against the retained PostgreSQL API

Status: audit and compatibility repairs locally verified; full parity pending.

The retained NestJS controllers and shared domain contracts remain the behavioral
reference. Generate a current controller inventory, rather than assuming the
historical S00 snapshot is still complete. Compare normalized method/path and
success status against native OpenAPI, and keep explicit lists of missing routes
and asynchronous response differences. The audit must fail for new, removed or
changed exceptions until they are reviewed; an acknowledged gap is not parity.

Restore the retained `/patient-portal/reschedule/options` URL while preserving
the existing native `/reschedule-options` alias. Both use exactly the same secure
service. Align synchronous appointment/Doctor/queue, conversation takeover and
new-link and queued staff-message success codes with the retained 201 responses. These changes do
not alter booking, reminder or send state transitions.

Queued staff TEXT/TEMPLATE messages retain their existing `QUEUED` bodies and
durable asynchronous delivery, matching the retained API's 201 creation response.
The two existing native asynchronous template setup/refresh endpoints
continue reporting 202 and durable queue/progress contracts. Their different
provider-completion semantics are explicitly recorded as unresolved compatibility
work, not hidden by mechanically returning a SQL-shaped success. Missing APIs,
automatic workflow/reminder consumers, cleanup and deployment remain outstanding.

Verify PostgreSQL behavior only against a newly isolated `_test` database and
Redis instance on dedicated localhost ports. Never migrate, reset, seed or write
the user's existing database. Keep both backends available, without dual writers.
