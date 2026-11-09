# Record deletion and restoration

Clinic endpoints use authenticated membership scope through `X-Clinic-Id`;
query-string clinic IDs cannot change that scope. Platform endpoints require
Platform Owner access and an explicit `clinicId` for patient, doctor, service
and staff operations. Clinic and plan platform operations are global.

`resource` is one of `patients`, `doctors`, `services`, `staff`, `clinics`, `plans`.

| Method | Clinic route                                                  | Result                                                                                             |
| ------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/record-deletion/:resource?archived=true&after=:uuid` | Up to 250 `{id,name,archived}` records ordered by ID; use the last ID as `after` for the next page |
| GET    | `/api/v1/record-deletion/:resource/:id/preview`               | Name, archived flag, related-record counts, blockers and `permanentAllowed`                        |
| POST   | `/api/v1/record-deletion/:resource/:id/archive`               | Reversible removal                                                                                 |
| POST   | `/api/v1/record-deletion/:resource/:id/restore`               | Restore using existing domain capacity rules                                                       |

Clinic routes allow only patients (`PATIENT_WRITE`), doctors (`DOCTOR_WRITE`),
services (`SERVICE_WRITE`) and staff (`TEAM_MANAGE`). Current records are listed
with `archived=false`, which is the default. There is no clinic permanent-delete
route. All IDs and pagination parameters are validated UUIDs.

The same operations exist under `/api/v1/platform/record-deletion`. For example:
`/api/v1/platform/record-deletion/patients/:id/preview?clinicId=:uuid`.

Only the platform namespace exposes
`POST /api/v1/platform/record-deletion/:resource/:id/permanent`:

```json
{
  "password": "the currently authenticated owner's current password",
  "confirmation": "DELETE PERMANENTLY"
}
```

The password is never trimmed, logged or stored in audit data. Verification uses
the current persisted account, including active status, platform role and the
mandatory password-change flag. The endpoint permits five attempts per minute
through the existing server throttler. Wrong passwords return 403
`DELETION_PASSWORD_INVALID` without triggering an access-token refresh/replay.

Permanent removal requires prior archival. Related records are rechecked inside
a locked serializable transaction. Responses are `{id,resource,operation}`,
where operation is `archive`, `restore` or `permanent`. Stable errors include
`DELETION_RECORD_NOT_FOUND` (404), `DELETION_BLOCKED` (409, with blockers),
`DELETION_CONFIRMATION_REQUIRED` (400), and `DELETION_RETRY_REQUIRED` (409 when
related records change concurrently). DTO validation can also reject malformed
requests before they reach the service.

See [the module audit](../RECORD_DELETION_AUDIT_2026-10-11.md) and
[ADR 023](../decisions/023-record-deletion-and-password-confirmation.md).
