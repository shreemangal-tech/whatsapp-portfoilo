# Deep-audit remediation — 2026-08-16

The fixes requested in `CLINIC_SIMPLE_ROLES_AND_REMAINING_FIXES.md` are implemented without adding custom permissions, a `MANAGER` database value, or a doctor login role.

## Product decision

- `OWNER` displays as **Owner**.
- `ADMIN` displays as **Manager**.
- `RECEPTIONIST` displays as **Receptionist**.
- Team access choices remain **Manager** and **Receptionist**.
- Manager keeps the existing operational permissions and cannot manage the team or WhatsApp connection.

## Closed findings

- AUD-001: the production dependency graph uses patched `nanoid`; the high-severity production audit passes.
- AUD-002: the complete local release gate passes, including all three production images.
- AUD-003: Platform Owner bootstrap is serialized with a transaction-scoped PostgreSQL advisory lock and concurrent coverage.
- AUD-004–005: production metrics fail closed and Swagger is disabled unless explicitly enabled.
- AUD-006–009: WhatsApp date/service pagination, all-doctor availability search, and shared currency formatting are covered.
- AUD-010–012: same-clinic database constraints, 50-way multi-instance booking concurrency, and safe timezone-change policy are covered.
- AUD-013–016: UI baseline tests, appointment/conversation cursor pagination, and request/audit correlation are covered.
- ROLE-001–005: the simple role labels, unchanged permission matrix, small selector, and enum round-trip behavior are covered.

## Verification evidence

- format, lint, typecheck, production dependency audit, and build: pass
- unit: 198 tests pass
- database integration: 3 tests pass
- API integration: 114 tests pass
- E2E command: pass (5 API checks and 58 admin checks)
- fresh database: all 15 migrations apply
- production images: API/worker, migration, and admin build
- restore drill: custom-format dump restored into an isolated test database; 15 applied migrations and a known sentinel record verified; disposable database and dump removed afterward

External production infrastructure and Meta account acceptance remain deployment prerequisites. They are not application-code defects and are not simulated locally.
