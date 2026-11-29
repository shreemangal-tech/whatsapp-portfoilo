# Engineering bug report

29 November 2026. Audit remains incomplete; production **BLOCKED**. Findings
below distinguish product defects from incorrect test fixtures. All execution
used the isolated audit checkout and disposable PostgreSQL/Redis services.

R2-P02 reproduced deferral before composition whenever all proposed operations
were rejected. An unsupported condition field also bypassed the strict action
validator by throwing in the fused draft parser. Rejection now remains strict
while a rendering-only clarification can pass normal composition, independent
verification and frozen dispatch; it cannot execute a rejected operation or
resolve the open request. A follow-up-turn regression prevents re-questioning
older OPEN sources. Eight focused cases passed, including a negative reply
verdict and contradictory names; final cumulative evidence remains tracked in
the persistent report. Fixture-model success is not semantic acceptance.

R2-J06 actual RED: three provider requests instead of two after a booking
composition crash, because an earlier fallback notice outlived the recovered
natural reply. Exact committed action coverage and current delivery state now
coordinate the existing notice and reply paths. Nine focused cases passed,
including signed failure restoration, known rejection without a prior notice,
uncertain acknowledgement, queued utility, utility-first and two-booking cases.
Altered evidence/results, tenant scope, memory epoch and meeting status cannot
suppress a notice. ACK transitions now use DISPATCHED; three stale test
expectations were updated. A loaded broad run exposed timeout/P2028 failures;
the corrected quiet five-file run passed 190/190, without relaxed guards or
timeouts. Final cumulative evidence and unresolved recovery risks are tracked
in the persistent progress report.

R2-J05 reproduces the pending memory-to-booking crash gap: zero appointments
after reclaim despite the actual memory commit. Typed durable booking arguments,
fresh independent authorization and current source/dependency checks now permit
only the uncommitted phase. A separate missing-result fault reproduced two fresh
analysis calls despite an intact committed cursor; the guard now requires strict
recovery for that state. Twenty-one actual PostgreSQL cases cover the capability
and adverse-state matrix; full verification and remaining risks are recorded in
the persistent progress report, including fallback-notice lifecycle review.

R2-M01: booking's private name resolver bypassed model-context expiry/conflict
checks by falling back to the raw contact label. Actual red identity tests created
one appointment each for expired and conflicted names (expected zero). Sharing
the effective identity helper fixed both; focused five-case green preserves live
facts and independent labels. Full affected verification and remaining risks are
recorded in the persistent progress report. Retained identity was not erased.

R2-F01: verified booking questions were incorrectly treated as fulfilled requests
because clarification classification ignored actual incomplete executor statuses.
Three real PostgreSQL cases reproduced PLANNED instead of OPEN. Result-derived
classification now keeps incomplete shared intents open through signed DELIVERED
receipts, while completed booking controls resolve. Nine focused integration
cases and 25 policy units passed, including compound partial success, recovery
after a composition fault and rejected wording. Broader verification is tracked
in the persistent report; independent verification remains mandatory.

R2-M02: signed first-receipt time was absent from privacy watermark decisions;
a queued old source with a future provider timestamp recreated an erased fact
and leaked through model/history inputs. Actual normal/future-source red tests
failed while a fresh control passed. Tenant-scoped first receipts now constrain
memory/objective writes and model/history visibility alongside the original
provider-time boundary. Five focused PostgreSQL cases and eight units pass,
including missing/foreign receipts. A reproduced post-limit filtering regression
was also fixed so hidden retained rows do not displace real fresh context.
Raw storage and retention policy remain unchanged; wider acceptance is open.

R2-G01 adds precise bounded diagnostics for the unchanged grouping rejection
guard and actual signed future-arrival rollback/concurrent retry evidence.
Repeated tenant/worker ingress stress passes after correcting the test harness's
zero-wait drain assumption. These checks do not establish the root cause of the
historical M08 clock rejection or V1 20-second timeouts; both remain release risks.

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

## AUD-010 / AUD-011 — expired memory renewal and identity resurrection

PostgreSQL regressions first failed twice because expired `customerName`
facts were excluded from memory, while their denormalized `patient.name`
remained available as CONTACT_RECORD recall evidence. After closing that path,
the same tests exposed two independent storage failures: a fresh same-value
statement threw MEMORY_SOURCE_REPLAY_STALE; a fresh different-value statement
became CONFLICT against an expired singleton.

`memory-store.ts` now distinguishes live from expired facts using database
time. A verified post-expiry source can atomically supersede expired singleton
rows before promotion under the existing unique index. Live contradictory
values still require explicit correction; additive requirements retain their
separate lineage. Old exact-source replay and a previously unprocessed source
dated at expiry are rejected without advancing memory revision.
`context-builder.ts` suppresses a contact label matching only expired name
memory and hashes the effective identity for dispatch freshness. Independent
contact labels remain available; expired facts do not enter model memory.

Evidence: `audit-m05-expiry-red.log` (two expired identity failures),
`audit-m05-replacement-red.log` (stale rejection / false conflict), then
`audit-m05-integration.log` (37/37 across complete turn-store and memory-erasure
files). API units 993/993; API strict typecheck and build passed. These are
offline providers with real disposable PostgreSQL, not paid model results.

Full storage erasure remains acceptance-incomplete: normal contact memory
erasure retracts structured values and clears specified projections but retains
raw messages, webhook payloads, inquiry subject/details, audit history and
ordinary turn journals. The legacy full-retraction option additionally clears
journals but is not the normal contact erasure path. Source watermark comparisons
still use provider message time. A trusted ingress chronology and explicit
retention policy require further work before a full privacy claim. No booking,
audit or raw message records were silently deleted to improve acceptance.

## Remaining release limitations

R2-P01 replaces the blanket shared-span mixed-read/write and multi-write refusal
with typed dependency/resource planning. Independent fields and nonoverlapping
acknowledged owner choices can execute; competing facts, overlapping allocations
and contradictory meeting operations cannot. Availability reads run after
mutations to avoid reporting a newly booked slot as still free. All mutations
still require independent authorization; complete result coverage and exact
envelope verification remain mandatory. Final affected PostgreSQL suites passed
142/142, API units 1022/1022. Inquiry source assignment remains one objective per
span, and pending mutation resumption/unsupported conditional clarification are
still incomplete. This is a scoped implementation checkpoint, not complete
dynamic workflow or release acceptance.

R2-J04: real public availability reads returned successfully but left no durable
turn snapshot (7/7 new persistence assertions failed). Actual reads now persist
under the scoped lease transaction; authorized journals retain public read
arguments for recovery. Recovery fetches current slots from those digest-bound
arguments instead of trusting old JSON or extending its expiry. Seven existing
validation scenarios and six new independent-span recovery scenarios passed,
including intervening booking, expired/forged snapshots and altered arguments.
The period-only compound message still triggers the separate single-span rule;
that production limitation was reproduced and not bypassed in this checkpoint.

Round 2 R2-J01/R2-J02 addresses the unconditional committed-action refusal in
the V2 model service. Journaled booking outcomes can now be recomposed and
independently verified from current context and actual committed results,
without invoking analyzers/authorization/executors again. The read-only loader
checks scoped source bindings, epochs and live result validity; legacy or invalid
journals remain safe deferrals. Eleven PostgreSQL crash/fault variants passed,
including configuration changes and a second claim after lease loss following
composition. Full memory/partial-stage and Round 2 completion remain unproven;
see the persistent report. These tests are deterministic-provider engineering
evidence, not real-model intelligence or live WhatsApp acceptance.

Final M08 broad-run stability finding: API 412/415 passed, with two unchanged
20-second V1 original/Hindi replay timeouts and one TURN_GROUP_INPUT_INVALID in
the complete same-span FAQ/read case (`grouping-policy.ts:48`, via
`durable-turn-store.ts` and signed ingress). The full affected booking file
subsequently passed 31/31 without edits. Heavy concurrent verification is a
possible contributor, not an established root cause. Keep the failed log
audit-m08-integration.log and isolated audit-m08-booking-isolation.log; do not
silently raise timeouts, relax timestamp validation or call intermittent behavior
fixed. The full sequential rerun passed API 415/415 and DB 16/16 without changes;
both runs remain recorded in the persistent progress report.

AUD-012: an admitted turn reclaimed after a real booking commit was safely
deferred with one notification fallback and one OPEN obligation, but recorded
MODEL_UNAVAILABLE. The processor and obligation store now persist the precise
ACTION_RECOVERY_REQUIRED reason. The red admitted crash regression and final
65/65 affected integration tests are recorded in the persistent progress report.
Full recovery remains unresolved because executor commits precede persistence
of validated analysis/source mappings. No automatic fresh action plan is allowed
to replay that committed stage. The change improves diagnosis, not completion.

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
