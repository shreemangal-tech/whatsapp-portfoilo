# V2 conversation playbook remediation — partial implementation / not release approved

Baseline: ca18d9d427e861f6bb33371a7c844d77263ed6a3. First two implementation commits: 9076f8bdbe1b858e1ed69323364b1851b1b5b952 and 0216313d6bcdbde742858d3ff60bba1ff935c9b6. Main and VPS untouched.

Source was inspected through the GitHub connector. Local clone failed (DNS unavailable). No dependency installation, full typecheck, unit/integration/browser suite, provider calls or live Meta/VPS test executed. Added tests are unexecuted. All statuses below denote source changes, not passing acceptance. The live causal trace remains a hypothesis until correlated with actual event, turn, action and delivery logs.

| ID | Disposition | Evidence / required follow-up |
| --- | --- | --- |
| V2-01 | Partial | Dialogue hash excludes mutable delivery status; SENT to DELIVERED membership changes remain. Preserve delivered-history semantics until receipt race tests establish safe handling of acknowledged-but-not-delivered messages. |
| V2-02 | Partial | Shared 2500/8000/15 grouping; bounded stale-turn replan before committed actions. Do not drop pendingAdmissions fence blindly. Test arrivals during execution and before dispatch; ensure obligations recovered after terminal deferral. |
| V2-03 | Partial | SQL clock cast to timestamptz(3) matches arrival precision. Still stage ingress transaction; separate durable admission from grouping in follow-up and prove no persistence rollback with DB failure injection. Claimed 50% frequency unverified. |
| V2-04 | Partial | Existing single bounded retry expanded to stale ready contexts without journaled actions or envelopes; existing approved recovery and durable obligations remain. Add durable backoff, rate-limit and downstream-stage recovery with action-journal resumption, owner-visible escalation and configured acknowledgement. |
| V2-05 | Open | Current bool_or guard is confirmed. Do not discard unmetered spend or use arbitrary 4000-token estimates: introduce per-attempt conservative input/output/cost reservations, accounting on missing usage and provider-specific price ceilings. Test timeout, concurrency and Groq missing cost. |
| V2-06 | Open | Design authorized pause/drain/resume/version migration; never silently orphan in-flight mutations or deliver against revoked policy. |
| V2-07 | Partial | Five concurrent distinct lanes per scan, DB remains authority; scanner waits for batch to finish. Separate durable job wakeups/fair scheduling and load test. |
| V2-08 | Implemented | 120s TTL with existing strict exact live calendar revalidation. Never approve all offers if only one remains open. Existing 30s frozen evidence requires drain before rollout. |
| V2-09 | Implemented | 20s heartbeat during context/model work, same fence and existing 120s cap; clear and await in-flight renewal. Test lost fence, crash, timeout and shutdown. |
| V2-10 | Open | Existing context blocks media, durable empty-source obligation exists. Add scoped media routing or owner-approved acknowledgement, mixed-input tests. No fabricated transcription. |
| V2-11 | Open | Late messages blocked intentionally to protect current state; design causal recovery and current consent checks. |
| V2-12 | Open | Unsafe free-text proposal can suppress entire batch. Partition independent safe segments without exposing raw identifiers, preserve dependency/shared-span rejection and full verdict checks. |
| UX-01 | Implemented | Warm grounded composition prompt and focused non-mutating clarification, no canned business reply. Verify real model behavior. |
| UX-02 | Implemented | Continuity prompt and deterministic greeting guard for recent dialogue, customer facts and meetings; existing unresolved obligation guard retained. Verify actual conversation. |
| UX-03 | Open | No independent mutation verifier removed; optimize measured payloads and safe read-only path, benchmark p50/p95 under rate limits. |
| UX-04 | Implemented | Explicit grounded non-conflicting recall in analysis and composition. Verify no erased/incorrect facts disclosed. |
| KM-01 | Open | Global watermark behavior confirmed; do not remove it without field-level source redaction across dialogue, obligations, historical retrieval and objective subject. Otherwise erased budget may be leaked/relearned. |
| KM-02 | Open | assistant.updatedAt gate confirmed. Migration for enable epoch and enable/disable transition tests required. |
| KM-03 | Open | Timestamp checks confirmed; revision semantics and owner closure race need proof before loosening. |
| KM-04 | Open | Current fitter trims history only. Add relevance-ranked knowledge retrieval while pinning cited evidence for authorization/composition/verifier. |
| KM-05 | Open | Need scoped retrieval quality tests incl. Hinglish and erasure; no semantic quality claim. |
| KM-06 | Open | Inquiry create omits name. Must use privacy-aware active identity, not blindly copy possibly expired/erased contact label. |
| BK-01 | Open | Pending not reserved by existing documented product behavior; choose transactional conflict resolution and durable notices, not auto-confirm/hold without policy. |
| BK-02 | Partial | Afternoon baje and explicit before/after time windows; existing typo normalization retained. Kal/parso remain ambiguous unless context establishes future meaning; ranges and next week remain open. |
| BK-03 | Implemented | Approval relaxes original minimum lead time only, still rejects past times and changed hours/advance limits. |
| BK-04 | Implemented | Customer reschedule outside instant mode is POLICY_BLOCKED; matches service constraint. |
| BK-05 | Partial | Reschedule slot meeting type matches current customer meeting. Offer revalidation/expiry and permission-safe email/purpose mapping still open. |
| BK-06 | Implemented | Recognize actual GiST constraint name and legacy name. |
| BK-07 | Open | Pending meeting policy-edit reconciliation requires transactional decision and notifications. |
| HD-01 | Open / claim qualified | Owner fallback content predicate alone is not send authority: actual dispatcher checks handoff source, latest inbound, mode, takeover and automation revision. Test bypass before changing legitimate BOT fallback. |
| HD-02 | Partial | Appointment TEXT obeys customer service window; TEMPLATE still allowed. Explicit template conversion/fallback must be tested, not assumed. |
| HD-03 | Implemented | Retry exhaustion reconciles V2 obligations and notices in same failure transaction. |
| HD-04 | Open / claim qualified | Dispatcher already rechecks original mode/revision and frozen reply authorization; verify retry/takeover races and product UX before changing explicit owner control. |
| HD-05 | Open | OPEN-only lookup confirmed; support closed-thread approved utility reminders without bypassing consent, tenant/connection identity or retry safety. |
| HD-06 | Open | Resume writes legacy context; implement engine-aware reset and regression tests for V1 and V2. |

## Tests added (not executed)
- Three messages over four seconds group together under the new shared policy.
- Appointment text is denied outside the service window and template path remains permitted.
- Explicit before/after and afternoon baje preference tests.

## Release gates
1. Run formatting, lint, typecheck, unit, full PostgreSQL integration and e2e suites on this branch; fix failures without weakening safety assertions.
2. Implement and verify all remaining partial/open IDs; replay all ten acceptance scenarios from the supplied playbook and negative cases (owner takeover, privacy erasure, cross-tenant isolation, stale bookings, missing metering, worker crash).
3. Correlate sanitized production logs to confirm actual causes; test synthetic Meta adapter and authorized live WhatsApp on a non-production tenant, with provider costs and p50/p95 latency.
4. Resolve RapidRouter privacy approval; drain/reconcile old frozen plans and reads before rolling out changed revision/TTL format. No production deployment or merge until gates pass.

## Second pass — requested reliability fixes

| ID | Source disposition | Remaining verification or limitation |
| --- | --- | --- |
| V2-05 | Replaced blanket unknown-usage latch with persisted finite prompt/cost reservations. Concurrent unfinished rows are counted for 60 seconds. | Missing usage remains charged as a finite estimate for the daily window; legitimate exhausted quotas still deny calls. Migration and price assumptions require validation. |
| V2-04 | Three bounded retries (10/30/65 seconds) for rate limit, timeout, transport and abort; committed actions and staged envelopes cannot be replayed. Terminal deferral creates an idempotent owner task in the fenced transaction. | No invented customer acknowledgement; if no active owner exists, durable obligations remain and a warning is logged. Recovery after committed mutations remains open. |
| KM-01 | Full-contact watermark now uses only null or wildcard fields. Structured unaffected memory and prior calendar offers survive field erasure. | Raw dialogue, historical retrieval and unstructured objective text retain the conservative erasure boundary: erased provenance cannot reliably identify every occurrence of the removed fact. Full field-specific raw-text redaction remains open. |
| V2-08 | All explicitly offered slots must remain live; availability-only reads with no explicit offered slots retain exact-set verification. | Test final dispatch fence against concurrent bookings. |
| BK-01 | Approval atomically rejects overlapping pending meetings and records utility notices; new pending requests cannot overlap confirmed reservations. | Run PostgreSQL concurrency and delivery integration tests. |
| BK-02 | Kal/parso resolve to future dates in business timezone; missing AM/PM and conflicting dates still clarify. | Shared parser applies to both engines. Broader date ranges remain open. |
| BK-05 | Live revalidation of prior offers; registered contact email and uniquely cited verified requirement passed to booking when eligible. | No new arbitrary email extraction; email withheld after erasure, ambiguous or oversized purpose omitted. Verify recovery and stale-offer races. |
| HD-01/HD-04 | No unconditional fallback; direct handoff authorization checked; automated dispatch requires BOT except verified HUMAN_PENDING acknowledgement. | Integration takeover/retry races remain a release gate. |
| HD-05 | Latest customer conversation may be closed for approved utility reminders. | Meta template approval and tenant/connection consent checks remain in force. |
| KM-02 | Dedicated lead enable epoch with migration and database trigger; assistant edits no longer reset lead eligibility. | Run migration and enable/disable transition integration tests. |

Dedicated GitHub Actions run 46389173358 at commit 056b6116 passed the exact API typecheck command after formatting and dependency build. Unit tests reported 1125 passed and 4 failed, all legacy expectations for kal 3pm ambiguity. This follow-up uses genuinely unclear dates/missing meridiem and adds positive future-date coverage. Final tests and formatting remain to be verified. No production change or merge. Unlisted Open/Partial IDs in the original matrix remain unresolved.
