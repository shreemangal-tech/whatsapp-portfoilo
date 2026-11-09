# Native clinic audit reports

Firebase implements the retained tenant routes:

- `GET /api/v1/reports/audit`
- `GET /api/v1/reports/audit/export`

Both require current `AUDIT_READ` permission and the `reports` feature. Exports
also require `advanced_reports`. Access and plan state are checked again after
loading the page, including empty cursor pages. Clinic access comes from the
authenticated membership; a header or cursor grants no access to another clinic.

Filters match action and entityType exactly. The default limit is 50 and maximum 100. Queries order by createdAt and persisted source ID descending, reading only
the selected page. A full page returns its last UUID cursor, matching retained
SQL behavior even when the following page is empty. Missing/foreign cursors return
an empty page. Three composite indexes support the filtered combinations; the
unfiltered query uses the automatic timestamp index.

Summary responses contain metadata only. Export responses adapt actual native
before/after, metadata-only or operational event payloads, redacting credential
keys recursively. Actor type is preserved where stored, otherwise inferred from
an existing actor UUID. When the original request identifier is unavailable,
`native-audit:<source ID>` identifies the stored audit event without inventing an
HTTP request. Opaque non-UUID entity IDs use nullable public entityId and remain
available as sourceEntityId in exports. Conflicting stored clinic ownership fails
closed with `AUDIT_DATA_INVALID`.

Older Inbox auto IDs are reversibly encoded in a reserved UUIDv8 namespace, so
existing immutable records support the retained UUID cursor schema without
rewrites, migrations, lookup writes or history scans. Other UUID audit IDs stay
unchanged. New Inbox audits use UUIDv4. The reserved UUIDv8 namespace is for the
legacy adapter only; source audit writers must not generate UUIDv8 IDs. Equal
timestamps use source-ID order, including mixed legacy and UUID histories.

Native reports/Inbox integration passes 22/22 (27.63s), including all eight report
cases. Tests cover real patient/connection/Inbox writers, legacy mixed-ID
pagination, full/foreign cursor pages, tenant isolation, grant revocation during
reads, current basic/advanced plan assignment, nested redaction and HTTP filters.
The initial plan-change fixture was corrected to use assigned plan versions;
assigned plans remain immutable. Native units pass 80/80, including nine audit
compatibility/privacy cases; shared contract units pass 124/124.

Retained SQL permission/report integration passes 5/5 (5.91s), using the dedicated
permission test configuration, after 32 fresh migrations. Its disposable Docker
project was removed. PostgreSQL implementation and existing data are unchanged.
Workspace unit tasks 17/17, lint 20/20, typecheck 24/24, build 12/12 and parity
guard 6/6 pass. Exported Functions runtime verifies summary/export against actual
patient history and passes prior journeys with live providers disabled. The local
runtime uses Node26. OpenAPI derives query schemas from input so defaulted limits
remain optional; all 147 prior operations are preserved.

See ADR074 and [current API comparison](CURRENT_API_PARITY.md). Cloud index,
IAM/cost/Node24 and browser acceptance remain commissioning gates.
