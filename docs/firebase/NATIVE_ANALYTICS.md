# Native dashboard and appointment analytics

Firebase implements the three retained analytics routes under ADR072:

- `GET /api/v1/analytics/dashboard?date=YYYY-MM-DD`
- `GET /api/v1/analytics/appointments?from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/v1/analytics/owner-overview`

All resolve access from the authenticated membership. Dashboard and appointment
history require `DASHBOARD_READ`; owner overview additionally requires
`TEAM_MANAGE` and `WHATSAPP_MANAGE`. The clinic header selects a clinic and never
grants access. Strict date queries reject extra fields, invalid dates, descending
ranges and ranges over 366 inclusive calendar days.

Daily time-slot counts use the clinic's local-day UTC boundaries. Token-queue
counts use the persisted session's local date, and upcoming queue appointments
remain eligible until that session ends. History groups persisted appointment
start times in the clinic timezone, matching the retained history contract.
Empty dates return zero counts. Shared pure lifecycle mapping keeps SQL and
Firestore status totals aligned.

Dashboard lists contain at most five actual appointments, conversations or
message failures. Existing scoped readers resolve patient, doctor, service and
queue data. Human handoff counts use open, requested, untaken conversations.
Failed and uncertain outbound messages remain visible. History and failure scans
use bounded pages; daily counts use Firestore aggregates. These queries still
have cost proportional to actual matching records and queue sessions; pagination
does not imply constant total reads.

Owner setup uses current catalog booking readiness, connection claims and trusted
provider template approvals. The native readiness rule includes inherited clinic
hours and usable service durations; this intentional difference from the older
SQL overview's schedule-row check is recorded in ADR072.

Local verification: native analytics integration 13/13 (20.88s); retained SQL
analytics integration 3/3 (6.81s), with all 32 migrations applied on the disposable
test database. Cases cover tenant isolation, RBAC, actual status counts, UTC/local
midnight, a 25-hour DST day, queue session dates, handoff/failures, 421-row history
pagination, the 366-day limit, HTTP contracts and current template approval changes.
PostgreSQL data is preserved; temporary test containers were removed.

Workspace unit tasks 17/17, lint 20/20, typecheck 24/24, build 12/12 and parity
guard 6/6 pass. Exported Functions runtime checks pass the three new analytics
routes and prior WhatsApp, appointment, notification and portal journeys with
live providers disabled. The local emulator uses Node26.

Cloud index deployment, cloud cost/Node24 acceptance and browser commissioning
remain release gates. Route parity is tracked in
[the current comparison](CURRENT_API_PARITY.md).
