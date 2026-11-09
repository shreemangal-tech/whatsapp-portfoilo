# Permission and Plan Deep-Audit Remediation Report

Date: 2026-10-07
Branch: `codex/permission-plan-fixes`
Source assessment: `PERMISSION_PLAN_FIXES_DEEP_AUDIT_REPORT.md`

## Outcome

All 16 findings in the source assessment have a code-level remediation. The
authorization fixes are enforced at the API boundary and, where correctness
depends on locked data, inside the transaction. The Admin UI now mirrors the
server capabilities without becoming an authorization boundary.

No production database, subscription, plan assignment, or clinic record was
modified. No migration was required.

The affected packages pass lint, TypeScript, unit/component tests, and
production builds. The PostgreSQL-backed permission audit could not be rerun on
this host because Docker Desktop did not expose its Linux engine pipe and no
local PostgreSQL test service was available. This is recorded as an open
verification item rather than being represented as a pass.

## Remediation by finding

| Finding                                                               | Resolution                                                                                                                                                                                                                                                                             | Primary enforcement                                                       |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1. Doctor creation bypassed `SCHEDULE_WRITE`                          | `scheduleMode` on doctor creation is conditionally protected by `SCHEDULE_WRITE`. Omitting the field remains safe and uses the server default.                                                                                                                                         | `DoctorsController`, body-permission guard                                |
| 2. Doctor creation assigned services without permission/plan          | `serviceIds` is conditionally protected by `SERVICE_WRITE`; the entitlement guard now derives the corresponding `services` feature from body-permission metadata.                                                                                                                      | `DoctorsController`, `FeatureEntitlementGuard`                            |
| 3. Doctor-service endpoints had asymmetric authority                  | Both replacement routes require both `DOCTOR_WRITE` and `SERVICE_WRITE`, which also requires both `doctor_availability` and `services`.                                                                                                                                                | Doctors and Services controllers                                          |
| 4. Runtime plan dependencies could be bypassed                        | Effective entitlements now remove configured features whose transitive dependencies are absent. Legacy or directly inserted inconsistent plans remain visible to Platform Owners but do not grant unusable runtime capabilities.                                                       | `EntitlementService`                                                      |
| 5. Schedule replacement changed doctor mode with schedule-only access | Supplying `scheduleMode` requires `DOCTOR_WRITE`. An omitted mode is preserved under the doctor row lock instead of defaulting to `CUSTOM`.                                                                                                                                            | `SchedulesController`, `SchedulesService`                                 |
| 6. Token booking bypassed `APPOINTMENT_WRITE`                         | Staff token booking now requires both `TOKEN_QUEUE_WRITE` and `APPOINTMENT_WRITE`.                                                                                                                                                                                                     | `TokenQueueController`                                                    |
| 7. Body permissions were ignored by plan enforcement                  | The entitlement guard evaluates only body-permission fields actually present in the request and maps them to required plan features.                                                                                                                                                   | `FeatureEntitlementGuard`                                                 |
| 8. Doctors could not transition their own scheduled appointments      | Added `POST /api/v1/doctor/me/appointments/:id/transition` for `COMPLETED` and `NO_SHOW`. The appointment is locked and its `doctorId` is compared with the server-resolved Doctor identity before mutation. The Doctor UI exposes these actions for confirmed time-slot appointments. | Doctor self controller, appointment transaction service, Doctor workspace |
| 9. Doctor self-service could change `scheduleMode`                    | Doctor self-service uses a DTO that rejects `scheduleMode`; the service preserves the locked current mode while replacing hours and breaks.                                                                                                                                            | Doctor self DTO/controller, `SchedulesService`                            |
| 10. Subscription downgrades ignored active staff usage                | A plan/override change that lowers an effective doctor or receptionist limit below active usage fails with `SUBSCRIPTION_STAFF_LIMIT_BELOW_ACTIVE_COUNT`. Unrelated lifecycle/date changes are not blocked merely because an existing subscription is already over limit.              | `SubscriptionService`                                                     |
| 11. Reminder replay omitted `reminders` entitlement                   | Reminder replay explicitly requires `reminders` in addition to the `whatsapp` feature derived from `WHATSAPP_MANAGE`.                                                                                                                                                                  | `OperationsController`                                                    |
| 12. Add Doctor exposed unauthorized controls                          | The drawer receives independent service/schedule capabilities, omits forbidden sections and secondary reads, and does not send protected fields when authority is absent.                                                                                                              | Admin Doctor workspace/drawer                                             |
| 13. Doctor workspace failed open on missing features                  | The default is a stable empty feature set. The workspace performs no profile request and shows an unavailable state when `doctor_availability` is absent.                                                                                                                              | Admin Doctor self workspace                                               |
| 14. `AUDIT_READ`, `reports`, and `advanced_reports` were dead         | Added tenant-scoped audit report APIs. Basic audit metadata requires `AUDIT_READ`/`reports`; change-detail export additionally requires `advanced_reports`. Responses use typed contracts and stable `(createdAt, id)` pagination.                                                     | Reports module and contracts                                              |
| 15. Doctor profile lacked a feature check                             | `GET /api/v1/doctor/me` now requires `doctor_availability`.                                                                                                                                                                                                                            | `DoctorSelfController`                                                    |
| 16. Feature errors preceded permission errors                         | `PermissionsGuard` now executes before `FeatureEntitlementGuard`, preventing unauthorized users from learning plan-tier details.                                                                                                                                                       | `RequireClinicPermissions` guard order                                    |

## Security and tenancy details

- Conditional field checks use property presence, so falsy values and empty
  arrays cannot evade permission or entitlement enforcement.
- Doctor appointment transitions do not accept a Doctor ID. The active Doctor
  link is derived from the authenticated clinic membership on every request.
- Appointment ownership is checked after acquiring the appointment lock in the
  same transaction used for the state change.
- Audit-report queries always include the server-resolved `clinicId`; cursors
  are also resolved inside that clinic. A cursor from another tenant returns no
  data.
- Basic reports omit before/after JSON. Those change details are exposed only
  by the advanced-report endpoint.
- Schedule-only staff can replace hours and breaks while leaving the Doctor's
  mode unchanged. A mode change requires the separate Doctor permission.
- Plan dependency enforcement is fail-closed at runtime and does not silently
  rewrite purchased plan definitions or subscription assignments.

## API and contract changes

New endpoints:

- `POST /api/v1/doctor/me/appointments/:id/transition`
  - body: `{ "status": "COMPLETED" | "NO_SHOW" }`
  - Doctor context and `appointments` entitlement required
- `GET /api/v1/reports/audit`
  - `AUDIT_READ` and `reports` required
  - optional `cursor`, `limit`, `action`, and `entityType`
- `GET /api/v1/reports/audit/export`
  - `AUDIT_READ`, `reports`, and `advanced_reports` required
  - includes before/after change values

New stable error:

- `SUBSCRIPTION_STAFF_LIMIT_BELOW_ACTIVE_COUNT` (`409`), with active counts and
  proposed effective limits in `details`.

New shared contracts:

- `AuditLogSummary`
- `AuditLogDetail`
- `AuditLogList`
- `AuditLogExport`

## Test coverage added or updated

- Conditional body permission-to-feature mapping.
- Runtime removal of invalid transitive plan grants.
- Subscription downgrade rejection before persistence.
- Doctor creation schedule/service field boundaries.
- Symmetric doctor-service replacement authority.
- Token booking's independent appointment permission.
- Schedule mode preservation for schedule-only staff.
- Doctor self schedule payload rejection and mode preservation.
- Locked Doctor ownership for appointment completion/no-show.
- Tenant-scoped basic and advanced audit-report queries.
- Add Doctor UI omission of unauthorized service/schedule controls.
- Doctor UI fail-closed behavior when plan features are omitted.

## Verification evidence

Passed:

- contracts unit: 19 files, 83 tests
- API unit: 38 files, 150 tests
- Admin unit/component: 45 files, 174 tests
- contracts lint and build
- API lint, typecheck, and production build
- Admin lint, typecheck, and production build
- `git diff --check`

Not completed on this host:

- PostgreSQL permission-audit integration configuration
- broader Redis-backed integration suite
- browser E2E

Attempted command:

```powershell
pnpm --filter @clinic/api exec vitest run --config vitest.permission-audit.config.ts
```

The repository correctly refused to run against the non-test database URL.
Docker Desktop was then launched, but `dockerDesktopLinuxEngine` never became
available and port 5432 had no listener. The integration suite must be rerun
against a disposable database whose name ends in `_test`; no guard was bypassed.

## Remaining release gate

Before merge or deployment, start the repository's disposable PostgreSQL
environment, apply the complete migration chain, and rerun the dedicated
permission-audit configuration. Then run the standard integration and browser
E2E gates required by `AGENTS.md`. No live plan, clinic, or staff mutation is
needed for that verification.
