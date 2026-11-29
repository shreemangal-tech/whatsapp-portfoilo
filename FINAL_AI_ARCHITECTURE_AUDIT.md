# AI architecture audit — Round 2 closure

29 November 2026. Verified source `400ce15`. Requested stabilization work is
complete; broader acceptance is INCOMPLETE and production remains **BLOCKED**.
Groq PR #16 remains separate and was not duplicated, merged or tested here.

The existing signed Meta webhook, durable ingestion, scoped lanes/leases,
transactional executors, independent authorization, exact-envelope verification,
frozen dispatch and signed delivery reconciliation remain authoritative. No new
webhook, provider integration or architectural replacement was introduced.

`webhook-event-processor.service.ts` selects the persisted runtime: inherited V1
without a V2 pin; explicit V2 owns grouped inputs, including while paused. V1
retains contextual planning and legacy workflows/lexical routing. V2 retains
ContextBuilder, strict generic action contracts and the common model pipeline.
The production tenant pin, deployed SHA and incident trace remain unknown.

Under `apps/api/src/portfolio/turns/`, the verified Round 2 changes are:

- Atomic scoped source/intent/result journals survive executor commits. Recovery
  validates scope, source digests, epoch, revisions, live results and fencing.
  Committed mutations never regain executable authority or run again. Missing
  results with an intact committed cursor cannot fall through to fresh planning.
- A genuinely pending booking stage after committed memory uses durable argument
  references, fresh independent authorization of the full set, current offers,
  identity, policy, dependencies and transactional overlap checks. Later signed
  lane input blocks resumption. Partial approval executes no subset.
- Persisted public read arguments support fresh calendar reads during recovery;
  old stored slot JSON is never promoted to fresh authority.
- Compatible compound requests use typed dependency/resource validation.
  Unsupported or contradictory proposals remain rejected. Current eligible
  visible sources may receive rendering-only clarification through normal
  composition and independent verification. Questions leave obligations OPEN.
- Pending authorization denial can acknowledge genuine committed memory and
  clarify the unperformed booking without repeating memory or changing the
  original journal. Rejected final wording produces no outbound message.
- Exact natural-reply/action evidence coordinates existing utility notices and
  outbound dispatch. ACK means DISPATCHED; signed delivery/read controls RESOLVED.
  Unknown outcomes never authorize another confirmation. Genuine failure can
  reopen the idempotent approved utility notice.
- Effective identity, incomplete-result obligation classification and trusted
  first-receipt erasure chronology remain enforced. No security/timestamp guard
  was weakened.

The exact original signed replay used `whats your name ?`, `i want a wevsite`,
`i want a website`, `yes please schedule the meething`. Six V1/V2 original,
Hindi and Hinglish fixture cases exercise 24 customer turns. Complete traces
from `p2-booking-actions.integration-spec.ts` are in the final integration log
(`AUDIT_M03_FIXTURE_TRACE` / `AUDIT_M03_FIXTURE_STAGES`). V1 ends at DATE, V2 at
SELECT_DATE with missing-date obligation OPEN; both create zero premature
appointments and deduplicate sends/receipts. This proves configured fixture
routing and context continuity, not real-model meaning or the live incident.

Final evidence: 34/34 uncached workspace tasks, 1518 units, 511/511 API integration,
16/16 database integration and 6/6 API E2E. Focused pending recovery 33/33 and
memory 28/28 overlap that cumulative suite. Legacy/invalid journals fail closed;
arbitrary conditions and automatic recomposition after an already-sending utility
remain limited. See [readiness](FINAL_PRODUCTION_READINESS_REPORT.md) and
[the persistent report](docs/portfolio/FINAL_ENGINEERING_AUDIT_PROGRESS.md).
Historical failures remain there and in Git history. Earlier universal
no-reconstruction/zero-additional-model-call descriptions are superseded.
