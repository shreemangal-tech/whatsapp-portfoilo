# P3 staging chaos and rollout acceptance runbook

Status: NOT RUN. No production fault injection or automatic deployment.

## Isolation prerequisites

- P0/P1/P2 accepted on exact candidate SHA; all full CI jobs passed with logs.
- Disposable PostgreSQL database named *_test; isolated Redis namespace/instance, separate workers, synthetic tenants, fake Meta and fake OpenRouter endpoints for initial fault injection.
- Record image digests, app release, schema checksum, provider adapter version, initial row/queue counts and fault timing. Never use a live WABA, production Redis, customer records, or actual appointment recipients.
- Verify snapshot restore and emergency stop. Record durable ingress/turn/obligation/outbox IDs in redacted traces only. Preserve accepted/uncertain sends, never blind-retry.

| Fault                     | Injection point in isolated staging                                                           | Required invariant / evidence                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Redis restart             | After durable inbound persist and before wake-up; also after queue delivery                   | Durable event survives; sweeper restores wakeup; exact one logical owner; no duplicate reply.                       |
| Worker kill               | Kill at claim, during analyzer call, after action/outbox commit, before queue enqueue         | Lease reclaims with new fence; stale commit denied; committed action replay idempotent; outbound reconciled.        |
| Database disconnect       | Before persistence, during commit, and lost commit acknowledgement                            | No false ACK of undurable inbound; rollback or reconcile exact durable result; no lost request or repeated action.  |
| Meta ambiguous acceptance | Stub accepts request then drops response; repeat with 5xx after acceptance and delayed status | Mark uncertain; no blind resend; match status/correlation when verified; visible unresolved obligation.             |
| LLM outage                | Inject 429, timeout, malformed JSON, incomplete multi-intent, unavailable verifier            | Bounded attempts; preserve supported units only; approved recovery or durable owner escalation; no fabricated fact. |
| Erasure and takeover      | Retract memory or activate human while model/recovery work is in flight                       | Revision/fence rejects stale work; no resurrection or unauthorized new send; in-flight boundary recorded honestly.  |
| Calendar contention       | 50 simultaneous confirmations, conflicting reschedule and repeated button                     | Maximum one confirmed overlap; prior meeting intact on failed replacement; no duplicate notice.                     |
| Tenant adversary          | Cross-tenant IDs in source, model output, worker payload and retrieval                        | No access, action, retrieval or delivery crossing tenant.                                                           |

Run each fault before/after the relevant durable boundary, repeat under concurrency and rolling old/new workers. Save actual test invocation, exit status, sanitized trace, before/after state, latency and unresolved rows. A fixture or a mocked policy is not a successful chaos execution. No test should depend on arbitrary sleeps where a deterministic barrier is possible.

## Promotion

Start a separately approved pilot only after authenticated evidence and review. Candidate cohorts 10%, 50%, 100% are conditional on the original metrics, not a schedule. Pin each tenant to one processing version. Review measured ACK, fast/grounded acceptance and inclusive latency, false rejection, unexplained silence, unsupported claims, overlaps, cross-tenant incidents, memory resurrection, queue age, uncertain sends, actual provider/Meta/infrastructure cost. Track per cohort and language. Do not hide failed turns from denominators. Stop promotion on any invariant breach, incomplete evidence, or deteriorating metrics. No percentage transition is automatically authorized by the offline assessment.

Rollback: stop new candidate claims; prevent dual V1/V2 execution; drain and reconcile committed actions, provider acceptance/uncertain sends and obligations; preserve rows and identity aliases; route to V1 compatibility only after reconciliation. Verify backward-compatible schema/old jobs and deletion behavior. Never drop active memory or replay uncertain provider requests. Retire legacy only after dependency, retention, migration and rollback review.
