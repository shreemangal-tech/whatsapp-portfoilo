# ADR 033 — Native clinic settings and reminder policy

Status: Accepted for local implementation; cloud acceptance pending.

The parallel Firebase backend stores the bounded (28 range) opening-hours list
inside its clinic document. Profile and hours changes are atomic with audit logs.
Existing freshly provisioned native clinics without this field mean no configured
hours; new clinics explicitly store an empty array. No sample hours are supplied.

Timezone changes query future HELD/CONFIRMED appointments behind the clinic gate.
All appointment writers must mutate that same gate, preventing a concurrent
booking from escaping the guard. Dates are ISO UTC; local hours retain wall time.

Clinic currency is canonical for native doctor/service prices. Native catalog
serializers must obtain it from the fenced clinic document rather than copying
currency into every catalog row. Historical appointment price/currency snapshots
remain unchanged. This replaces the SQL bulk currency update with one atomic
change without imposing a Firestore write-count limit on clinic catalog size.
The shared profile response accepts 160-character names, matching the existing
platform provisioning contract; the existing profile edit limit stays 120.

The pure reminder timing policy is shared with the retained SQL adapter.
Reminder flag changes atomically request a revisioned reconciliation. A bounded
worker walks appointments by document ID, applying current clinic flags,
entitlements and appointment state in conditional commits. It cancels obsolete
scheduled records, creates deterministic appointment/type/time keys, and never
requeues SENT records. Token reminders use the linked queue session start time.
Each cursor advance and its policy writes commit together; superseding settings
reset the cursor and obsolete workers cannot advance the new revision. Firestore
events and a recovery sweep resume unfinished work. This worker schedules records
only; actual provider delivery and appointment lifecycle integration remain later
work packages. Future delivery must revalidate live policy before external effects.

PostgreSQL, existing SQL reminders and production configuration remain intact.
