# ADR 072 — Native dashboard and appointment analytics

Status: accepted and locally verified.

Preserve PostgreSQL and the retained three GET contracts, permission requirements,
five-item dashboard lists and inclusive 366-day analytics limit. Share the pure
appointment-status count mapping with the SQL service; its persistence queries and
response semantics stay unchanged. Verify both adapters against real disposable
persistence. Do not introduce precomputed counters or fake dashboard data.

Derive clinic access from the authenticated membership. Fence read queries with
the same clinic document maintained by domain writers. Read histories in bounded
pages, use aggregate counts for daily statuses, and join only selected dashboard
rows through existing scoped readers. Token-queue daily counts use the stored
session local date; upcoming queues remain eligible until their session ends.
Use clinic-calendar day boundaries, including DST, rather than fixed UTC days.

The native owner overview uses the existing catalog's current bookingReady result
for Doctor setup, including inherited clinic hours and usable service durations.
This deliberately avoids duplicating the retained overview's simpler schedule-row
check, which can disagree with current booking readiness. Template readiness uses
current trusted provider catalogue evidence and existing connection readiness.
Keep the retained DTO fields and authorization requirements.

No business logic is added to controllers or React. Register the contracts and
indexes, test tenancy/RBAC/timezone/queue/history/setup behavior and exercise the
exported Function before declaring local module completion. Cloud index, cost and
browser commissioning remain separate release gates.

Verification: native integration 13/13, retained SQL analytics integration 3/3,
workspace unit tasks 17/17, lint 20/20, typecheck 24/24, build 12/12 and parity
guard 6/6 pass. Exported Functions runtime verification passes all three new
analytics routes and the prior regression journeys with live providers disabled.
The local runtime is Node26; deployed Node24 acceptance is still pending.
