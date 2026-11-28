# Engineering bug report

29 November 2026. Audit remains incomplete; production **BLOCKED**. Findings
below distinguish product defects from incorrect test fixtures. All execution
used the isolated audit checkout and disposable PostgreSQL/Redis services.

| ID      | Finding and root cause                                                                                              | Implemented correction                                                                                                                       | Evidence                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| AUD-001 | Offline release advice hid >5% rejection in one language behind a 2% aggregate rate                                 | Require adequate answerable reviews and strict rejection threshold for each required language                                                | New tests against original module: 5 fail; fixed full P3 suite: 53 pass; commit `ef3ee89`              |
| AUD-002 | An unescaped apostrophe in the analyzer instruction terminated its TypeScript literal                               | Preserve exact runtime instruction text with valid quoting                                                                                   | 112 compiler diagnostics before; API compile/typecheck pass after; commit `01a3e92`                    |
| AUD-003 | Reliability changes had formatting drift and 15 strict lint violations                                              | Pinned formatting; explicit guards retained; no disabled rules                                                                               | Workspace formatting/lint/typecheck/units/build pass with disclosed cache use; commit `16b338c`        |
| AUD-004 | Direct executor fixture inserted a read without an acknowledged relational envelope                                 | Generate and send a real fixture offer before selecting it                                                                                   | Booking suite 17/17 after combined fixture repairs                                                     |
| AUD-005 | Rapid fixture reply used a floored provider second earlier than the prior offer's millisecond send start            | Represent the subsequent provider second in the test; preserve production chronology guard                                                   | Focused failures varied with wall-clock timing; corrected suite passed; live ambiguity remains open    |
| AUD-006 | Cancellation fixture tried to resolve a CONFIRMED meeting after cancellation committed, throwing during composition | Resolve target only during analysis; compose from actual committed results                                                                   | Zero-duplicate-notice assertions retained; booking suite 17/17                                         |
| AUD-007 | Ownership fixture assumed inline ingress grouping could never finish before its intermediate assertion              | Assert exact legal state/membership relation and final one-turn recovery                                                                     | Full API integration 398/398 at M02                                                                    |
| AUD-008 | V2 recent dialogue used a strict timestamp upper bound, dropping prior messages within the same provider second     | Include the boundary while preserving current-ID, future-time, tenant and privacy exclusions                                                 | Deterministic context RED; M03 98 affected integration tests, 985 API units; commit `e197f39`          |
| AUD-009 | All slots from a cited availability read became booking candidates, although only a subset was displayed            | Server-render selected real choices before verification; persist and validate exact envelope offers; admit only acknowledged visible choices | Original adversarial test actually CONFIRMED an unshown slot; M04 current affected integration 106/106 |

## AUD-009 — release-blocking booking authority defect

Affected production paths are under `apps/api/src/portfolio/turns/`:
`context-builder.ts`, `turn-availability.ts`, `portfolio-turn-model.service.ts`,
`portfolio-turn-processor.service.ts`, `portfolio-frozen-reply.service.ts`, plus
the new focused `turn-calendar-offers.ts` contract/render/validation helper.
Regression coverage is in `turn-calendar-offers.spec.ts` and the existing
`apps/api/test/p2-booking-actions.integration-spec.ts`.

Reproduction: one real availability read returns multiple slots. Its actual
fixture-provider reply displays the first only. The next model proposal selects
the unshown second slot; an intentionally permissive fixture authorization
verdict cannot by itself grant permission. Before the fix, PostgreSQL persisted
a CONFIRMED appointment for that unshown slot. This occurred only in a disposable
test tenant (`audit-m04-hidden-slot-red.log`).

The model may now propose `offeredSlotRefs` from server-provided `localSlots`.
The backend resolves them against cited reads, renders exact configured meeting
name/date/time/timezone/offset rows, and independently verifies the resulting
text. Frozen `calendarOffers` bind each displayed choice to read evidence and a
tenant/conversation-scoped reference. Commit and dispatch revalidate the binding.
Context uses only those choices after actual provider acknowledgement. The
existing signature, lease, source, semantic action review, calendar freshness,
transactional overlap and delivery controls remain mandatory.

Eight direct adversarial unit cases passed. The complete affected PostgreSQL
suite passed 106 tests across three files, including original/multilingual
conversation replays. Five unsafe-offer cases assert zero meetings and OPEN
source obligations; invalid references are rejected before mutation. Three
frozen-metadata cases assert zero provider calls and recovery-visible failed
delivery. Valid confirmation, approval, contention, reschedule and cancellation
tests still pass. Full API units passed 993 before the final label/type cleanup;
final package checks are recorded in the progress report.

Intermediate failures are preserved: 95/99 in the first broad run (three exact
non-calendar shape mismatches plus an earlier-than-expected safe rejection),
then 102/103 with an incorrectly seeded uncertainty message status. Non-calendar
shape was preserved, the rejection test now checks actual early rejection and
durable obligation behavior, and uncertainty uses schema-defined QUEUED plus
UNCERTAIN. No assertion for booking safety or provider non-delivery was disabled.

## Unresolved / not certified

- The original live fallback's deployed SHA, tenant engine, provider outcome and
  exact cause remain unavailable; local fixes are not proof of its live cause.
- Provider-second timestamps do not establish total causal order; do not round
  production times up to authorize an offer. V1 time/UUID tie ordering remains.
- Older replies without exact offer metadata require a new availability offer
  before slot reuse. Drain/reconcile and rollback need explicit rollout evidence.
- Same-span multiple mutations, post-mutation reconstruction, full memory expiry
  and erasure, provider/budget recovery, 250 meaningful outcome scenarios and
  security/performance/live-pilot acceptance remain incomplete.
- Hosted jobs still fail with no recorded steps/logs; root cause unverified.
  Real-model tests are not authorized. These remain release blockers.
