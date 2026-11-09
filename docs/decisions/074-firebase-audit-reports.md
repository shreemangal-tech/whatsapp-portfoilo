# ADR 074 — Native tenant audit reports

Status: accepted and locally verified.

Implement retained audit summary/export contracts over real clinic `auditLogs`,
with AUDIT_READ/reports access and additional advanced_reports export entitlement.
Keep strict filters, a 50-row default/100-row maximum, newest-first ordering and
the retained cursor-on-full-page behavior. Authorize again after loading data.

Existing native events have optional actor/request metadata, before/after or
metadata-only payloads, and occasional opaque entity identifiers. Preserve their
actual facts: infer USER only from an existing actor UUID, otherwise SYSTEM when
actor type is absent; use `native-audit:<source ID>` for missing request correlation
without claiming it is the original HTTP request. Non-UUID entity references use
the nullable public entityId and remain available as sourceEntityId in exports.
Reject conflicting clinic ownership. Redact credential fields recursively before
export, and exclude change payloads entirely from metadata-only summaries.

Older Inbox events use 20-character Firestore auto IDs. Encode those reversibly
in a reserved UUIDv8 namespace so retained UUID cursors work without moving or
duplicating immutable audit history, lookup writes or full-history scans. Native
UUID audit IDs otherwise remain unchanged; new Inbox writes use UUIDv4. Pagination
ties use persisted source document IDs, preserving deterministic source order.
UUIDv8 is reserved for this legacy adapter and must not be used by audit writers.

Queries read at most the requested page. The four action/entity filter combinations
use three composite indexes and the automatic timestamp index. No projection
workers, counters or historical data migrations are needed.
Test current writer formats, legacy cursor round trips, secrets, tenancy, RBAC,
plan changes, filtering/ties and HTTP/exported runtime. PostgreSQL remains intact;
cloud index/IAM/cost/Node24 and browser acceptance remain release gates.

Verification: native reports/Inbox integration 22/22; SQL permission/report
integration 5/5 after 32 fresh migrations; native units 80, contracts 124;
workspace unit tasks 17/17, lint 20/20, typecheck 24/24, build 12/12 and parity
guard 6/6 pass. Exported Functions runtime verifies summary/export against actual
patient history and prior journeys with providers disabled. Local Node26 is
verified; deployed Node24 remains pending. OpenAPI now derives query schemas from
input, preserving optional defaulted limits, and all 147 prior operations remain.
