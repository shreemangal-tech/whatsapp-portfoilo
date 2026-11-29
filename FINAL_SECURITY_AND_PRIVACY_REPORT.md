# Security and privacy audit

29 November 2026. **INCOMPLETE; production BLOCKED.** No production credentials,
production access, paid model calls, destructive migrations, merge or deployment
were used. Audit databases and Redis are dedicated disposable loopback services.
Fixture secrets and fixture model responses are test-only, not release evidence.

## Verified boundaries

- Existing signed Meta ingress, deduplication and durable queues remain the only
  webhook path. M03/M04/M06 integration uses actual signed requests and relational
  source membership rather than unowned message JSON.
- Tenant/contact/conversation scope, worker lease/fence, source spans and action
  authorization remain enforced. Old stored stages cannot authorize a newly
  generated action plan. No security guard or messaging window was removed.
- Exact server-rendered visible calendar choices are independently verified and
  frozen with their outbound evidence. Queued/failed/uncertain/forged offers and
  tampered labels, rows or foreign references do not authorize booking/delivery.
- Current tenant booking policy and transaction/overlap checks remain authoritative.
  A worker crash regression preserves one real booking and one durable notice,
  no duplicate action, and an OPEN source obligation.
- Memory mutation requires verified exact current source, active objective scope,
  current epoch/revision and lease. Fresh post-expiry singleton replacement is
  atomic; old source replay and historical renewal are refused. Expired names
  cannot reappear through contact-record recall.
- Owner memory-control HTTP tests cover authentication, authorization, corrections,
  conflicts and erasure. Erasure/stale analysis/outbound tests passed with real
  disposable PostgreSQL and deterministic providers.

M05 complete turn-store/memory-erasure suites passed 37/37; M06 complete
booking/turn-store suites passed 65/65. These overlap and must not be summed as
independent scenarios. Root final verification is tracked in the persistent
report. Dependency audit at a06c489 returned exit 0 at the high threshold:
**0 high/critical, 3 moderate and 2 low** advisories. Remaining advisories are
not a clean bill of health and were not suppressed.

## Unresolved privacy and release risks

Round 2 R2-M01 reproduced a booking-only expiry/conflict bypass: raw patient.name
created an appointment even when model identity was suppressed. Booking now uses
the same effective identity helper as model context, with no additional queries.
The five-case focused PostgreSQL matrix passed; expired/conflicted/missing names
create no appointment, while live facts and independent contact labels still do.
This controls use of retained identity, not physical erasure of that identity.
See the persistent report for final broader verification and remaining risks.

`turns/memory-store.ts` normal contact-memory erasure retracts structured facts
and clears selected projections, but does not physically erase raw messages,
webhook payloads, inquiry subject/details, audit history or ordinary turn
journals. The legacy full-retraction option additionally clears journals; it is
not the normal contact-erasure path. Model-facing redaction is not full storage
erasure. Scope and retention acceptance remain incomplete.

`record-deletion/deletion-mutations.ts` has a separate destructive patient purge
which deletes related conversations, inquiries, meetings and memory, while
retaining purged outbound references; it is not interchangeable with a request
to forget one fact. It was source-inspected and not invoked on real data.
Raw webhook payloads and external provider/backup retention need explicit
reconciliation before a full deletion guarantee can be accepted.

R2-M02 reproduced privacy resurrection with a signed old receipt and future
provider time. The existing provider-time boundary now also requires the
tenant-scoped original META receipt after erasure. Memory/objective writes,
current model inputs, obligations, recent context and SQL history apply that
boundary. Five PostgreSQL cases pass, including missing/foreign receipts and a
legitimate fresh source; eight boundary units pass. Hidden retained rows are
filtered before the history limit. No rounding, relaxed timestamp guard or
destructive retention change was introduced. External legacy rows without
receipts fail closed after erasure; imported/internal rows with no provider ID
retain an unproven server-time assumption. Wider skew/late chronology and legacy
reconciliation remain open. Recovery validates actual live results and epochs;
broader journal privacy, retention and partial-stage acceptance remain incomplete.

Live Meta template/consent/window acceptance, configured model provider retention,
security configuration of a deployed environment, hosted CI, rollback/drain,
admin container and complete chaos acceptance remain unverified. Local API
container readiness passed with isolated PostgreSQL/Redis, non-root UID 100 and
workers disabled. The non-root migration image executed all migration checks
with none pending. That is local synthetic readiness, not deployment. No deployed
tenant security or legal compliance certification is claimed.
