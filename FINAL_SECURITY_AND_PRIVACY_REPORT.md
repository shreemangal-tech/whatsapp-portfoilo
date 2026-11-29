# Security and privacy — Round 2 closure

29 November 2026. Source `400ce15`; acceptance INCOMPLETE; production **BLOCKED**.
No production access, paid call, live messaging, destructive data operation,
migration change, merge or deployment was performed.

Existing signed ingress, deduplication/queues, authenticated tenant membership,
source scope, leases/fences, revisions and memory epochs remain mandatory.
Durable journals cannot restore authorization receipts. Pending mutations need
fresh independent full-set authorization and transactional dependencies;
committed stages never repeat. Exact visible offers, effective identity, current
policy and transactional overlap protection remain booking authority. Rendering
hints grant no mutation power. Reply verification, approved-template/consent/window
controls and budget checks were not weakened.

Final execution passed 1518 units, 511 API integration, 16 database integration
and six API E2E tests. These cover exercised tenant/auth/idempotency/concurrency,
stale-state, privacy and recovery boundaries; they are not a production pentest
or formal legal/privacy compliance certificate.

Structured erasure retracts memory/projections, advances epochs and blocks the
tested stale recall/recovery. Provider-time boundaries additionally require the
scoped original signed receipt; an old queued source with future provider time
cannot resurrect erased memory or enter model/history context. Filtering precedes
history limits. External legacy rows missing receipts fail closed after erasure;
internal/imported rows without provider IDs retain an unproven server-time assumption.

This is **not physical deletion** of raw messages, webhook payloads, inquiry
subject/details, ordinary analysis/action results, frozen plans, audits, providers
or backups. The scoped action journal avoids copying raw quote/value fields;
other stores still contain historical personal data. Retention durations, owner
historical visibility, provider/backup reconciliation and legacy resurrection
policy need policy and engineering acceptance. No data was purged to pass tests.
The separate patient purge is not equivalent to forgetting a fact and was not
invoked on real data.

Production dependency audit passed the high threshold with **zero high/critical,
three moderate and two low**. The low-threshold run correctly failed, retaining:

| Dependency | Advisory            | Severity |
| ---------- | ------------------- | -------- |
| fast-uri   | GHSA-w74x-v6f9-j3xg | Moderate |
| fast-uri   | GHSA-wjr9-j795-jxcr | Moderate |
| fast-uri   | GHSA-xhq7-xmqj-769h | Low      |
| fast-uri   | GHSA-333x-w4r6-6crp | Low      |
| qs         | GHSA-6pq8-jhm2-2vcw | Moderate |

No allowlisting or out-of-scope upgrade; reachability/exploitability unassessed.
Only example env files are tracked in the inspected tree. A full secret-scanner
run is not claimed (gitleaks unavailable). Both Compose validations and synthetic
TLS Nginx syntax passed; inherited listen/http2 warnings remain.
Container readiness results are recorded in [readiness](FINAL_PRODUCTION_READINESS_REPORT.md).
Live Meta, deployed secrets/provider retention, hosted CI, rollback/drain and
pilot acceptance remain unverified. Separate Groq PR #16 is not included in this
branch's evidence. [The persistent report](docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md)
retains intermediate failures and remaining chronology/concurrency risks.
