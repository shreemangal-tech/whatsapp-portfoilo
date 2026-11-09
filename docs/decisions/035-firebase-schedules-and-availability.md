# ADR 035 — Native schedules and availability

Status: Accepted for local implementation; cloud acceptance pending.

Continue the separate Firebase backend while preserving PostgreSQL. Native
Doctor records retain bounded weekly ranges/breaks; dated exceptions are clinic
scoped records. Schedule mutations, exception uniqueness/deletion and audits
commit atomically behind the clinic gate required by ADR034. Audits of weekly
changes include bounded hours/mode snapshots, not unbounded exception history.

An omitted scheduleMode preserves the stored mode. Explicit mode selection also
requires DOCTOR_WRITE. Inherited breaks must fit the clinic's current hours;
custom breaks/ranges use the shared contracts. Doctor self-service derives the
Doctor ID from current membership and linked active profile on every operation,
requires the doctor_availability feature and cannot override scheduleMode or
choose another Doctor through a body or route parameter. Revocation/link changes
are fenced at commit. Doctor profile and schedule/exception own-resource routes
are included; own appointments and queues remain later packages.

Extract the pure booking candidate/slot generation mapping into the existing
shared scheduling package. Native catalog readiness and availability resolve
one effective candidate from the same revisioned assignments, clinic currency,
service overrides, hours, breaks and exceptions. SQL compatibility wrappers use
the same generator. Native day/earliest/date discovery follows current SQL
timezone, horizon, lead-time, ordering and 20-slot contracts.

Availability reads actual clinic-scoped HELD/CONFIRMED appointments using UTC
overlap bounds, including appointments beginning before the requested local day.
Range results use the complete clinic writer gate, avoiding a 450-record read-set
limit. Every future appointment writer must mutate the clinic gate and persist
canonical UTC startAt/endAt fields. Availability is advisory; booking/reschedule
must still revalidate configuration and overlap inside its atomic commit. This
package does not claim appointment/concurrency lifecycle completion.

Internal available-date discovery uses real generated free slots and supports
validated reschedule exclusion. It is not an additional public REST operation.
Composite indexes and real-cloud cost/contention remain staging acceptance.
No default schedules, sample appointments, cloud resources or production switch
are introduced.
