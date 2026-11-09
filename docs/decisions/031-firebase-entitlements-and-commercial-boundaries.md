# ADR 031 — Firebase entitlements and commercial boundaries

Status: local implementation; cloud and full product acceptance pending.

Share the existing permission-to-feature map, dependency filtering and subscription
lifecycle decision through contracts. The PostgreSQL service keeps its data adapter
and stable errors; Firebase uses the same pure policy. Restricted clinics with no
subscription receive no paid features. Explicit legacy mode is never inferred.
Archived commercial plans remain usable by existing valid subscriptions; they cannot
be newly assigned or edited. Staff permission grants never expand purchased features.

Native scoped authorization reads current user/session/membership/clinic plus any
required subscription and plan within the business commit. Platform Owners retain
the legacy server-authorized active clinic selection without fabricated staff rows.
Tenancy memberships/context preserve their existing contracts and clinic header.
Unknown or foreign clinic selection does not grant access.

Plans store a bounded feature array and current assignment count. Unique code claims,
plan edits/archival and subscription reassignment are atomically fenced. Reassigning
a clinic decrements the previous current-assignment count and increments the target;
assigned/archived versions cannot change commercial terms in place. Subscription
limits use actual active doctor/member counts; lowered limits cannot fall below
existing active usage. No doctor, staff member or plan is seeded or fabricated.

Extend ADR026 with a gated aggregate count. The gate must have been read and must be
written by every transaction mutating the query domain. Its version fences aggregate
changes without adding every counted document to the 450-document read budget.
All doctor/member writers must update their clinic gate. Missing gate mutation
rejects commit. Read-only projections may count without mutation. Real-cloud count
semantics, contention and cost still require staging verification.

Subscription changes atomically queue a reconciliation intent. A bounded worker
fences current entitlement and clinic state, fails only queued unsent BOT messages,
and cancels scheduled reminders. Staff messages and already-committed messages are
preserved. Firestore write events and a periodic sweep recover partial batches.
Future outbound/reminder workers must also recheck entitlement immediately before
their external effect; reconciliation does not replace that authorization boundary.
New collection writers must follow the same clinic/query gate protocol.

Domain integration runs against Auth/Firestore only with explicit worker invocation,
so automatic consumers cannot race injected test providers. A separate full Functions
emulator smoke verifies exported runtime routes. Hosted CI and real worker delivery,
complete staff/appointment/messaging modules and cloud deployment remain pending.
