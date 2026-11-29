# Final engineering audit — persistent progress

29 November 2026. Overall status: **INCOMPLETE; production BLOCKED**.
Work one subsystem per milestone. No merge, deployment or paid model evaluation
is authorized by this report.

## Post-closure focused maintenance — deterministic source evidence

29 November 2026, starting b1e3a84 on codex/reliability-groq-final. Round 2 stays
closed. New narrowly authorized work resolves unique exact memory quotes inside
original authorized current spans before independent action review; model offsets
are hints. No source substitution, ambiguous-match acceptance, weaker validator,
prompt/model change, migration or added AI stage. Shared-source and transactional
security remain. Raw model analysis is unchanged; normalized source offsets are
part of the exact reviewed/journaled plan.

Verified offline: 71 focused resolver/contract/authorization/planner units;
28 memory/owner-control/erasure/crash integration tests; changed-file lint and
formatting, API strict typecheck. Captured failing analysis replay is a sanitized
committed synthetic fixture. Earlier 68/70 failures were the obsolete incorrect-
offset expectation and inconsistent fixture source length; both are documented
in GROQ_PROVIDER_IMPLEMENTATION_REPORT.md with unchanged security assertions.

One live synthetic message used 3/5 allowed Groq calls. Both memory proposals had
wrong model offsets; backend resolved Rahul 11:16 and ABC Fashion 40:51, 20B
independently approved both, and database verified both ACTIVE facts plus atomic
memory journal. Composition then hit HTTP 429: limit 8000 TPM, used 4676,
requested 3348. Stopped immediately; no retry. No customer reply/final response
verification, so end-to-end acceptance remains incomplete. Reported successful
usage 5764 prompt + 1108 completion; rejected composition usage unknown; total
scenario 4289ms. Production remains BLOCKED. See the Groq implementation report
for exact evidence, tests, raw-vs-normalized proposals and remaining blockers.
No completed audit was repeated; no merge, deployment or broader test suite.

## Round 2 — stabilization closed with documented limitations

Instructions read from attachment 7fb66905-526b-40ac-8911-686e4d4cc85b,
pasted-text-1.txt. Verified starting HEAD 0d3519496f66dc5989fe3bb287259680f9e987d7,
clean worktree; previous source checkpoint a06c489 is preserved. The previous
goal work made implementation and verification progress; no task is marked
complete merely because earlier local checks passed. Paid calls, production
access, live messaging, destructive retention changes, merge and deployment
remain prohibited.

Latest closing instruction: finish the current clarification and pending-booking
recovery fixes, preserve the four metering safety assertions, complete remaining
memory crash cases, run cumulative regressions and close Round 2 with accurate
remaining limitations and acceptance blockers. Additional architecture/features
and repository cleanup are out of scope. Groq work belongs to the separate
codex/groq-provider-integration branch / PR #16 and is not duplicated here.
Earlier broader audit deliverables remain visible below; unfinished work will
be disclosed rather than labelled complete at closure.

### Authoritative closing status — 29 November 2026

Requested clarification and pending-booking recovery fixes are committed at
99cd573 / dcbdc18 / b07835f / befa118; remaining memory crash cases at 400ce15.
All four metering failures pass without weaker assertions; owner-task absence is
also asserted. Final cumulative API integration is 511/511; DB 16/16; API E2E 6/6;
uncached workspace lint/typecheck/unit/build 34/34 tasks with 1518 units.
No Groq PR #16 work was duplicated or included. No new feature/architecture,
repository cleanup or V1 retirement was started. No paid call, production access,
live messaging, destructive operation, merge or deployment occurred.

Remaining engineering inventory: two observed intermittent browser failures
with unchanged isolated passes; historical loaded integration failure roots;
unfinished reusable 266-case driver; legacy journal/offer drain/rollback;
unsupported conditional workflow/utility-already-sending compound recomposition;
provider-second and legacy chronology limits; retention/historical visibility;
five lower-severity dependency findings; full worker chaos and exhaustive sink/
fallback acceptance. These are not all externally blocked or noncritical.

External mandatory acceptance: paid real-model/paired human review (0/266), live
Meta/pilot, successful hosted CI for current source, and original deployed engine/
incident trace. No semantic accuracy, fallback-rate or live-cause claim is made.
The complete engineering-versus-external inventory, browser failures, exact image
IDs and cumulative evidence are in
[FINAL_PRODUCTION_READINESS_REPORT.md](../../FINAL_PRODUCTION_READINESS_REPORT.md).
Production remains BLOCKED. This closes the latest requested stabilization scope,
not the broader M01–M08/P-001–P-008 product acceptance or every earlier proposal.

### R2-J01 — atomic authorized source ledger (implementation checkpoint)

Reproduced the first Priority 1 crash gap in the existing signed-admission,
real-booking crash regression: booking actionResults exist but no authorized
source-to-intent mapping survives before evaluate returns. New assertion failed
in audit-r2-journal-red.log (1 failed, 30 filtered out).

Added turns/turn-action-journal.ts, written in the same transactions as booking
and memory/objective result arrays. It stores versioned tenant/contact/turn
bindings, source span IDs/ranges, plan/source/proposal digests, accepted segment
IDs/kinds/capabilities/evidence refs, unresolved spans and per-stage committed
result IDs, post-memory epoch, revision digest and fence. It does not copy raw
source, quote, subject or customer-value fields. Model-chosen identifiers remain
subject to existing bounded contracts; full identifier/journal privacy remains
part of Priority 4.
The existing process-local action authorization receipt is still mandatory.
Changed scope/source/plan, duplicate stage or mismatched result bindings fail
closed; journal failure rolls back the actual booking mutation. Processor
staging preserves the ledger, querying it only for committed-action turns.
No migration, new webhook, provider call, hardcoded response or replay authority.

Executed so far: affected complete booking + memory-erasure files 34/34;
explicit malformed-journal transaction rollback + crash recovery 1/1;
12 adversarial journal units (including missing results/wrong stage); API strict
typecheck and build passed. Complete API units passed 1004 before the final
missing-result guard/test addition; the final focused suite passed 12/12.
Initial unit fixture used inquiryId instead of contract inquiryRef and forbidden
non-null assertions; compiler/lint caught these and the fixture was corrected,
without disabling checks. Full API lint and changed fixture lint/formatting
passed. Final affected integration after the missing-result guard and normal
staging assertions passed 34/34 (audit-r2-journal-stage-completeness.log,
52.44 s); final focused units passed 12/12 in audit-r2-journal-unit-current.log.
Latest build and changed journal/fixture lint/formatting passed. The malformed
journal regression proves transaction rollback, not response reconstruction.

This is a necessary persistence checkpoint, NOT complete response recovery.
The model still safely refuses committed-action replay. Next: a read-only
recovery loader that validates ledger/source/result/current-epoch bindings,
then metered composition and independent verification from actual current
context/results without mutation reexecution. Legacy journals without mappings
must remain safe deferrals. Test crashes at each boundary, partial stages,
config changes, owner takeover, erasure, stale results and duplicate sends.
Then complete dynamic dependencies, processing stress roots, privacy chronology
and retention distinctions, fallback coverage and the isolated corpus driver.
Run the complete cumulative suite and reconcile all eight reports at the end.

### R2-J02 — result-only response reconstruction (in progress)

Root cause: model evaluation unconditionally returned null for any committed
stage, even after R2-J01 made its authorized source ledger durable. Recovery
therefore retained safe obligations/notices but could never compose the actual
action outcome. The existing admitted crash test proves that baseline deferral.

Added turn-action-recovery.ts: under the existing scoped lane/lease transaction,
reload current context, require active V2 and exact observed revisions, validate
journal scope/source span bindings, known capabilities/kinds, result membership,
post-stage memory epochs, actual booking state and live memory evidence. Legacy,
erased, mismatched and stale records fail closed before provider input. It
returns a rendering-only ResponseAnalysis without executable typed inputs or
restoring the process-local mutation receipt.

The model path separates preparation from its existing shared composition and
verification pipeline. Recovery skips analysis, action authorization and all
executors; only a fresh metered composer and independent exact-envelope verifier
run. Existing structural/literal checks, shared-intent coverage, revision checks,
frozen provenance and outbound policy are reused. No hardcoded recovery reply.
Changed configuration is supplied as current context; changes during composition
still invalidate commit. No provider calls occur while database locks are held.

Executed adversarial crash matrix: 11/11 passed. Journaled booking recomposes,
verifies and sends exactly once; duplicate processor/send calls do not duplicate
the appointment or envelope. Legacy, source change, erasure, stale meeting,
foreign binding, takeover and verifier rejection do not produce a false reply.
Lease loss after composition rejects the old commit; a new fenced claim
recomposes/verifies without rerunning the booking. Current config before recovery
is accepted; a mid-composition config change blocks staging. First matrix was
8/9 because the takeover fixture expected a deferred turn instead of the actual
authoritative lane rejection; fixture now explicitly asserts that rejection and
zero new provider/model calls, preserving takeover enforcement.

Evidence: audit-r2-recovery-{crash,adversarial,adversarial-current}.log;
the final matrix is 11 passed, 30 filtered out, not 41 executed cases. API units
1005/1005 passed; strict typecheck, build and changed-source/fixture lint passed.
Initial preparation union typing and redundant-condition lint failures were
corrected with an explicit internal prepared-result type, not casts or disabled
checks. Final affected integration passed 78/78 across the complete turn-store,
booking and memory-erasure files (71.43 s). A requested webhook filename filter
was unmatched; its actual webhook.integration-spec.ts was then executed
separately and passed 43/43 (30.49 s). These are 121 distinct executed integration
tests across four files, not a single 121-test invocation. Logs:
audit-r2-recovery-integration.log and audit-r2-recovery-webhook.log. Formatting
and git diff whitespace checks passed before this checkpoint commit.

Priority 1 remains active: memory-specific crash reconstruction, partially
completed stages and the complete boundary/fault matrix still require evidence.
Persisted reads and pending operation dependency resumption are not claimed
complete. Prior legacy journals still safely defer. Priority 2–6 implementation,
stress roots, privacy retention/chronology, fallback audit, isolated corpus
driver and final cumulative/report reconciliation remain part of the full goal.
The crash matrix verifies frozen text dispatch; lifecycle of fallback utility
notices, including stale meeting state, still needs direct worker evidence.

### R2-J03 — memory/objective restart and stale notice worker evidence

Starting HEAD 491dbe6 was verified clean. Previous goal turn made implementation
and verification progress; full Round 2 scope remains active. This checkpoint
closes additional verification gaps in the existing recovery implementation;
it does not claim a new production defect or full Priority 1 acceptance.

Added actual signed-admission/direct transactional executor/expired-lease/
reclaimed-worker cases for RECORD_MEMORY, ERASE_CONTACT_MEMORY, CREATE_INQUIRY
and REQUEST_OWNER. Composer receives the actual result evidence; no analysis or
authorization is rerun. The fixture asserts actual inquiry/task creation and
erasure tombstone/epoch, then compares facts, counters, tombstones, inquiry/task
counts before/after recovery. Duplicate processor/outbound work creates no extra
fact, inquiry, task, erasure, meeting or customer send. Owner-request pending
handoff and an actual owner takeover preserve the existing HUMAN lane guard.

Negative cases expire/supersede the committed fact, erase memory after commit,
reject the reply with the verifier, or take over the conversation. Invalid or
erased evidence makes zero AI calls; rejected exact wording never stages a
customer reply. This is deterministic-provider architecture evidence, not
real-model semantic evaluation. Raw messages/provider payloads and wider
retention policies were not purged or changed.

Also executed the real PortfolioMeetingNotificationService reconciliation on a
CONFIRMED fallback notice whose meeting is now CANCELLED. Existing worker
freshness checks cancel that notice before staging, with no message ID and zero
new provider calls. No production worker change was needed.

Initial seven-case memory run: 5 passed, 2 failed on the fixture's unnecessary
owner HTTP login hitting the real five-per-minute guard. Customer-only fixtures
now skip that unused session; authenticated owner fixtures still log in normally
with the original throttle. No limit, authentication check or test was disabled.
The corrected nine-case matrix passed. A combined name filter did not match the
stale-notice booking case; it was then explicitly run and passed 1/1, not counted
as executed by the earlier seven-case run.

Whole affected booking + memory-erasure files passed 53/53, including the
unchanged authenticated owner-control/erasure tests (74.35 s,
audit-r2-memory-notice-integration.log). Strict API typecheck and changed fixture
lint passed. Final nine-case run after stronger provider-call/row-integrity
assertions passed 9/9 (18.40 s); logs use audit-r2-memory-recovery-final.log and
audit-r2-stale-notice-worker.log. No production source changed from 491dbe6, so
its 1005-unit/build evidence is retained as earlier evidence, not a new run.

Remaining: correction/update/conflict-specific crash cases, persisted reads,
partial stages and safe pending operation resumption/dependencies; then remaining
Round 2 priorities and cumulative acceptance/report reconciliation. Do not mark
the goal or production accepted on this checkpoint alone.

### R2-J04 — durable reads and fresh read recovery (in progress)

Verified starting HEAD 705b98b and clean worktree. Previous goal turn made
verification progress; the complete Round 2 objective remains active.

Actual RED: all seven PostgreSQL availability cases returned real slots but
stored turn.segments remained null (audit-r2-read-durability-red.log). Before
this change, a crash after a memory commit could lose both the executed read
snapshot and the arguments needed to perform a pending public read. Recovery
had no authoritative read result and could only leave that intent open.

The authorized source journal now includes optional typed public read arguments
(segment/type/date), bound to each existing proposal digest. No raw customer
quotes/subjects are added. Public reads persist their actual result snapshot in
the same leased transaction. Mutation and read result persistence preserve the
existing journal and each other. Recovery validates descriptor source/segment/
capability/digest bindings and uses the normal calendar service to fetch current
availability, even if the earlier read never ran. It never promotes stored slot
arrays or restores a mutation receipt. Thirty-second expiry and exact live slot
revalidation remain unchanged at commit and dispatch; refreshed reads are newly
observed evidence, not renewal of an old snapshot's authority. No LLM/provider
call occurs under the transaction locks.

Six recovery cases passed: crash before/after the read, intervening booked slot,
forged stored read, recomputed-but-expired stored evidence and tampered request
arguments. The expired evidence first fails the original validator; the fresh
recovery then succeeds. The forged slot list never reaches composition. Altered
arguments fail before AI calls. Successful cases compose/independently verify
both memory and read results and send exactly once; memory stays at one fact/
revision and recovery creates no appointment. Tests are fixture-provider
engineering evidence, not semantic intelligence measurements.

Initial combined period-separated message failed all five early cases at the
existing single-span mixed-read/mutation guard. That is the still-open Priority 2
root, not a read recovery fix. The Priority 1 matrix explicitly uses independent
source spans and asserts their distinction; no production parser or guard was
changed to force the fixture through. Shared-span orchestration still must be
implemented before full acceptance. Those failed runs remain in
audit-r2-read-recovery.log; independent-span results are recorded separately.

Focused final read/availability checks: 13/13 (7 existing validation cases + 6
recovery cases), audit-r2-read-checkpoint.log. API units 1005/1005, strict
typecheck, full API lint and build passed. Full affected integration passed
136/136 across turn-store, booking, memory-erasure and webhook files (93.39 s,
audit-r2-read-integration.log). The 13 focused checks are included in that scope,
not additional unique scenarios. Changed-file formatting and whitespace checks
passed before commit.
The initial Python edit failed in the sandbox before touching files; authorized
execution completed the edit. No verification or permission boundary was bypassed.

Compatibility/risk: legacy journals missing typed read arguments cannot recover
the missing request from a digest alone; they remain safely partial/deferred.
Older strict readers reject the new metadata, requiring drain/rollback evidence
before any rollout. Disabled/request-only calendars currently leave the read
intent open; supported independent action receipts can still be composed.
Pending mutation stages, dynamic dependencies and remaining Priority 1–6 work
remain active. No production access, paid call, live send, merge or deployment.

### R2-P01 — typed dependency/resource planning and shared-span execution

Starting HEAD e8f3567 was clean. Previous goal turn made source and verification
progress; the full Round 2 goal remains active. The R2-J04 five-case failure with
the period-separated company/availability request reproduced this root:
analysis-contract.ts rejected every mixed read/write group and all groups with
more than one mutation, even when all typed targets were independent and current.

Added turn-action-plan.ts with stable dependency graph traversal, invalid/cyclic
dependency rejection, typed inquiry-parent ordering, memory-before-booking,
cancellation-before-independent-allocation and public reads after mutations.
Resource checks reject competing singleton writes, unknown/overlapping owner
allocation intervals, contradictory operations on the same meeting/fact,
duplicate targets and erase-all combined with new memory/objective writes.
Additive requirements and independently scoped objective values remain distinct.
The model passes scoped live memory metadata and buffered UTC slot intervals;
these are server references, not provider authority or business-specific intents.

Shared groups still must cover the exact same full source set, invalid members
invalidate their group, and independent action verification must approve every
mutation. Controllers/permissions, exact quote checks, transactional overlap
enforcement, journals, lease fences and final verification were not bypassed.
The one-mutation gate is replaced by typed conflict/dependency checks. Current
typed dependencies are inferred from supported operation references; arbitrary
unexpressible conditional operations must clarify, not guess execution order.

Also moved normal calendar reads after booking mutation execution. A compound
confirmation plus remaining-availability reply must use post-mutation slots;
otherwise the newly confirmed slot makes the earlier read stale at commit.
Generation instructions now describe the actual supported operation ordering,
atomic reschedule capability and conflict/conditional limits. No business reply
strings or industry intents were added.

Executed so far: 28 focused planner/contract units passed (including DAG diamond,
cycle/missing/duplicate dependency, resource conflicts, objective isolation and
complete result coverage). Full API units passed 1022/1022; strict typecheck,
full API lint and build passed. Initial fixture exact-optional typing and one
redundant optional chain were corrected without disabling checks.

PostgreSQL checks passed: original period-separated company/read request now
stages, verifies, sends and recovers as one fully covered span; independent name
and company writes on one span create exactly two sourced facts and survive
worker restart without duplication; contradictory company writes create zero
facts. One/two acknowledged booking choices plus a remaining-time read create
the requested one/two appointments and send once. Overlapping choices create
zero appointments or false confirmation. Initial full affected integration
passed 142/142 across four files (112.29 s). Resource-key review then aligned
inquiry assignments with the actual backend source key; final revalidation also
passed 142/142 (99.14 s) in audit-r2-plan-integration-resource.log. These repeated
runs are not additional distinct scenarios.
Logs: audit-r2-{shared-read,multiple-memory,multiple-book-and-read,plan-*}.log.

Scope remains incomplete: pending mutation execution after a crash between
phases needs durable executable arguments plus fresh independent authorization;
the current recovery never blindly reexecutes an already committed stage.
Unsupported conditional dependencies and turning rejected plans into verified
focused clarifications remain work. Corrections/update/conflict crash coverage,
processing stress roots, privacy/retention/ingress chronology, fallback coverage,
the replay driver and final cumulative/eight-report reconciliation remain active.
Source review also flags booking's fallback to raw patient.name as a possible
expired-memory bypass; reproduce it before claiming a defect or changing it.
Likewise, inspect action-result clarifications against non-resolving obligation
classification before claiming that a missing booking parameter is fulfilled.

Resource review: ObjectiveStore assigns one inquiry per source span, irrespective
of title. Planner resource keys now match that actual idempotency scope; separate
source appends to the same inquiry remain valid, while multiple assignments of
one source cannot silently replay the first inquiry as a second creation.
Independent assignments of one indivisible span to multiple objectives still
need operation-level evidence support and must not be claimed complete.
Production remains BLOCKED; no paid calls, live messaging, merge or deployment.

### R2-M01 — expired/conflicting identity cannot authorize a booking

Starting HEAD 6d757ff was clean and pushed. The previous checkpoint remains
preserved. Actual RED: the five-case identity matrix passed three controls but
created one appointment each for an expired customerName and an unresolved name
conflict (expected zero); audit-r2-booking-identity-red-current.log. The initial
red run exposed the missing reply first; stronger direct meeting-count assertions
then established that a mutation had actually occurred before composition failed.

Root: turn-booking-actions.ts independently selected an active name or fell back
to raw lane.patient.name. That bypassed ContextBuilder's expiry suppression and
turn-model-context.ts's conflict/identity checks. Booking now calls the same
safeCustomerName helper as the model projection, using its freshly locked current
context. No raw-label retry, new lookup, name inference or security relaxation.
The contact label and retained fact rows are unchanged; this is authority over
future scheduling, not destructive memory erasure or a retention-policy change.

Adversarial PostgreSQL cases cover missing, expired, conflicted, live and
independently maintained contact labels. Missing/expired/conflicted names produce
NEEDS_CUSTOMER_NAME and no appointment; the composed clarification is separately
verified. Live facts and independent labels still permit exactly one booking.
Fixtures explicitly seed provenance states for consumption testing, not a claim
that a model has verified a memory write. Full memory-write authority tests remain
in the existing memory suites. Focused initial green: 5/5; full API units:
1022/1022 in 90 files. Strict API typecheck, full lint and build passed.
Final complete affected integration passed 146/146 across turn-store, booking,
memory-erasure and webhook suites (102.25 s,
audit-r2-booking-identity-integration.log). The focused five cases are included
in that scope, not additional distinct tests. Changed-file formatting and git
diff whitespace checks passed. No timeout, assertion or safety check was relaxed.
Logs: audit-r2-booking-identity-{red-current,green,typecheck,lint,units,build}.log.

Security/performance review: reuse existing scoped context under the same lease,
with no added database/provider calls. Actual booking policy, acknowledged offer,
per-action independent authorization, transactional overlap and final independent
verification remain required. Cancellation does not require a customer name.
Remaining: clarify-versus-fulfilment obligation classification, partial-stage
recovery, full correction/privacy/chronology/stress/replay acceptance and final
cumulative reports remain active. Production remains BLOCKED.

### R2-F01 — partial action replies do not fulfil the remaining request

Starting HEAD 4195bd3 was clean and pushed. Actual RED: all three missing,
expired and conflicted-name cases staged their verified question with the source
obligation PLANNED rather than OPEN; two completed-booking controls passed
(audit-r2-partial-obligation-red.log). This would link the question as a completed
answer, letting normal delivery reconciliation resolve the booking request.

Root: clarificationSpans recognised only groups consisting entirely of
NO_ACTION/CLARIFICATION. Actual executor statuses such as NEEDS_CUSTOMER_NAME,
START_BOOKING/READY and MEMORY_CONFLICT were classified as completed answers;
one completed intent also masked another clarification on a shared span.

Renamed the focused helper to nonResolvingSpans. It now derives incomplete
intent spans from actual segment/capability-bound booking/memory outcomes or
explicit clarification segments. A compound span stays open when any intent is
incomplete. The composer and exact-envelope verifier receive these server-derived
markers; the processor independently recomputes them from the actual results.
Incomplete requests have no obligation-envelope resolution link. Actual successful
results on that span must still be cited, covered and independently verified.
No mutation authorization, result freshness, exact wording verification, dispatch
provenance or receipt reconciliation guard was removed. No response strings or
business-specific intent routes were added to production code.

Executed focused evidence: 25/25 recovery-policy units, including actual outcome
statuses, mixed/independent sources and foreign result IDs/capabilities. Nine
PostgreSQL cases passed through actual signed webhook/delivery receipt handling:
name/date clarification remains OPEN after DELIVERED, completed booking reaches
RESOLVED, and company-memory success plus missing-name booking remains OPEN.
The compound matrix includes a composition transport failure after actual
mutations with explicit harness reclaim and result-only recovery, and a verifier
rejection that sends no customer reply. Recovery performs no second analysis,
memory write or booking. It is not evidence of automatic deferred-turn retry.
Original incident receipt deduplication is reused without changing assertions.

Initial compound fixtures were rejected by the existing strict contract for an
unsupported STATEMENT kind and company field. Corrected the fixtures to existing
ACTION/businessName values; no schema was widened. Initial failed runs remain in
audit-r2-partial-obligation-focused{,-current}.log; final nine-case green is
audit-r2-partial-obligation-focused-final.log. These are fixture-model engineering
tests, not real semantic evaluation. Complete API units passed 1044/1044 across
90 files; strict typecheck, full lint and build passed. Complete affected
integration passed 149/149 across four files (112.82 s,
audit-r2-partial-obligation-integration.log). Focused cases are included in those
scopes, not extra unique scenarios. Changed-file formatting and whitespace checks
passed; no timeout or verification assertion was relaxed. Full check logs use
audit-r2-partial-obligation-{typecheck,lint,all-units,build}.log.

Security/performance: the classifier is pure and adds no DB/provider calls.
Independent source groups and successful owner-approval submissions retain their
existing resolution behavior. This does not physically erase memory, resume a
pending mutation, complete unknown conditional requests or satisfy remaining
Round 2 recovery, privacy, stress, fallback, replay and final acceptance work.
Production remains BLOCKED; no paid/live call, merge or deployment.

### R2-M02 — trusted ingress chronology at the erasure boundary

Starting HEAD 15023dc was clean and pushed. Actual RED: a signed, queued input
whose first receipt preceded scoped businessName erasure but whose provider
timestamp was in the future successfully recreated the erased fact. Its raw text
also reached current model input, recent dialogue, an open obligation excerpt
and historical retrieval. A normal pre-erasure timestamp correctly prevented the
write, but still exposed current input text; a fresh-source control passed.
Evidence: audit-r2-privacy-chronology-red-current.log (2 failed, 1 passed).

Root: privacy readers/writers used message.createdAt, which Meta ingress sets
from the provider timestamp. They did not require the original signed webhook
receipt to be after the erasure watermark. Current model-input projection also
applied only contact-identifier redaction, without the existing memory watermark.

Added source-chronology.ts: load original tenant-scoped META receipt times in one
batch; require both provider time and first receipt after the existing boundary
for external inbound sources. Missing/foreign external receipts fail closed.
Server-created outbound/internal rows retain their existing timestamp behavior.
Memory and objective writes now use this guard; current inputs/spans, obligation
excerpts, recent history and SQL history retrieval exclude pre-boundary sources.
Raw server spans remain for integrity checks, while model input receives a
placeholder and null source text. No raw record, webhook payload, ordinary
journal, audit history or retention policy was purged or changed.

An additional adversarial test reproduced a regression in the first local fix:
16 hidden legacy external rows crowded a real fresh source out of recent context
when privacy was filtered after LIMIT. The scoped, parameterized recent query now
applies privacy before its unchanged 16-row limit, provider-time bounds and role/
delivery filters. The real fresh source remains visible. No enlarged context
limit, relaxed timestamp check or production grouping serialization.
Evidence: audit-r2-privacy-history-crowding-red.log, then final focused green.

Five signed-ingress PostgreSQL cases pass: old future/normal sources, legitimate
new disclosure, missing receipt and another tenant's real receipt. They test
actual fact/inquiry counts, masked model input, obligation/recent/history privacy
and retained raw source. Network spies assert zero external calls. Eight pure
chronology units pass, including exact boundaries and server timestamps. Logs:
audit-r2-privacy-chronology-{units,focused-final}.log. Complete initial memory,
objective/history and turn-store suites passed 57/57 before the added crowding
regression. Final full API units passed 1052/1052 in 91 files; strict typecheck,
full lint and build passed. Final complete affected integration passed 158/158
across turn-store, booking, memory-erasure, objective/history and webhook files
(113.15 s, audit-r2-privacy-chronology-integration-final.log). Focused cases are
included in those scopes, not extra unique scenarios. Changed-file formatting
and whitespace checks passed. All eight reports were reconciled as current
checkpoints; full Round 2 cumulative acceptance is still pending.

Fixture repair: the old helper backdated actual webhook receipts/admissions by
15 seconds to force grouping, invalidating post-erasure chronology. It now keeps
actual ingress times and explicitly closes eligible test turns with a zero-quiet
test policy. Production quiet/max-wait/max-size rules and their dedicated tests
are unchanged. Human-controlled and deliberately unassigned lead-analysis cases
remain outside that fixture boundary. An initial full run caught those two
fixture assumptions (55/57); both were corrected without weakening lane checks
or admission constraints. A required terminalReason and a wrong expected result
property were also corrected in new fixtures; failed logs remain available.

Security/performance: receipt lookup is tenant/provider scoped and batched only
when an erasure watermark exists. Existing provider-event indexes support the
history EXISTS predicates. History receipt loading is batched; each affected
mutation checks its selected source, with no added external calls.
Privacy visibility participates in current revision checks. Legacy external rows
without receipts are unavailable after erasure; internal/imported rows with no
provider identifier retain the inherited server-time assumption and need legacy
reconciliation evidence. Legal retention, provider/backup deletion, raw/journal
privacy policy, future/late chronology outside this boundary, processing stress,
pending mutation resumption, fallback/replay coverage and cumulative acceptance
remain incomplete. Production remains BLOCKED.

### R2-G01 — processing diagnostics and repeated concurrent signed admission

Starting HEAD 0786b5b was clean and pushed. The historical M08 failures remain
unresolved: two V1 four-message cases timed out at 20 seconds, and the complete
same-span FAQ/read case threw TURN_GROUP_INPUT_INVALID during signed ingress.
The old combined predicate and persisted WEBHOOK_PROCESSING_FAILED code did not
record which condition failed or the offending server/receipt clock difference.
The historical guard's receipt/DB-clock values and lock traces are unavailable;
source inspection and
a later passing run cannot prove clock drift, precision or resource contention.

Added TurnGroupInputError with the same public error message and strict input
checks, plus a reason and valid timestamp/delta diagnostics. Ingress and grouping
logs include that bounded diagnostic with their existing scope IDs; they contain
no source ID/text, provider payload or credential. No rounding tolerance, clock
clamping, policy/timeout increase, sleeps or new production serialization.

Real PostgreSQL fault injection moves a disposable signed event's trusted receipt
into the future. It reproduces RECEIVED_AFTER_CLOCK, rolls back message/admission
creation, marks the event failed, then restores its recorded first receipt and
executes two concurrent worker retries. Exactly one input/admission survives,
the event is PROCESSED with its retry count retained, and AI/Meta calls remain
zero. This proves that injected failure/retry path, not the historical cause.

Added test/helpers/signed-meta-replay.ts: signed HTTP admission, actual queue
binding, duplicate delivery/worker invocation, preserved receipt times and actual
ingress/worker timings. It requires a loopback _test database. Two repeated rounds
each use three isolated tenants and 18 same-provider-second inputs, with duplicate
HTTP delivery and concurrent workers. Competing group/turn workers retain exact
scoped membership, one fence/envelope per committed turn and OPEN clarification
obligations; fixture AI is called once per required analysis/verification stage.
No provider dispatch or real-model semantic claim is made by these stress cases.

Initial stress assertions failed because the harness drained only two zero-wait
groups and incorrectly expected all six inputs assigned. A zero max-wait closes
one source and retains the rest. The harness now drains both pending admissions
and assigned work; the production grouping policy is unchanged. Focused final
result: 3/3 integration cases passed (14.86 s overall, each unchanged 20-second
limit); grouping units passed 9/9. Strict lint caught an optional-chain style
issue and formatting caught the trace helper; both were repaired without rule
suppression. Synthetic trace output now uses direct stdout because successful
console output was absent from redirected logs; full trace capture is verified
in the pending final execution, not assumed from console statements.

Full API units passed 1056/1056 across 91 files; strict typecheck, full lint and
build passed. Original-conversation/same-span checks passed twice, 8/8 per run
(23.37 s and 18.51 s). Two independent database passes launched concurrently
passed 16/16 each (3.62 s and 2.75 s); their activity overlaps the first API run,
not the entirety of both repetitions. Both API logs now contain all six actual
M03 trace/stage pairs. Repetitions are not additional unique corpus scenarios.
The earlier intermittent failures were not reproduced under this workload;
their root causes remain unproven and must not be marked fixed. Logs use
audit-r2-grouping-{original-overlap-1,original-overlap-2,database-overlap-1,
database-overlap-2,diagnostics-*}.log. Final complete affected integration passed
161/161 across five files (118.69 s, audit-r2-grouping-integration-final.log).
Actual stress traces show 11 and 18 committed groups, respectively, each with
exactly one analysis and verification. Across the two rounds: 36 distinct fixture
inputs, 72 HTTP deliveries, 72 ingress-worker invocations, 29 committed groups
and 58 fixture AI calls. All sources remain scoped and accounted for; these
counts are included in the final suite and are not separate corpus outcomes.
Changed-file formatting and whitespace checks passed. The reusable ingress helper
is only one part of the requested corpus/fault driver; tenant provisioning,
scenario/fault mapping and complete corpus evidence are still incomplete.
Source review: successful grouping gains no DB/provider calls. Failure logging
adds only bounded reason/timestamp metadata; persisted webhook error codes,
rollback/retry behavior, tenant/lane locks and the original strict rejection are
unchanged. The direct original traces were inspected: all four steps delivered;
V1 ends DATE, while V2 ends SELECT_DATE with an OPEN missing-date obligation.
All three language forms preserve their intended fixture path. Production engine
and real semantic quality remain unknown; those are not inferred from fixtures.
Production remains BLOCKED; all earlier fixes and remaining Round 2 work persist.

### R2-J05 — fresh authorization for a durably pending booking phase

Starting HEAD f231930 was clean and pushed. The complete progress report was
read before changes; R2-J01/J02/J03/J04/P01/M01/F01/M02/G01 remain preserved.
The current user continuation retains all ten remaining priorities in order.
No cleanup, V1 retirement, paid call, production access or deployment is started.

Actual RED: a signed request records a customer name in a real transaction,
then loses its worker before booking runs. After reclaim, recovery composes only
the memory result and creates zero appointments instead of the requested one
(audit-r2-pending-booking-red.log). The journal had the booking intent hash but
no executable booking arguments, and response-only recovery cannot authorize a
pending mutation. Committed memory must not be run again to repair this gap.

The existing scoped journal now optionally stores typed booking arguments
(meeting type/meeting/visible-slot/source references), digest-bound to the exact
original intent. It does not duplicate customer quote/name/subject fields.
Recovery reuses the normal structural/resource/dependency references and obtains
a NEW independent action-verification receipt for the exact pending booking set.
No analysis is rerun and no old receipt is restored. The executor validates live
committed memory evidence again under the existing lane/lease transaction, and
the journal accepts the new stage only if every original booking operation and
argument still matches. Original source/plan mappings and the memory-stage
receipt remain intact; committed booking stages stay non-executable.

A scoped signed-receipt/admission proof rejects later customer input, including
queued-but-unprocessed messages and older provider timestamps. It is checked
before authorization and again under the mutation lane. Equal receipt instants
fail closed. Other contacts/tenants do not block this customer's recovery.
Current configuration, visible offer, policy, name, overlap, lease, epoch and
final exact-reply checks remain mandatory. Calendar reads refresh only AFTER
the resumed booking commit. No external/model call occurs under DB locks.

Additional actual RED: when a committed memory result array is empty but its
journal stage remains, the old hasStoredActionResults guard made two fresh
analysis calls (audit-r2-pending-booking-result-loss-red.log). A durable committed
stage marker now requires strict recovery even when its result payload is lost
or malformed. Stage-specific guards still allow a genuinely uncommitted booking
phase. Invalid/missing evidence cannot authorize another execution.

Executed focused evidence so far: 45/45 journal/authorization/analysis units;
21/21 PostgreSQL pending-stage cases. Coverage includes all four booking
capabilities, two nonoverlapping bookings, post-booking availability, missing
results, changed arguments, erasure/expiry, owner takeover, new queued/admitted
input, consent/config changes during authorization, fresh configuration before
recovery, other-contact/tenant isolation, slot contention and a second
composition failure AFTER the resumed booking commits. That second recovery
composes/verifies from actual results without another mutation or authorization.
Actual facts/counters, appointments, workflow and send deduplication are checked.
These are deterministic-provider engineering tests, not semantic model evidence.
An initial two-booking assertion incorrectly expected one verification proposal;
both actual bookings passed their count checks before that fixture expectation
was corrected. Earlier failed logs are retained, not counted as successes.

Final API units passed 1066/1066 across 91 files; strict typecheck, full lint,
formatting and build passed. Complete affected integration passed 182/182 across
turn-store, booking, memory-erasure, objective/history and webhook files (143.39 s,
audit-r2-pending-booking-integration.log). Focused units/cases are included in
those scopes, not added to their distinct totals. No timeout or safety assertion
was weakened. Logs use audit-r2-pending-booking-{capabilities,units,all-units,
typecheck,lint,build,integration}.log. Compatibility:
legacy journals without operation arguments remain non-executable; old strict
readers reject new metadata, so drain/rollback evidence is still release-required.
Rejected fresh authorization never executes a subset or silently fulfils the
request. Verified clarification for unsupported/rejected requests is Priority 2,
not yet claimed here. Source review also flags the lifecycle of an existing
fallback utility notice after a later natural reply: reproduce possible duplicate
delivery in the next recovery checkpoint before claiming complete response
recovery. Remaining memory-specific crash, fallback, chronology, driver/privacy,
cumulative matrix, eight-report and blocker-inventory priorities remain active.
Production remains BLOCKED.

### R2-J06 — action reply and utility fallback delivery handoff

Starting verified HEAD: 99cd573. Actual RED: recovery after a committed booking
and a composition crash produced three provider requests: prior availability,
the recovered natural reply, then a redundant confirmation utility. Expected
two (audit-r2-fallback-notice-duplicate-red.log). The processor stopped creating
new fallback notices for covered actions but did not retire the earlier notice.

The existing delivery reconciler now connects exact committed action evidence
to the existing meeting notice. It requires relational turn/message provenance,
matching frozen text/payload/evidence, the actual stored result, scoped current
meeting status/customer and the current contact memory epoch. No model label or
payload marker alone suppresses a utility. Pending/uncertain primary delivery
holds the notice; provider ACK retires only an unstarted notice. A signed genuine
failure restores that fallback, retaining its original message ID if a queued
utility was previously cancelled before provider dispatch. Normal confirmation
failure without a prior crash also creates the same idempotent utility notice.
Approved templates, messaging policy and current meeting checks still apply.
Reminder notices are not status-notice substitutes.

Both dispatchers use the existing notice advisory lock at the handoff. A utility
already SENDING/UNCERTAIN/acknowledged prevents another natural confirmation;
the natural reply fails with ACTION_NOTIFICATION_ALREADY_DISPATCHED and keeps
its obligations recoverable. It does not pretend the remaining compound request
was answered. Provider ACK now records DISPATCHED, never RESOLVED; delivery
receipts remain necessary for resolution. Known provider rejection is reconciled
in a transaction scoped to the exact still-unacknowledged outbound attempt; a
racing authenticated receipt retains precedence.

Executed: original duplicate case passed; the first six expanded delivery cases
passed; cumulative API units 1066/1066, typecheck and build passed. Initial unit
fixtures lacked the newly required relational read and were corrected without
weakening their template/policy checks. A broad three-file run failed 7/152:
three obsolete PLANNED-after-ACK assertions and four stress/legacy-run failures
(20 s timeout/Prisma P2028, then a missing legacy context observation). Two file
filters in that command used incorrect singular names and were not executed.
Corrected five-file rerun without competing builds passed 190/190 in 209.37 s
(audit-r2-notice-integration-serial.log), including both concurrent-ingress rounds
and all original conversation replays. Original failure cause under load is not
established; do not relabel that failed run as passing. No timeout, concurrency
check, timestamp or security guard was relaxed. Three style-only optional-chain
lint diagnostics were repaired. Final nine delivery/boundary cases passed
(audit-r2-notice-final-matrix.log). Final eight-file integration passed 274/274
in 287.52 s, including outbound-message, appointment-notification and reminder
safety (audit-r2-notice-final-integration.log). Final API typecheck, lint and
changed-file formatting passed. Final API units passed 1066/1066 across 91 files
(audit-r2-notice-final-units.log); final API build passed
(audit-r2-notice-final-build.log). Full final workspace acceptance is still pending.

Remaining: if a utility already crossed the send boundary, composing a fresh
natural reply that addresses only the other unresolved intents remains part of
the fallback audit. Unknown provider outcomes stay blocked from automatic
resend. Historical retention, unsupported-plan clarification, remaining memory
crash cases, the complete replay driver, cumulative release checks, all eight
reports and the explicit blocker inventory remain active. This checkpoint does
not establish live model/Meta acceptance or production readiness. No paid call,
production operation, cleanup, merge or deployment was performed.

### R2-P02 — verified clarification for unexecutable proposals (normal-turn checkpoint)

Starting verified HEAD: dcbdc18 (R2-J06). Actual RED: five signed-turn cases
retained OPEN obligations and made no mutation, but exited after analysis/action
rejection without composing or verifying a useful response
(audit-r2-clarification-source-red.log). Structural conflicts, unavailable
references, independently rejected authorization and an informational/action
compound all reproduced the early-return path. The negative reply-verdict case
also proved the verifier was never reached. One initial compound fixture had
two sentence spans instead of the intended shared span; its source was corrected
before that five-case root reproduction. No production span rule changed.

Another actual failure in the expanded matrix: an unsupported condition field
threw in the fused draft parser before the normal strict action validator could
reject it. The provider JSON schema remains strict. At the local boundary only,
raw analysis now reaches that same strict validator, which rejects unsupported
operations/fields and retains their sources; no unknown action becomes valid.

After all execution stages, a rendering-only ledger appends NO_ACTION /
CLARIFICATION for currently visible unresolved source spans. It neither alters
the exact authorized plan nor restores a receipt or action input. Rejected
initial success wording is discarded. The existing bounded composition,
literal/evidence checks, independent exact-envelope verifier, frozen dispatch
guard and non-resolving obligation classification remain mandatory. Supported
information may accompany a clarification, but that compound source stays OPEN.
The action verifier instruction explicitly rejects extraction that drops a
customer's condition or assumes another action succeeded. Conditions outside
the supported typed operations remain non-executable and require clarification;
the existing atomic reschedule/resource/dependency behavior is preserved.

An actual follow-up-turn RED exposed over-broad clarification of older OPEN
sources (audit-r2-clarification-history-source-red.log). The rendering scope now
contains only the current turn's privacy-visible inputs. Older obligations stay
intact without automatically being re-asked. The initial history fixture used an
incorrect Prisma model name; it was corrected before reproducing this root.

The first complete affected run failed 4/199 in the existing metering matrix:
clarification also attempted to cover an omitted current fragment and a foreign
proposal. Rendering eligibility now additionally requires an actual proposal
source hint intersected with the trusted current/visible span set. These hints
grant no action authority; the strict action validator is unchanged. Original
foreign-span and ordinary informational metering behavior is preserved. The
denied REQUEST_OWNER fixture now supplies the new composition and independent
verification stages, with the replacement question explicitly rejected; its
four calls are fully metered and it still neither notifies the owner nor emits
a candidate. All four focused metering cases passed
(audit-r2-clarification-metering-green.log). The final complete affected rerun
passed 199/199 across five files in 171.13 s
(audit-r2-clarification-final-integration.log). API units passed 1067/1067 across
91 files (audit-r2-clarification-final-units.log). Do not count the earlier failed
broad run as passing.

Current evidence: eight focused PostgreSQL cases passed, including conflicting
names, unsupported schema/reference, independent authorization rejection,
rejected final wording, supported information alongside a blocked operation,
and a later current turn with an older OPEN request. Actual appointments/facts
remain zero; approved replies pass the real outbound worker and signed delivery
without resolving the clarification request. Unit checks cover rendering-only
authority, source coverage and ID collisions. Actual request token limits sum
to at most the unchanged 6500-token reservation; reply verification retains its
1500-token limit. Without mutation proposals or tool results, the extra
composition is bounded to 1000 tokens so the existing optional partial
verification can still fit. The common 25-second
deadline, quota and action authorizer are unchanged. The first final lint found
that a null check on redacted input text was ineffective because that field is
a string. Eligibility now excludes the existing erasure placeholder, shared as
a constant with ContextBuilder; no text/chronology/security policy changes.
Final typecheck/lint/build passed. After that correction, all 17 focused
clarification/metering/erasure boundary cases passed across three files
(audit-r2-clarification-boundaries.log). Final changed-file formatting passed;
the API unit rerun again passed 1067/1067 in 26.65 s before commit.

The pending-stage recovery branch still returns no reply when fresh independent
authorization rejects its uncommitted booking set. A follow-up clarification
checkpoint must preserve the already committed memory result while keeping
every denied/pending operation non-executable; that behavior is not yet claimed.

These fixtures prove server control flow, not real-model semantic interpretation
or meaningfulness across the 266-case corpus. Real-model acceptance remains
unperformed and unauthorized. Remaining memory-specific crash cases, fallback
and chronology/concurrency roots, reusable corpus driver, privacy/retention,
final workspace checks, eight-report reconciliation and blocker inventory are
still active. Production remains BLOCKED; no paid/live/production operation,
cleanup, merge or deployment was performed.

### R2-P03 — clarification after pending-stage authorization denial

Starting verified HEAD b07835f. Actual RED: a recovered turn had one committed
name fact, zero bookings and a fresh denied authorization, but no reply existed
(audit-r2-denied-recovery-red.log). The pending-stage branch returned before
composition, even though its committed memory evidence remained valid.

That branch now returns only actual committed results for response preparation.
Every unperformed booking/read intent is removed from the rendering ledger and
retained as unresolved, with scoped clarification eligibility derived from the
validated durable ledger. The original action journal, operation arguments and
committed stage remain intact. No subset of the pending stage executes when
authorization is partly denied. Existing composition, independent verification,
freshness, frozen dispatch and delivery/obligation checks still apply.

The complete pending-stage matrix passed 33/33 in 54.17 s
(audit-r2-denied-recovery-matrix.log). It includes truthful memory acknowledgement
with booking clarification, final-wording rejection with zero outbound messages,
partial approval of a compound booking set, and an unperformed dependent read.
Positive clarification passes signed delivery while leaving the source OPEN and
the journal with only its original memory stage; no meeting is created and no
memory fact or revision is repeated. All prior recovery/source/authorization/
delivery cases are preserved. The four metering cases passed again with a new
zero-owner-task assertion; their candidate, scope and exact accounting checks
remain intact (audit-r2-denied-recovery-metering.log). API units passed 1067/1067
across 91 files; typecheck, lint, build and changed-file formatting passed.
Final cumulative workspace
acceptance and remaining memory crash cases follow; production remains BLOCKED.

### R2-M03 — remaining correction/conflict/objective crash matrix

Starting verified HEAD befa118. Added nine actual PostgreSQL crash/reclaim cases
for committed CORRECT_MEMORY, a superseded correction, MEMORY_CONFLICT, a
superseded conflict result, UPDATE_INQUIRY, objective-scoped recording and budget
correction, objective-only erasure, and a tampered cross-objective result.
Existing signed ingestion, strict structural/action authorization, transactional
executors, journal recovery, normal composition/verification, frozen outbound
and signed receipt reconciliation are used. No new memory capability or runtime
architecture was introduced. Synthetic seed mutations are committed without a
fabricated reply/completion; two distinct inquiries retain separate budgets.

Initial focused execution passed 7/9. Both update cases safely returned
AMBIGUOUS_OBJECTIVE before the simulated crash: actual source-order traces showed
provider-second observations 103 ms and 7 ms before the preceding inquiry commit
(audit-r2-memory-crash-chronology-red.log). ObjectivePolicy requires the source
not precede the case update. The recovery fixtures now represent a later provider
second explicitly and assert that ordering. Production timestamp/security checks,
timeouts and expected UPDATED results are unchanged. Real ambiguous same-second
causality remains a safe-deferral limitation, not a claimed production fix.

Complete memory integration passed 28/28 in 40.07 s
(audit-r2-memory-crash-integration.log). Recovery never reanalyzes or authorizes
an already committed mutation. Whole fact/inquiry/evidence rows and epoch/revision
counters are unchanged across repeated recovery and signed delivery. Unrelated
objective budget 900 survives correction and targeted erasure. Stale/erased/
tampered results cause zero model calls and zero replies. A real conflict result
contains no settled value; its delivered question remains OPEN, while completed
correction/update/recording controls resolve. No appointment or owner task is
created. Typecheck and lint passed; lint required an explicit non-null provider
ACK before constructing the receipt fixture, retaining the delivery assertions.
Changed-file formatting passed before the test-only commit. The
cumulative workspace regression and accurate Round 2 closure follow.

### R2-V01 — cumulative closure verification completed with recorded failures

Code frozen at 400ce15, after verified b07835f clarification, befa118 pending
recovery and 400ce15 remaining memory crash tests. No additional feature or
architecture development is started. The separate Groq branch / PR #16 is not
included, merged, duplicated or represented as tested here.

Whole-workspace formatting passed (audit-r2-final-format.log). Uncached workspace
lint/typecheck/units/production builds passed 34/34 tasks, zero cache hits, in
5m3.012s with serial task orchestration (audit-r2-final-workspace.log). The seven
unit suites total 1518 passing tests, including API 1067 and admin 238; do not add
the API count again. PostgreSQL package integration passed 16/16 across four
files; complete API integration passed 511/511 across 43 files in 366.08s; API
E2E passed 6/6 (audit-r2-final-{database,api-integration,api-e2e}.log). No timeout,
assertion or production serialization was relaxed. Existing offline P3
and portfolio-evidence policy tests passed 57/57, zero skips
(audit-r2-final-offline.log); these are not actual conversation outcome grades.
The production dependency audit passed the high threshold: 0 high/critical,
3 moderate and 2 low. The low-threshold audit correctly exited 1 and exposes all
five findings: four fast-uri URI-normalization advisories and one qs stringify
DoS advisory (audit-r2-final-security{,-all}.log). Nothing was suppressed or
upgraded outside the closing scope. Both Compose configurations passed quiet
validation. Nginx syntax passed with synthetic TLS; its inherited listen/http2
syntax emits deprecation warnings. Source archive for image builds is HEAD
400ce15, SHA256 BBC3D69FEB0C4727256697A03970AB34D0020317F656922DD204DC04720D168D.
Browser runtimes were installed only in ignored .tmp/playwright-browsers.
Final inherited Chromium passed 104 with 24 intentional Portfolio-only skips
(audit-r2-final-clinic-chromium.log). Selected Edge/Firefox/WebKit passed 14/15;
WebKit 390px deletion timed out at sign-in stability before deletion, line 52.
Unchanged isolated rerun passed 1/1 in 11.9s (audit-r2-final-webkit-isolated.log).
Portfolio Chromium passed 26/27; owner-resolution WCAG contrast measured 4.48
instead of 4.5 on Confirm answered, line 734. Unchanged isolated rerun passed 1/1
in 9.1s (audit-r2-final-contrast-isolated.log). Roots remain unproven; original
traces and failures are retained. No assertion, timeout or click was bypassed.
Browser fixture TypeScript and explicit Portfolio production build passed.

API, migration and admin images built from the frozen archive. Read-only schema
status found 67 migrations, none pending. First readiness harness failed on a
startup RemoteDisconnected with an empty API log; original failed result remains.
Same-image retry handles that startup closure within the original 30-attempt
bound, changing no source or security policy, and passed API DB/Redis readiness,
HTTPS enforcement, security headers and admin HTTP 200 HTML. All three image
roles run as non-root UID 100. Disabled worker configuration was rejected; live
jobs remained off. Exact ephemeral smoke containers were stopped; audit DB/Redis
and original services remain. Evidence: audit-r2-final-image-{api,migration,admin},
-migration-status, -worker-guard, -containers and -container-readiness logs;
.tmp/r2-container-{results,readiness-results}.json preserve both outcomes.
Image digests are recorded in FINAL_PRODUCTION_READINESS_REPORT.md.

All eight reports are reconciled with actual current source/evidence. Requested
Round 2 code/test work is CLOSED WITH DOCUMENTED LIMITATIONS; broader acceptance
remains INCOMPLETE and production BLOCKED. The final documentation commit changes
no application source. Earlier in-progress/remaining statements below are dated
historical checkpoints, superseded by this closure where work was completed.

### Earlier audit environment and checkpoints

Remote reliability HEAD was verified with `git ls-remote` and fetched:
`a6795554bdc5924007bc9c2e1e4bfc306088e757`, PR #15. The original checkout was
`main` at `45fa686`, 37 commits behind it. Its pre-existing changes to
`portfolio-automation.service.spec.ts` and `portfolio-whatsapp-menu.ts` remain
untouched in the original checkout, which is back on main.

Audit work uses the isolated managed `reliability-final-audit/whatsapp-portfoilo`
worktree on `codex/conversation-reliability-simplification` at the verified HEAD.
Node 26.7.0; pinned pnpm 11.16.0; frozen installation passed. Docker CLI 29.6.2,
Compose v5.3.1. Authorized escalated execution established dedicated disposable
PostgreSQL/Redis on loopback 55442/56442; original services remain untouched.
Initial Git/pnpm sandbox network failures were resolved through authorized
escalated execution. Later sections supersede the initial baseline failures.

## M01 — offline multilingual release gate

**Implemented and locally verified for this subsystem.** This does not accept
the nine reliability phases or certify production conversation quality.

### AUD-001: excessive rejection hidden by aggregate quality

Root cause: `infra/scripts/p3/release-evidence.mjs` checked per-language recall
and accuracy, but not the `answerable` denominator or `falseRejectionRate`
already produced by `reviewed-quality.mjs`. Only aggregate rejection was gated
by `promotion-gate.mjs`.

Reproduction: reject four answerable reviews in any one required language.
Aggregate rejection is 4/200 (2%), while the affected language rejects 4/67 or
4/66 (>5%). Language accuracy remains above 90%; the original gate incorrectly
returns eligible. Missing language-specific denominators also lacked a blocker.

Fix: each required language needs at least `minLanguageQueries` answerable
independent reviews and a finite rejection rate strictly below the existing
`maxFalseRejection`. Aggregate and deployment gates remain mandatory. Explicit
Node imports let the existing CLI pass repository ESLint. README documents the
denominator and strict threshold. No runtime model, business reply, schema,
security bypass or production action was introduced.

| Executed check                                     | Actual result                                                  |
| -------------------------------------------------- | -------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                   | PASS, pnpm 11.16.0                                             |
| New tests against original HEAD release module     | Expected RED: 13 tests, 8 pass, 5 fail                         |
| `node --test infra/scripts/p3/*.test.mjs` with fix | PASS: 53 tests; zero failures/skips                            |
| Changed JavaScript ESLint with zero warnings       | PASS                                                           |
| Changed JavaScript `node --check`                  | PASS                                                           |
| Changed JavaScript Prettier                        | PASS                                                           |
| `pnpm format:check`                                | FAIL: existing model-runtime syntax error and formatting drift |

Six added tests cover each language, absent/insufficient answerable samples,
allowed nonzero rejection and strict threshold equality. The 53 checks include
15 paired-review gate checks with synthetic verdicts, not actual AI responses.
Local evidence is in `.tmp/audit-m01/{red,green,format-workspace}.log` and
`audit-m01-install.log` in this worktree. Red reproduction copies the original
HEAD module and unchanged dependencies into a temporary directory with new tests.

### Discovered next blocker: AUD-002

`pnpm format:check` reports a TypeScript parser error at
`apps/api/src/portfolio/turns/portfolio-turn-model.service.ts:229:3287`.
Fixed separately as M02 below. Whole-workspace verification remains incomplete.

## M02 — model-runtime compilation

**Implemented and locally verified for this subsystem.** M01 commit: `ef3ee89`.

Root cause AUD-002: commit `662accb3` inserted `current tenant's published facts`
inside a single-quoted analyzer instruction at original line 229 in
`apps/api/src/portfolio/turns/portfolio-turn-model.service.ts`. The unescaped
apostrophe terminates the literal. Actual API typecheck produced 112 parser
diagnostics (first TS1005 at 229:3287). This prevents compilation of the model
runtime and API. Extracted harness results did not detect it. This is not
established as the cause of the original live fallback incident.

Fix: escape the apostrophe, then apply repository formatting to this one file.
Runtime instruction text, tool contracts, verification, quota and authorization
are preserved. Compilation and real model integration tests provide regression
coverage; no punctuation-mirroring test was added.

| Executed check                                             | Actual result                        |
| ---------------------------------------------------------- | ------------------------------------ |
| Original API TypeScript compilation                        | RED: exit 2, 112 parser diagnostics  |
| `pnpm db:generate`                                         | PASS; no database connection         |
| `pnpm --filter @clinic/api... build`                       | PASS: API and workspace dependencies |
| `pnpm --filter @clinic/api typecheck`                      | PASS                                 |
| Strict ESLint on changed model service                     | PASS, zero warnings                  |
| Focused analysis/authorization/recovery/verification units | PASS: 41 tests across 4 files        |
| Complete API unit suite with one worker                    | PASS: 985 tests across 87 files      |
| `pnpm db:deploy` on disposable audit database              | PASS                                 |
| PostgreSQL `p1-turn-store.integration-spec.ts`             | PASS: 31 tests                       |
| API E2E suite                                              | PASS: 6 tests                        |

Independent disposable services use local `postgres:18.4-alpine` and
`redis:8.8.0-alpine` images, named `portfolio-final-audit-postgres` and
`portfolio-final-audit-redis`, on new loopback ports 55442 and 56442. Database:
`portfolio_final_audit_test`; Redis database 14. Existing preview services,
volumes and databases were untouched. Providers/models were deterministic
fixtures. No paid or Meta call occurred.

Local evidence: `.tmp/audit-m01/model-parser-red.log`,
`audit-m02-{generate,build,typecheck,lint,unit,api-unit,migrations,model-integration,e2e}.log`.
The 41 focused units are included within the 985, not additional unique coverage.
The 31 PostgreSQL checks are not the entire integration suite. Final scoped
formatting passed for all six files changed across both milestones; cumulative
P3 rerun passed 53 tests with zero failures/skips (`audit-m02-p3-final.log`).

Remaining risks: 25 previously reported formatting files outside this repaired
service; whole-workspace checks and hosted CI pending; original conversation,
real-model quality, exact visible-slot provenance, complete privacy erasure and
live WhatsApp acceptance unverified. M02 establishes buildability, not release
readiness. The whole-workspace baseline portion of M02 remains open.

## M02 continuation — 29 November 2026 (in progress)

Preserved M01/M02 commits. Recreated the same dedicated disposable services.
Whole-workspace formatting drift was reproduced from the existing log, repaired
with the pinned formatter, and `pnpm format:check` passed. Initial workspace
lint failed with 15 strict-rule violations. Mechanical fixes preserve guards:
void assertion callbacks use braces; the log spy returns undefined; source
quote comparison uses optional chaining; the existing required-row query still
throws; the READY predicate is retained in `retryContextReady`; missing greeting
envelopes explicitly return false; incompatible clarification/recovery/greeting
metadata is rejected before branching. Two new signed-webhook scenarios assert
zero provider sends for mixed greeting/recovery and clarification plans.

Automatic review rejected an intermediate validation command because an earlier
cleanup removed guards. That approach was replaced with the guard-preserving
structure described above; the revised verification command was approved. No
lint rule, assertion, schema or security requirement was disabled.

Executed baseline checks so far (not final-source acceptance):

- `pnpm test`: PASS, 14 Turbo tasks (13 cached), API 985 executed tests. Cached
  package results include admin 238, contracts 159, database 22, scheduling 21,
  config 10 and UI 1. A prior attempted `pnpm test -- --maxWorkers=1` invocation
  was rejected by Turbo argument parsing, so the unmodified command was used.
- `pnpm typecheck`: PASS, 18 tasks (15 cached), including API/admin builds.
- Portfolio Chromium: PASS, 19 existing journeys on isolated local port 3118.
- Standalone Node evaluation tests: PASS, 55; synthetic review gates are not
  actual customer conversation or live-model quality results.
- `pnpm audit --prod --audit-level high`: PASS threshold, five advisories remain
  (three moderate, two low); no high/critical advisory reported.
- Development Compose configuration: PASS.
- Full PostgreSQL baseline is still running. Database package passed 16 tests;
  API has reported five failures so far (V2 ACTIVE ownership and four booking
  cases). Do not count this run as passing. Exact failures are under investigation
  in a second disposable database, `portfolio_audit_focus_test`, Redis DB 13.

Evidence logs use `audit-m02-workspace-*`, `audit-m02-all-integration.log`,
`audit-m02-browser.log`, `audit-m02-offline.log`,
`audit-m02-dependency-audit.log` and `audit-m02-booking-red.log`.

### Reproduced integration roots and focused repair

The first complete API run finished **391 passed, 5 failed / 396 tests** across
43 files; database integration passed 16/16. A separate focused booking replay
failed 7/17 because the same timestamp issue is sensitive to which second a
fixture runs in. These failed runs remain evidence, not successes.

- AUD-003: 25 formatting files and 15 lint errors in the reliability branch.
  Strict lint now passes all 16 tasks (15 cached). Current typecheck passes all
  18 tasks (14 cached). No rules or tests disabled.
- AUD-004: the direct booking fixture only inserted a COMMITTED turn with read
  JSON, omitting an acknowledged relational envelope. It now obtains an actual
  availability reply through signed ingress and the outbound processor before
  calling the executor. It asserts that the selected real slot is in context.
- AUD-005: fixture follow-up timestamps used the floored current provider second,
  which could predate the prior offer's millisecond send start. The production
  guard correctly excluded that offer. Test replies now represent the next
  provider second, preserving the existing chronology guard. **The live
  subsecond ambiguity remains an M04 risk:** do not round production timestamps
  up or treat receipt ordering as proof of customer-visible offer ordering.
- AUD-006: the cancellation provider fixture looked for a still-CONFIRMED meeting
  during composition after cancellation committed. That fixture exception
  correctly triggered a durable fallback notice. The active-target lookup now
  occurs only during analysis; composition reads the committed result. Original
  zero-duplicate-notice and mutation assertions remain intact.
- AUD-007: ownership test assumed ACTIVE admission always remained PENDING until
  explicit recovery, but ingress legitimately groups when debounce has elapsed.
  It now checks PENDING has zero membership, ASSIGNED has exactly one matching
  membership, PAUSED stays PENDING, and recovery still yields one source turn.

Focused final booking suite: **17/17 passed** (`audit-m02-booking-verified.log`).
The two new mixed-plan dispatch cases passed in the prior focused run; that run
was 59/60 overall before the cancellation fixture repair. Current full
integration, units/build and API E2E remain under verification. Logs distinguish
the baseline failures, focused retries and current cumulative run.

Hosted run 46175875306 for `01a3e92` failed both jobs without recorded steps;
validate job 141074280537 logs return 404 BlobNotFound. Cause remains unverified.
Do not bypass hosted checks or infer that local source failures caused jobs
which did not execute. M03–M08 have not started in this continuation.

### M02 local verification completed

Final full integration passed **398 API tests / 43 files and 16 database tests**
(`audit-m02-integration-current.log`). No skipped test is counted as passed.
Current API E2E passed 6/6. Current workspace unit command passed 14 Turbo tasks
(13 cached; API 985 tests executed). Current build passed nine tasks (seven
cached). Final fixture lint and whole-workspace formatting passed. Browser
fixture TypeScript check passed. The existing 19 Portfolio Chromium journeys,
55 offline checks, both Compose validations and high-severity dependency audit
passed as detailed above. No lockfile, database migration, runtime pin, model
configuration or production business response changed.

M02 is **locally verified; hosted CI acceptance remains BLOCKED**. A read-only
browser attempt confirmed the run page returns GitHub's logged-out 404, so no
runner/account cause was inferred or account setting changed. Full inherited
clinic/cross-browser journeys, production container/readiness checks, chaos and
live-provider acceptance remain release work, not inferred from the 19 journeys.

The user explicitly declined paid calls in this continuation. M03–M08 can use
fixture providers and actual isolated persistence/delivery machinery, but no
live-model semantic accuracy or paid-performance acceptance may be claimed.

## M03 — original incident, runtime ownership and context continuity

M02 commit `16b338c` is pushed. M03 is locally verified for the executed scope;
real-model semantic acceptance remains BLOCKED by the explicit no-paid-calls
instruction. See [FINAL_AI_ARCHITECTURE_AUDIT.md](../../FINAL_AI_ARCHITECTURE_AUDIT.md)
for source paths and the complete stage-by-stage fixture trace summary.

AUD-008: V2's recent-dialogue query used a strict timestamp upper bound, dropping
prior requirements in the same provider second as a new input. Deterministic
PostgreSQL RED reproduced an empty history. An inclusive boundary preserves that
dialogue while the existing tenant/conversation, current-ID exclusion, privacy
watermark, future-time and delivered-only outbound checks remain in place.

Executed original four-message signed ingress/dispatch/delivery replay under
default V1 and explicit V2 pins, plus Hindi/Hinglish follow-ups: six fixture-model
cases / 24 customer turns. Both engines reach their actual date-entry state and
create zero meetings before slot/identity/confirmation requirements. Signed
duplicate receipt and outbound-worker replays do not duplicate delivery. V1
requirements remain source-backed in persisted state; V2 receives the missing
prior input after the fix. Fixture intent labels are not real-model evaluation.

Verification: 98/98 integration tests across full context, booking and webhook
files (`audit-m03-verified-integration.log`); 985 API units; API build/typecheck;
changed-file strict lint. The initial fixture JSON string-coercion lint error
was corrected with a type guard, not a disabled rule. Final full API lint,
strict typecheck and whole-workspace formatting passed. Earlier failed original replay, fixture stage-name
expectation and missing model-configuration results remain recorded separately.

Unresolved: deployed runtime selection/incident cause, true multilingual semantic
accuracy, total ordering of equal timestamps, exact offered-slot visibility,
advanced memory/erasure and recovery acceptance. No production runtime, credential,
model, quota or business-specific routing change was made.

## M04 — exact customer-visible calendar offers (in progress)

M03 commit `e197f39` is pushed. AUD-009 is a reproduced release blocker:
`context-builder.ts` promoted every slot in a cited read after any matching
envelope was acknowledged, even when the exact text displayed only one slot.
`audit-m04-hidden-slot-red.log` shows a model-proposed unshown second slot was
actually **CONFIRMED** in PostgreSQL. Fixture authorization was deliberately
permissive to test the server boundary; no production tenant was affected.

Current minimal repair introduces typed offer references and server-rendered
rows before independent verification of the exact text. References are selected
only from scoped real availability reads; labels use the configured meeting name,
date, owner's IANA timezone and actual UTC offset. Exact offer metadata is frozen
with its outbound envelope and validated against read evidence and displayed
rows at commit and immediately before dispatch. Context promotes only those
exact choices after provider acknowledgement, not the whole read result.
Unknown/duplicate/foreign proposals fail closed. No new webhook, scheduling
engine, migration, provider, quota increase or business-specific reply was added.

Changed paths: `turn-calendar-offers.ts` / `.spec.ts`, `context-builder.ts`,
`turn-availability.ts`, `portfolio-turn-model.service.ts`,
`portfolio-turn-processor.service.ts`, `portfolio-frozen-reply.service.ts`, and
`test/p2-booking-actions.integration-spec.ts` under the existing API directories.

Executed so far: eight offer-domain adversarial unit cases passed; initial API
typecheck passed. The first broad affected run was **95 passed / 4 failed** of
99 tests. Three failures exposed an unnecessary empty metadata property on
non-calendar candidates, which is now omitted to preserve their exact original
contract. The hidden-slot case was rejected _earlier_ than its initial expected
SLOT_UNAVAILABLE executor result. Its final regression asserts no mutation,
no reply falsely claiming success, zero additional provider sends and an OPEN
source obligation. Four more variants cover queued, failed, uncertain and forged
offer metadata. Final verification is still running; do not call M04 complete.

Compatibility/remaining risks: older stored replies without exact offer metadata
cannot authorize slot reuse and need a new availability offer. Existing
informational/frozen replies remain compatible. Retain safe drain/rollback and
live model-schema checks before rollout. Subsecond provider timestamp ambiguity,
same-span multiple mutations, complete post-mutation reconstruction/recovery and
independent real-model semantic selection remain separate unverified risks.
The user has not authorized paid calls or production access.

### M04 verification checkpoint

`audit-m04-verified-integration.log`: **106/106 across three complete files**.
This includes eight added integration cases: five unsafe-offer states, and three
post-verification metadata/text tampering cases with zero provider calls.
`audit-m04-negative-offers.log`: five focused rejection cases passed; 23 tests
excluded by its filter are not counted as additional passes. API units passed
993 across 88 files; direct offer unit suite passed eight. Current API typecheck
and build passed. Final full API lint and whole-workspace formatting passed.

The intermediate uncertainty fixture used nonexistent message status values;
compiler and Prisma rejected it. It was corrected from the actual schema to
QUEUED message status with UNCERTAIN send state. Final 106/106 includes this case.
No unsafe state was accepted or counted as passing before execution.
See [FINAL_BUG_REPORT.md](../../FINAL_BUG_REPORT.md) for the reproduced unshown-slot
confirmation, changed paths, failed runs and remaining M04 acceptance risks.

M04's visible-offer checkpoint is locally verified. The full milestone remains
acceptance-incomplete for these source-inspected constraints: shared groups in
`analysis-contract.ts` reject `mutations > 1` or mixed mutation/read groups;
`portfolio-turn-model.service.ts` returns null on reclaimed turns with committed
action results. Existing validator/no-replay tests verify safe refusal, not
successful compound-request fulfillment or complete response reconstruction.
The source ledger/action journal needs further recovery evaluation in M06;
those limits were not bypassed to finish the slot-provenance fix.

## Remaining milestones and evidence

### M08 final local verification and release review — 29 November 2026

Source checkpoint a06c489ab443a58bd8bf9fb0109045c31e7ea81a. The API changes
in M05/M06 and expanded review gate remain preserved. Final local results:

| Executed check                              | Actual result                                                         |
| ------------------------------------------- | --------------------------------------------------------------------- |
| Root units                                  | 14 Turbo tasks passed; 13 cached; API 993 tests executed              |
| Root typecheck                              | 18 tasks passed; 16 cached                                            |
| Root lint                                   | 16 tasks passed; 15 cached                                            |
| Root build                                  | 9 tasks passed; 8 cached                                              |
| Whole-workspace formatting                  | PASS                                                                  |
| API E2E                                     | 6/6 PASS                                                              |
| P3 plus portfolio evidence offline tests    | 57/57 PASS; 55 P3 + 2 evidence                                        |
| Production dependency audit, high threshold | exit 0; 3 moderate / 2 low, no high/critical                          |
| API/worker runtime image                    | Built portfolio-final-audit-api:a06c489                               |
| API readiness                               | PASS isolated DB/Redis, workers off, UID 100; smoke container stopped |
| Migration image and execution               | Built; UID 100; 67 migrations, none pending                           |
| Initial final broad integration             | DB 16/16; API 412/415, 3 failed across 43 files                       |
| Full affected booking isolation rerun       | 31/31 PASS, no edits/timeout changes                                  |
| Full sequential integration rerun           | PASS: API 415/415 across 43 files; DB 16/16 across 4 files; exit 0    |

Evidence logs use audit-m08-* (ignored local diagnostic files, not committed
release attestations). The initial broad run overlapped heavy verification:
two V1 original/Hindi four-message cases exceeded the existing 20-second bound;
one complete same-span FAQ/read case threw TURN_GROUP_INPUT_INVALID at
grouping-policy.ts:48 through durable-turn-store and signed ingress. The
isolated complete file passed without edits. Contention is not a proven root
cause; no timestamp validation or test deadline was relaxed. A full sequential
PostgreSQL rerun passed in audit-m08-integration-sequential.log (API 283.96 s). Preserve
the initial failure as an unresolved intermittent-stability risk.

Hosted CI on this SHA: run 46183769294 failed both admin-browser 141098977090
and validate 141098977334; validate's explicit step query returned []. No source
failure, account/billing cause or successful hosted validation is inferred.
Existing M02 Portfolio Chromium 19/19 and both Compose checks remain the latest
evidence for their unchanged scope; they were not counted as new M08 runs.
Full inherited/cross-browser journeys, admin image, full chaos, live Meta,
paid-model quality/cost and paired performance/rollback remain unverified.

All eight requested root reports now exist or were reconciled with current
findings. Critical self-review found no new runtime business facts, phrase
workarounds, disabled verifier/security check, destructive migration or replay
authority. This self-review does not substitute for independent human semantic
review. M08 remains PARTIAL. Production remains BLOCKED.

### M07 corpus and acceptance-gate checkpoint — 29 November 2026

Prepared 266 review IDs: preserved 36 original seeds plus 230 multi-turn cases
covering every requested category minimum (the category minima actually sum to
230). All cases enter the same digest and mandatory complete paired-review gate.
Added regressions for category/multi-turn coverage and rejection of an old
36-review-only bundle. Offline P3 tests passed 55/55. These are policy/integrity
tests, not model executions; real-model outcomes and independent reviews are
0/266. FINAL_250_SCENARIO_TEST_REPORT.md documents the exact distinction.
M07 remains PARTIAL; no generic automatic tenant/fault driver or paid run was
fabricated. Changed JavaScript lint and fixture/report formatting passed.

### M06 crash recovery checkpoint — 29 November 2026

Extended the actual PostgreSQL booking execution test through signed ingress,
durable admission/grouping, real transactional booking, expired worker lease,
two processor recovery attempts and persisted final state. It verifies one
meeting, one durable confirmation notice, zero extra model calls, no fabricated
reply envelope and one OPEN source obligation. A first invalid fixture omitted
the required lease origin; a second staged-only fixture correctly was not
admitted for runtime processing. Both were corrected to use signed admission,
without weakening runtime checks. The admitted regression then failed because
terminalReason was MODEL_UNAVAILABLE, concealing required action recovery.

AUD-012: the processor now records ACTION_RECOVERY_REQUIRED for that actual
state, including its durable obligation terminal reason. No model retry,
execution receipt, verifier or messaging authorization changed. Complete
booking/turn-store integration passed 65/65; focused authorization/recovery
units passed 15/15; API typecheck passed. See audit-m06-admitted-crash-red.log
and audit-m06-integration.log. API lint, build and changed-file formatting passed.

Complex issue escalated (M06 remains PARTIAL): booking and memory executors
persist actionResults/memoryActionResults in segments, but the processor writes
validated analysis/candidates only after evaluate returns. A crash between
mutation commit and that return loses the validated source-to-intent mapping.
portfolio-turn-model.service.ts therefore refuses fresh planning for committed
results. turn-booking-actions.ts, turn-memory-objective-actions.ts,
portfolio-turn-model.service.ts and portfolio-turn-processor.service.ts need a
coherent journal/reconstruction design before complete reply recovery or
compound mutations can be accepted. The regression proves safe deferral and
notification fallback, NOT completed natural response reconstruction. Old
journals, partial memory/booking stages, takeover, erasure and changed entities
remain risks; blindly re-running the analyzer or synthesizing success is unsafe.

### M05 verified expiry checkpoint — 29 November 2026

AUD-010/AUD-011 root causes and paths are documented in the root
FINAL_BUG_REPORT.md. First PostgreSQL execution failed 2/2 on expired identity;
after that fix it failed 2/2 on same-value stale rejection and different-value
false conflict. Final complete memory/turn-store suites passed 37/37, including
new regressions for post-expiry replacement and pre-expiry source rejection.
API units passed 993/993; strict typecheck and build passed. No paid calls.
Full API lint and whole-workspace formatting also passed before this checkpoint commit.

M05 remains PARTIAL: raw message/provider payload/audit retention is not full
storage erasure; normal erasure retains ordinary turn journals. Provider-time
watermarks need trusted-ingress chronology review. Existing correction,
objective scope, owner authorization and stale-delivery tests passed. No security
or erasure checks were relaxed; no records were destructively purged.

| Milestone | Required work                                                                                         | Status  |
| --------- | ----------------------------------------------------------------------------------------------------- | ------- |
| M02       | Local workspace matrix passed as recorded above; hosted CI remains unverified                         | PARTIAL |
| M03       | Original and multilingual fixture traces passed; deployed engine and paid semantic quality unverified | PARTIAL |
| M04       | Exact visible offers verified; compound mutations and complete recovery remain open                   | PARTIAL |
| M05       | Expiry replacement and expired identity fixed; full erasure acceptance remains open                   | PARTIAL |
| M06       | Admitted post-commit crash verified; precise reason fixed; full reconstruction remains open           | PARTIAL |
| M07       | 266 review cases prepared and strict gate checked; full outcome execution/review remains unperformed  | PARTIAL |
| M08       | Final local matrix/reports executed; quality, pilot, CI and unresolved release blockers remain        | PARTIAL |

M02's later local workspace evidence supersedes the initial M01 baseline.
M03 replayed the original conversation using deterministic provider fixtures;
that does not establish real-model interpretation quality. Paid calls remain
unauthorized. Live Meta, production access, hosted CI and remaining release
requirements remain unverified. P-001–P-008 retain incomplete acceptance status.

## Final report tracking

The eight master-prompt deliverables now contain scoped current findings:
`FINAL_AI_ARCHITECTURE_AUDIT.md`, `FINAL_BUG_REPORT.md`,
`FINAL_HARDCODING_AUDIT.md` (current checkpoint plus labeled historical inventory),
`FINAL_250_SCENARIO_TEST_REPORT.md`, `FINAL_AI_BEHAVIOUR_EVALUATION.md`,
`FINAL_SECURITY_AND_PRIVACY_REPORT.md`, `FINAL_PERFORMANCE_REPORT.md`, and
`FINAL_PRODUCTION_READINESS_REPORT.md`. None certifies missing release evidence.
Historical evidence is explicitly distinguished. No unexecuted scenario is a pass.
