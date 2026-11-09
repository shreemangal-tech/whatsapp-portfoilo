# Database architecture

PostgreSQL is the operational source of truth. Prisma ORM 7 provides the generated client through the `@clinic/database` package and uses the PostgreSQL driver adapter with a bounded connection pool and connection timeout.

All timestamps representing instants use PostgreSQL `timestamptz` and are stored in UTC. Clinic timezone names remain explicit data and are used only when generating or presenting local schedules. Local weekly times and exception dates use PostgreSQL `time` and `date` types.

Clinic-wide opening hours are local wall-clock `time` ranges keyed by weekday and clinic. They describe published business hours; doctor availability remains in the doctor schedule tables. The application validates non-overlap while PostgreSQL constraints enforce weekday bounds and start-before-end ordering.

Each clinic has at most one `WhatsAppConnection`. The clinic foreign key is unique, while provider phone-number IDs remain globally unique so the inbound webhook resolver cannot ambiguously cross tenant boundaries. Disabling a connection changes status instead of deleting message and template history.

Doctor weekly schedules and breaks have the same weekday and increasing-time
database checks. Schedule exceptions enforce the `CLOSED` versus `CUSTOM_HOURS`
nullability and time-order invariant at the database boundary. API contracts add
overlap and break-containment validation before persistence.

Tenant-owned tables carry `clinic_id`, and application repositories must include it in every tenant-owned query. A client-supplied clinic ID never establishes authorization. Cross-clinic relationship IDs must be revalidated in the domain service even when a foreign key is structurally valid.

Migrations are committed under `packages/database/prisma/migrations` and deployed with `pnpm db:deploy`. Production schema push is prohibited. There is deliberately no production seed command or sample clinic data.

The initial schema contains appointment and operational communication records only. It intentionally contains no diagnosis, symptom, prescription, report, medical-history, or clinical-note fields.
