# AI architecture audit — verified checkpoints, acceptance incomplete

29 November 2026. Production: **BLOCKED**. This report covers actual M02/M03
execution in the isolated audit worktree, not production tenant inspection.

M05/M06 follow-up: expired singleton facts now distinguish live conflicts from
expired versions; a new verified post-expiry source supersedes expired singleton
rows atomically while stale replay remains blocked. Model identity and its
freshness hash cannot revive an expired customer name through patient.name.
Complete memory/turn-store integration passed 37/37.

An admitted post-booking worker crash was executed through actual recovery.
One booking, one durable confirmation notice and one OPEN obligation remained,
without another model call or fabricated reply. Its terminal reason now records
ACTION_RECOVERY_REQUIRED. Complete booking/turn-store integration passed 65/65.
Full reconstruction remains incomplete: executors journal committed results
before the processor persists validated analysis/source mappings. A fresh
analyzer plan cannot safely replay that stage. No new authorization or response
bypass was introduced to hide this limitation.

M07 expands the paired-review digest/gate to 266 cases; 55/55 offline policy
checks passed. Actual model outcome execution and independent review are 0/266.
See the scenario, security/privacy and performance reports for remaining risks.

## Active runtime selection

R2-P02 adds rendering-only clarification after strict proposal rejection and
execution. It leaves the exact authorized plan intact; unsupported fields still
fail the same strict action validator. Current privacy-visible unresolved spans
may receive separately composed and independently verified questions, while
older OPEN requests are retained without automatic re-questioning. Eight focused
PostgreSQL cases passed. Real-model conditional understanding is not established
by these fixtures; cumulative checks and remaining acceptance are tracked in the
persistent report.

R2-J06 reproduced duplicate confirmation delivery after result-only recovery:
an existing utility notice remained pending after the natural reply was sent.
The existing delivery reconciler now uses exact relational reply/action evidence
and current scope/state to hold, retire or restore that notice. Both dispatchers
check the handoff; an uncertain outcome never authorizes another send. Provider
ACK marks obligations DISPATCHED, while delivery receipts still control RESOLVED.
Nine isolated delivery/boundary cases passed; final cumulative verification is
recorded in the persistent report. If a utility has already crossed the send
boundary, a fresh response for the other unresolved intents is still required;
safe suppression alone is not complete conversational recovery.

R2-J05 adds executable arguments only for an uncommitted booking phase after
memory commits. Recovery revalidates scoped source/dependencies/current offers,
obtains a new independent authorization receipt and appends only that pending
stage. Already committed stages never regain execution authority. Later signed
input, including queued input with an older provider time, blocks resumption.
An intact committed cursor also prevents fresh planning if its result array is
missing. Final verification and broader remaining acceptance are tracked in the
persistent report; this is not a release or real-model semantic acceptance.

R2-M01 closes an independently reproduced booking identity bypass. The executor
used raw patient.name after model context had suppressed an expired or conflicted
name; both cases created a real fixture appointment. It now shares the same
effective identity helper and current locked context as the projection. Five
focused PostgreSQL identity cases passed; complete acceptance remains tracked
in the persistent progress report, including open clarification bookkeeping.

R2-F01 addresses that bookkeeping root: actual incomplete action outcomes now
derive non-resolving source markers for composition, independent verification
and ledger commit. One successful action cannot fulfil a second incomplete
intent on the same span. Signed delivery cannot resolve an unlinked open request;
successful booking controls still resolve. Full shared-intent result coverage,
authorization and exact-envelope verification are unchanged. Focused cases also
exercise truthful partial success after result-only composition recovery.

R2-M02 adds actual first-receipt chronology to the existing erasure boundary.
Provider time alone allowed a queued future-dated old source to recreate erased
memory and enter model/history context. Scoped receipt checks now constrain
memory/objective writes, current inputs, obligation excerpts and recent/retrieved
history. Privacy is filtered before history limits so valid fresh context is
retained. This does not purge raw/journal storage or establish full retention,
legacy reconciliation, pending-mutation recovery or release acceptance.

Round 2 R2-J01 adds a versioned source/intent ledger atomically alongside
executor results and preserves it during processor staging. The ledger contains
scoped source references/digests and accepted capability mappings, not another
copy of customer text/values. It is not an execution or send authorization.
Full composition recovery remains in progress; the earlier crash-gap description
above is the reproduced baseline. See the persistent report for current tests.

R2-J02 now reconstructs a journaled booking reply through the same metered
composer, independent verifier and frozen dispatch path. Its scoped read-only
loader validates source bindings, epoch and actual result state, and returns
rendering intents without executable inputs or mutation receipts. Eleven
adversarial PostgreSQL cases passed, including post-composition lease loss and
reclaim; stale/erased/takeover/rejected cases cannot send a false confirmation.
Full memory/partial-stage/boundary recovery and Round 2 acceptance remain active.

R2-J03 adds executed restart coverage for memory recording, contact-memory
erasure, inquiry creation and owner requests. Superseded/expired/erased facts,
takeover and rejected wording cannot authorize a new reply. The actual utility
notice worker cancels a stale confirmation before staging. Complete affected
booking/memory suites passed 53/53; this is fixture-model evidence and does not
certify full privacy retention, all memory-action crashes or partial-stage
dependency recovery. See the persistent progress report for final focused checks.

`apps/api/src/whatsapp/processing/webhook-event-processor.service.ts` reads
`portfolioAutomationRuntime` before planning and again inside the tenant-scoped
ingress transaction. With no V2 pin, existing V1 planning/automation applies.
Persisted V2 pins bypass V1 planning and own their inputs even while paused;
admissions, grouped turns and leased processing retain accountability. No runtime
pin was changed outside disposable fixtures. No deployed tenant's active engine
has been established by this audit.

V1 uses `portfolio-turn-planner.service.ts` outside ingress locks, existing
portfolio workflows inside the transaction, and the metered business reply and
verification worker before dispatch. Known menu actions and the existing narrow
identity/greeting mechanism may avoid planning. The Hinglish replay verified
that this path can skip the planner while preserving composer history and saved
requirements. V1's existing lexical routing is still present and requires the
requested hardcoding/migration audit; it was not expanded or deleted here.

V2 uses `ContextBuilder`, the existing bounded analyzer/authorization/composer/
verifier adapter, typed transactional executors, frozen reply provenance, the
existing outbound processor and signed receipt reconciliation. A proposal is not
execution authority. The shared greeting exception does not authorize arbitrary
model text. Both engines reuse the same Meta webhook and provider adapter.

## Original incident replay

R2-P01 replaces the shared-span one-mutation/mixed-read ban with typed resource
and dependency planning. Current scoped facts and buffered owner intervals
prevent conflicting targets; independent operations use existing authorized
transactional executors. Reads occur after booking mutations so remaining-slot
evidence reflects committed state. Exact source grouping, per-mutation approval,
all-result coverage and independent envelope verification remain required.
Shared-span memory/read and multiple name/company or nonoverlapping booking
cases passed in PostgreSQL fixtures. Pending mutation resumption and unsupported
conditional/clarification handling remain active work, not accepted complete.

R2-J04 persists actual public calendar read snapshots and journals the exact
validated type/date arguments alongside mutation results. Recovery re-reads the
real calendar for those digest-bound requests; it never promotes an old slot
array, including expired or forged stored data. Existing 30-second freshness,
independent verification and frozen dispatch checks remain mandatory. Thirteen
focused PostgreSQL cases passed. Coverage is for independent source groups;
the shared-span mixed-action limitation is still Priority 2 work. Legacy read
arguments, rollout compatibility and policy-blocked read outcomes remain open;
see the persistent report before interpreting this as full recovery acceptance.

The exact inputs were executed as separate signed webhook events:

R2-G01 repeated this fixture replay twice while investigating the unresolved
intermittent failures; traces are now actually captured through direct stdout in
the audit logs. Inspection shows four delivered steps for each explicit engine/
language case. V1 ends at DATE; V2 uses action verification/composition for the
last request, ends at SELECT_DATE and retains its missing-date obligation OPEN.
This verifies configured fixture routing and continuity plumbing, not the
deployed incident's engine or real-model semantic accuracy.

1. `whats your name ?`
2. `i want a wevsite`
3. `i want a website`
4. `yes please schedule the meething`

The isolated business has actual persisted published fixture knowledge and one
OWNER_APPROVAL calendar. Model responses and Meta HTTP are deterministic test
fixtures. Model interpretation is supplied by fixtures, **not measured semantic
accuracy**. No paid provider call or production record was used.

| Stage                | V1 default fixture                                                     | Explicit V2 fixture                                                                    |
| -------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Admission            | Existing verified ingress, no V2 admission                             | Signed ingress, V2 admission and one grouped source turn                               |
| Identity             | Existing server greeting                                               | Existing server greeting                                                               |
| Project turns        | Planner, persisted sourced requirement, workflow composition, verifier | Current source spans, published evidence, analyzer and verifier                        |
| Meeting request      | Validated BOOK proposal / existing workflow                            | Separate mutation authorization, START_BOOKING, post-action composition, verifier      |
| Result               | DATE state                                                             | SELECT_DATE state                                                                      |
| Appointment creation | Zero                                                                   | Zero                                                                                   |
| Dispatch             | Existing processor twice; exactly one send per source                  | Existing processor twice; exactly one send per source                                  |
| Delivery             | Signed duplicate delivery callbacks, persisted DELIVERED               | Signed duplicate delivery callbacks, persisted DELIVERED and obligation reconciliation |

Hindi and Hinglish project/meeting follow-ups were also executed after the same
approved English identity question: six replay cases, 24 customer turns total.
These are protocol/context regressions, not six independently assessed real-model
conversations. Do not count them as live multilingual acceptance.

## AUD-008 — same-timestamp context omission

The original replay exposed a V2 omission: `context-builder.ts` selected recent
dialogue with `createdAt < firstCurrent`. WhatsApp timestamps have second
precision, so a previous persisted requirement sharing that second disappeared
from the analyzer's recent dialogue. The first original fixture replay also
missed a required V1 model configuration; explicit fixture configuration fixed
that setup issue, not a production incident.

A deterministic PostgreSQL regression sets prior/current inbound and a delivered
bot reply to the same instant. It failed with an empty history. The minimal fix
includes the timestamp boundary while continuing to exclude current input IDs,
future timestamps, failed drafts, foreign conversations and privacy-erased data.
Source-span/action authorization, freshness revisions and tenant constraints are
unchanged. The regression and the exact incident then passed.

Remaining chronology risk: equal provider timestamps still do not establish
total causal order. V1's existing time/UUID ordering can reorder ties. This audit
does not infer event generation order from a UUID or relax slot-offer chronology.
The separate subsecond visible-offer problem is tracked under M04.

## Executed evidence and limits

- M02: 398 API and 16 database integration tests passed; 19 Portfolio Chromium
  journeys passed; workspace formatting/lint/typecheck/units/build passed with
  caches disclosed in the persistent progress report.
- M03: 98 context, booking and signed-webhook integration tests passed across
  three complete files. API units passed 985/985. API build/typecheck passed;
  final strict lint/format collection is recorded in the milestone report.
- Initial focused replay failures and the deterministic same-second RED result
  remain in `audit-m03-replay-{red,context}.log` and
  `audit-m03-same-second-red.log`. Full fixture traces, source references, model
  stage names, workflow and delivery/obligation states are in
  `audit-m03-verified-integration.log` (`AUDIT_M03_FIXTURE_TRACE`).

This establishes a reproducible local context defect and repair. It does not
prove the cause of the original production fallback: deployed SHA, tenant pin,
configuration, provider outcomes and incident traces were not accessed. Memory
erasure, exact visible-slot subsets, multi-mutation/post-commit reconstruction,
budget/recovery obligations, 250 reviewed scenarios and real-model/live Meta
acceptance remain pending the subsequent milestones. The user declined paid
calls. Hosted CI also remains blocked with no recorded job steps or logs.

M04 follow-up: exact visible-offer provenance is now implemented and locally
verified (106 affected PostgreSQL tests). Selected real slots are server-rendered
before independent verification, frozen with exact displayed metadata and
revalidated at commit/dispatch. Context admits only acknowledged visible choices.
See `FINAL_BUG_REPORT.md` for the original unshown-slot confirmation and remaining
multi-mutation, recovery, migration and live-provider risks.
