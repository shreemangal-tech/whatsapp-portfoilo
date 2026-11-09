# Comprehensive Permission, Authorization, and Plan Feature Entitlement Audit Report

**Branch**: `codex/permission-plan-fixes`
**Commit Reference**: `67dc69c` ("fix permissions and plan feature dependencies")
**Target Codebase**: `apps/api`, `apps/admin`, `packages/contracts`, `packages/database`
**Date**: October 7, 2026

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Guard Pipeline & Authorization Topology](#2-guard-pipeline--authorization-topology)
3. [High-Severity Vulnerabilities & Loopholes](#3-high-severity-vulnerabilities--loopholes)
   - [Vuln 1: Doctor Creation Bypasses SCHEDULE_WRITE Permission](#vuln-1-doctor-creation-bypasses-schedule_write-permission)
   - [Vuln 2: Doctor Creation Allows Unchecked Service Assignment & Plan Bypass](#vuln-2-doctor-creation-allows-unchecked-service-assignment--plan-bypass)
   - [Vuln 3: Cross-Resource Permission & Plan Asymmetry in Doctor-Service Linkage](#vuln-3-cross-resource-permission--plan-asymmetry-in-doctor-service-linkage)
   - [Vuln 4: Runtime Plan Dependency Bypass in Appointment Booking](#vuln-4-runtime-plan-dependency-bypass-in-appointment-booking)
   - [Vuln 5: Schedule Replacement Directly Mutates Doctor Core Records Without DOCTOR_WRITE](#vuln-5-schedule-replacement-directly-mutates-doctor-core-records-without-doctor_write)
   - [Vuln 6: Token Queue Bookings Insert Confirmed Appointments Without APPOINTMENT_WRITE](#vuln-6-token-queue-bookings-insert-confirmed-appointments-without-appointment_write)
4. [Medium-Severity Authorization & Workflow Flaws](#4-medium-severity-authorization--workflow-flaws)
   - [Issue 7: FeatureEntitlementGuard Ignores RequireBodyPermissions](#issue-7-featureentitlementguard-ignores-requirebodypermissions)
   - [Issue 8: Doctor Self-Service Inability to Manage Time-Slot Appointments](#issue-8-doctor-self-service-inability-to-manage-time-slot-appointments)
   - [Issue 9: Doctor Self-Service Can Unilaterally Toggle scheduleMode](#issue-9-doctor-self-service-can-unilaterally-toggle-schedulemode)
   - [Issue 10: Plan Downgrades Do Not Validate Existing Staff Limits](#issue-10-plan-downgrades-do-not-validate-existing-staff-limits)
   - [Issue 11: Reminder Replay Lacks reminders Plan Feature Check](#issue-11-reminder-replay-lacks-reminders-plan-feature-check)
   - [Issue 12: Admin Frontend AddDoctorDrawer Exposes Unchecked Controls](#issue-12-admin-frontend-adddoctordrawer-exposes-unchecked-controls)
   - [Issue 13: DoctorSelfWorkspace Uses Overly Permissive Plan Feature Fallback](#issue-13-doctorselfworkspace-uses-overly-permissive-plan-feature-fallback)
5. [Inconsistencies & Low-Severity Findings](#5-inconsistencies--low-severity-findings)
   - [Issue 14: Dead Permission AUDIT_READ & Unenforced Plan Feature reports](#issue-14-dead-permission-audit_read--unenforced-plan-feature-reports)
   - [Issue 15: Root GET /v1/doctor/me Lacks Feature Entitlement Check](#issue-15-root-get-v1doctorme-lacks-feature-entitlement-check)
   - [Issue 16: Guard Execution Order Inverts Error Response Precedence](#issue-16-guard-execution-order-inverts-error-response-precedence)
6. [Prioritized Remediation Roadmap](#6-prioritized-remediation-roadmap)
7. [Verification Commands & Suites](#7-verification-commands--suites)

---

## 1. Executive Summary

An exhaustive audit of all 28 API controllers, NestJS guard pipelines, Prisma schema models, and frontend admin workspaces was executed on branch `codex/permission-plan-fixes`.

The audit verified authorization integrity across RBAC rules, multi-tenant boundaries, doctor self-service boundaries, plan feature entitlements, and quota limits. The investigation identified:

- **6 High-Severity Vulnerabilities**: Exploitable permission bypasses and entitlement circumventions across doctor creation, service linking, appointment creation, schedule mutation, and queue allocations.
- **7 Medium-Severity Authorization Flaws**: Unchecked request body permissions, missing doctor self-service appointment transitions, plan quota enforcement gaps, and UI fail-open defaults.
- **3 Low-Severity / Inconsistency Findings**: Unused permissions, missing route-level plan guards, and error precedence inversions.

---

## 2. Guard Pipeline & Authorization Topology

### 2.1 Clinic-Scoped Endpoints

For clinic-scoped endpoints decorated with `@RequireClinicPermissions(...)` ([`apps/api/src/tenancy/required-permissions.decorator.ts`](apps/api/src/tenancy/required-permissions.decorator.ts#L26-L31)):

```
1. AccessTokenGuard        -> Validates JWT and active user status
2. ClinicContextGuard      -> Resolves X-Clinic-Id, membership, staff overrides; attaches clinicContext
3. FeatureEntitlementGuard -> Asserts active plan features via featuresForPermissions()
4. PermissionsGuard        -> Evaluates REQUIRED_PERMISSIONS and REQUIRED_BODY_PERMISSIONS
```

### 2.2 Doctor Self-Service Endpoints

For doctor self-service endpoints decorated with `@RequireDoctorContext()` ([`apps/api/src/doctors/required-doctor-context.decorator.ts`](apps/api/src/doctors/required-doctor-context.decorator.ts#L8-L17)):

```
1. AccessTokenGuard
2. ClinicContextGuard
3. FeatureEntitlementGuard
4. DoctorContextGuard      -> Asserts role === 'DOCTOR' & active linked doctor record
                              (Note: PermissionsGuard is intentionally omitted)
```

---

## 3. High-Severity Vulnerabilities & Loopholes

### Vuln 1: Doctor Creation Bypasses `SCHEDULE_WRITE` Permission

- **Location**:
  - Controller: [`apps/api/src/doctors/doctors.controller.ts:46-55`](apps/api/src/doctors/doctors.controller.ts#L46-L55)
  - DTO: [`apps/api/src/doctors/dto/create-doctor.dto.ts:33-35`](apps/api/src/doctors/dto/create-doctor.dto.ts#L33-L35)
  - Service: [`apps/api/src/doctors/doctors.service.ts:461`](apps/api/src/doctors/doctors.service.ts#L461)
- **Problem**:
  On doctor update (`PATCH /v1/doctors/:id`), altering `scheduleMode` strictly requires `SCHEDULE_WRITE` via `@RequireBodyPermissions({ scheduleMode: 'SCHEDULE_WRITE' })`.
  However, `POST /v1/doctors` only requires `@RequireClinicPermissions('DOCTOR_WRITE')`. Its DTO (`CreateDoctorDto`) permits supplying `scheduleMode?: 'INHERIT_CLINIC' | 'CUSTOM'`.
- **Exploit & Impact**:
  A staff member granted `DOCTOR_WRITE` but explicitly denied `SCHEDULE_WRITE` can create doctors with `scheduleMode: 'CUSTOM'`, bypassing clinic schedule management governance.
- **Recommended Fix**:
  Add `@RequireBodyPermissions({ scheduleMode: 'SCHEDULE_WRITE' })` to `POST /v1/doctors`, or enforce `scheduleMode = 'INHERIT_CLINIC'` if the actor lacks `SCHEDULE_WRITE`.

---

### Vuln 2: Doctor Creation Allows Unchecked Service Assignment & Plan Bypass

- **Location**:
  - DTO: [`apps/api/src/doctors/dto/create-doctor.dto.ts:61-65`](apps/api/src/doctors/dto/create-doctor.dto.ts#L61-L65)
  - Service: [`apps/api/src/doctors/doctors.service.ts:124-129`](apps/api/src/doctors/doctors.service.ts#L124-L129)
  - Mutation Service: [`apps/api/src/catalog/doctor-service-mutation.service.ts:16-41`](apps/api/src/catalog/doctor-service-mutation.service.ts#L16-L41)
- **Problem**:
  `CreateDoctorDto` allows `serviceIds?: string[]`. When creating a doctor, `DoctorsService.create` delegates to `doctorServices.replaceForDoctor()`. This method validates that service IDs belong to the clinic, but fails to check:
  1. Whether the actor holds `SERVICE_WRITE` permission.
  2. Whether the clinic's plan includes the `services` feature entitlement.
- **Exploit & Impact**:
  - A user lacking `SERVICE_WRITE` can assign services to doctors during creation.
  - A clinic on a plan excluding the `services` feature can associate services with doctors.
- **Recommended Fix**:
  Add `@RequireBodyPermissions({ serviceIds: 'SERVICE_WRITE' })` and verify within `DoctorsService.create` that if `serviceIds` has items, the `services` plan feature is active.

---

### Vuln 3: Cross-Resource Permission & Plan Asymmetry in Doctor-Service Linkage

- **Location**:
  - [`apps/api/src/doctors/doctors.controller.ts:82-96`](apps/api/src/doctors/doctors.controller.ts#L82-L96) (`PUT /v1/doctors/:id/services`)
  - [`apps/api/src/services/services.controller.ts:69-85`](apps/api/src/services/services.controller.ts#L69-85) (`PUT /v1/services/:id/doctors`)
- **Problem**:
  Both endpoints modify identical junction records in the `doctor_services` table:
  - `PUT /v1/doctors/:id/services` requires `@RequireClinicPermissions('DOCTOR_WRITE')` (maps to feature `doctor_availability` only).
  - `PUT /v1/services/:id/doctors` requires `@RequireClinicPermissions('SERVICE_WRITE')` (maps to feature `services` only).
- **Exploit & Impact**:
  A staff member denied `SERVICE_WRITE` can bypass that restriction by updating doctor services via `/v1/doctors/:id/services`. Conversely, a staff member denied `DOCTOR_WRITE` can bypass it via `/v1/services/:id/doctors`.
- **Recommended Fix**:
  Require both permissions (`DOCTOR_WRITE` and `SERVICE_WRITE`) and check both plan features (`doctor_availability` and `services`) on both endpoints.

---

### Vuln 4: Runtime Plan Dependency Bypass in Appointment Booking

- **Location**:
  - Controller: [`apps/api/src/appointments/appointments.controller.ts:41-54`](apps/api/src/appointments/appointments.controller.ts#L41-L54)
  - Entitlement Service: [`apps/api/src/entitlements/entitlement.service.ts:75-80`](apps/api/src/entitlements/entitlement.service.ts#L75-L80)
  - Contract: [`packages/contracts/src/plan-dependencies.ts:3-11`](packages/contracts/src/plan-dependencies.ts#L3-L11)
- **Problem**:
  The system defines plan dependencies in `plan-dependencies.ts`: `appointments: ['doctor_availability', 'services', 'patients']`.
  However, dependency validation only executes when creating or modifying plans in `PlanService`. At runtime, `EntitlementService.hasActiveFeatures` only performs direct set-lookup against `entitlement.features` without transitive dependency resolution.
- **Exploit & Impact**:
  If a plan or clinic subscription is assigned `appointments` without its prerequisite features (via direct DB insertion, migration, or legacy state), booking appointments via `POST /v1/appointments` passes entitlement checks without active doctor availability or service modules.
- **Recommended Fix**:
  Enforce transitive dependency resolution in `EntitlementService.getEntitlement` or validate all prerequisite features before booking appointments.

---

### Vuln 5: Schedule Replacement Directly Mutates Doctor Core Records Without `DOCTOR_WRITE`

- **Location**:
  - Controller: [`apps/api/src/schedules/schedules.controller.ts:43-57`](apps/api/src/schedules/schedules.controller.ts#L43-57)
  - Service: [`apps/api/src/schedules/schedules.service.ts:72-75`](apps/api/src/schedules/schedules.service.ts#L72-L75)
- **Problem**:
  `PUT /v1/doctors/:doctorId/schedule` requires only `@RequireClinicPermissions('SCHEDULE_WRITE')`. However, inside `SchedulesService.replace`:
  ```ts
  await transaction.doctor.update({
    data: { scheduleMode: input.scheduleMode },
    where: { id: doctorId },
  });
  ```
- **Exploit & Impact**:
  A staff member who has `SCHEDULE_WRITE` but has been revoked from modifying doctor profiles (`DOCTOR_WRITE`) can directly mutate core records in the `doctors` table.
- **Recommended Fix**:
  Require `DOCTOR_WRITE` if `input.scheduleMode !== currentDoctor.scheduleMode`, or disallow altering `scheduleMode` inside schedule replacement unless `DOCTOR_WRITE` is held.

---

### Vuln 6: Token Queue Bookings Insert Confirmed Appointments Without `APPOINTMENT_WRITE`

- **Location**:
  - Controller: [`apps/api/src/token-queue/token-queue.controller.ts:58-67`](apps/api/src/token-queue/token-queue.controller.ts#L58-L67)
  - Service: [`apps/api/src/token-queue/token-queue.service.ts:403-416`](apps/api/src/token-queue/token-queue.service.ts#L403-L416)
- **Problem**:
  `POST /v1/token-queue/bookings` requires only `@RequireClinicPermissions('TOKEN_QUEUE_WRITE')`.
  Inside `TokenQueueService.allocate`, it calls:
  ```ts
  await this.appointments.createValidatedAppointmentInTransaction(transaction, clinicId, ...);
  ```
- **Exploit & Impact**:
  A user with `TOKEN_QUEUE_WRITE` whose `APPOINTMENT_WRITE` permission was revoked can still create and insert validated, confirmed appointments into the clinic's database.
- **Recommended Fix**:
  Require both `TOKEN_QUEUE_WRITE` and `APPOINTMENT_WRITE` on `POST /v1/token-queue/bookings`.

---

## 4. Medium-Severity Authorization & Workflow Flaws

### Issue 7: `FeatureEntitlementGuard` Ignores `RequireBodyPermissions`

- **Location**: [`apps/api/src/entitlements/feature-entitlement.guard.ts:20-35`](apps/api/src/entitlements/feature-entitlement.guard.ts#L20-L35)
- **Problem**:
  `FeatureEntitlementGuard` extracts `@RequireClinicFeatures` and `@RequireClinicPermissions`, but completely ignores `@RequireBodyPermissions`.
  If a field in the body is gated on a permission that maps to a specific plan feature, that plan feature is never verified.
- **Recommended Fix**:
  In `FeatureEntitlementGuard`, inspect `REQUIRED_BODY_PERMISSIONS`, check incoming request body keys, and map active body permissions to required plan features.

---

### Issue 8: Doctor Self-Service Inability to Manage Time-Slot Appointments

- **Location**:
  - [`apps/api/src/doctors/doctor-self.controller.ts:67-83`](apps/api/src/doctors/doctor-self.controller.ts#L67-L83)
  - [`apps/api/src/appointments/appointments.controller.ts:88-136`](apps/api/src/appointments/appointments.controller.ts#L88-L136)
  - [`apps/admin/components/doctor-self-workspace.tsx:380-447`](apps/admin/components/doctor-self-workspace.tsx#L380-L447)
- **Problem**:
  `DoctorSelfController` provides queue progression endpoints (`call-first`, `complete-next`, `no-show-next`), but has **no endpoints** for transitioning time-slot appointments (e.g., `in-consultation`, `complete`, `no-show`).
  In `AppointmentsController`, those endpoints require clinic-wide `APPOINTMENT_WRITE`. Because the `DOCTOR` role defaults to `['CLINIC_READ']`, doctors cannot mark their appointments as completed unless an administrator grants them clinic-wide `APPOINTMENT_WRITE` (which lets them edit every other doctor's appointments across the entire clinic).
- **Recommended Fix**:
  Add doctor-scoped transition endpoints under `/v1/doctor/me/appointments/:id/transition` that verify `appointment.doctorId === doctorContext.doctorId`.

---

### Issue 9: Doctor Self-Service Can Unilaterally Toggle `scheduleMode`

- **Location**:
  - [`apps/api/src/doctors/doctor-self.controller.ts:94-107`](apps/api/src/doctors/doctor-self.controller.ts#L94-L107)
  - [`apps/api/src/schedules/schedules.service.ts:72-75`](apps/api/src/schedules/schedules.service.ts#L72-L75)
- **Problem**:
  When a doctor calls `PUT /v1/doctor/me/schedule`, the DTO allows passing `scheduleMode`. This allows the doctor to unilaterally change their mode between `INHERIT_CLINIC` and `CUSTOM` without administrator approval.
- **Recommended Fix**:
  Disallow changing `scheduleMode` via `doctor-self`, or default to maintaining their existing `scheduleMode`.

---

### Issue 10: Plan Downgrades Do Not Validate Existing Staff Limits

- **Location**: [`apps/api/src/subscriptions/subscription.service.ts:147-225`](apps/api/src/subscriptions/subscription.service.ts#L147-L225)
- **Problem**:
  When updating a clinic subscription or lowering `doctorLimitOverride` / `receptionistLimitOverride`, `SubscriptionService.update` does not check whether the clinic's currently active doctors or receptionists exceed the new limits.
- **Recommended Fix**:
  Verify current active staff counts against new limits and return an error or warning requiring staff deactivation prior to downgrade.

---

### Issue 11: Reminder Replay Lacks `reminders` Plan Feature Check

- **Location**: [`apps/api/src/operations/operations.controller.ts:64-72`](apps/api/src/operations/operations.controller.ts#L64-L72)
- **Problem**:
  `POST /v1/operations/reminders/:id/replay` checks `@RequireClinicPermissions('WHATSAPP_MANAGE')` (which maps to feature `whatsapp`). However, `reminders` is a distinct plan feature. While background workers require `['whatsapp', 'reminders']`, the controller allows enqueuing replay jobs even if the clinic lacks `reminders`, triggering immediate worker failures.
- **Recommended Fix**:
  Add `@RequireClinicFeatures('reminders')` to `replayReminder`.

---

### Issue 12: Admin Frontend `AddDoctorDrawer` Exposes Unchecked Controls

- **Location**:
  - [`apps/admin/components/doctors-workspace.tsx:279-307`](apps/admin/components/doctors-workspace.tsx#L279-L307)
  - [`apps/admin/components/doctors/add-doctor-drawer.tsx:161-174`](apps/admin/components/doctors/add-doctor-drawer.tsx#L161-L174)
- **Problem**:
  `AddDoctorDrawer` is not passed permission flags for `canManageSchedule` or `canManageServices`. The UI always renders inputs for schedule mode selection and service assignments, exposing actions that the staff member may not have permission to execute.
- **Recommended Fix**:
  Pass permission flags to `AddDoctorDrawer` and hide or disable schedule mode and service assignment inputs accordingly.

---

### Issue 13: `DoctorSelfWorkspace` Uses Overly Permissive Plan Feature Fallback

- **Location**: [`apps/admin/components/doctor-self-workspace.tsx:48-59`](apps/admin/components/doctor-self-workspace.tsx#L48-L59)
- **Problem**:
  `DoctorSelfWorkspace` sets `planFeatures = DEFAULT_DOCTOR_PLAN_FEATURES` where `DEFAULT_DOCTOR_PLAN_FEATURES` includes `['appointments', 'token_queue', 'doctor_availability']`. If the caller omits `planFeatures`, the UI fails open rather than failing closed (`[]`).
- **Recommended Fix**:
  Default `planFeatures = []`.

---

## 5. Inconsistencies & Low-Severity Findings

### Issue 14: Dead Permission `AUDIT_READ` & Unenforced Plan Feature `reports`

- **Location**:
  - [`packages/contracts/src/tenancy.ts:34`](packages/contracts/src/tenancy.ts#L34)
  - [`apps/api/src/entitlements/permission-feature-map.ts:24`](apps/api/src/entitlements/permission-feature-map.ts#L24)
- **Problem**:
  `AUDIT_READ` is assigned to `OWNER`, grantable to staff, and mapped to plan feature `reports`. However, **no controller in `apps/api` uses `AUDIT_READ`**, and neither `reports` nor `advanced_reports` is checked by any endpoint.

### Issue 15: Root `GET /v1/doctor/me` Lacks Feature Entitlement Check

- **Location**: [`apps/api/src/doctors/doctor-self.controller.ts:58-65`](apps/api/src/doctors/doctor-self.controller.ts#L58-L65)
- **Problem**:
  While child endpoints under `/v1/doctor/me` (such as `/appointments`, `/schedule`, `/queue`) are decorated with explicit `@RequireClinicFeatures(...)`, the root profile lookup `GET /v1/doctor/me` lacks `@RequireClinicFeatures('doctor_availability')`. A doctor can resolve their doctor record even if the clinic's current subscription plan disables doctor availability.
- **Recommended Fix**:
  Add `@RequireClinicFeatures('doctor_availability')` to the `getMe` endpoint.

### Issue 16: Guard Execution Order Inverts Error Response Precedence

- **Location**: [`apps/api/src/tenancy/required-permissions.decorator.ts:26-31`](apps/api/src/tenancy/required-permissions.decorator.ts#L26-L31)
- **Problem**:
  In `@RequireClinicPermissions`, `FeatureEntitlementGuard` is registered before `PermissionsGuard`.
  If an unauthorized user attempts an operation on an endpoint where the clinic also lacks the plan feature, the API throws `PLAN_FEATURE_NOT_INCLUDED` instead of `FORBIDDEN` / `PERMISSION_DENIED`. This leaks tenant feature tier information to unauthorized actors before validating their credentials.
- **Recommended Fix**:
  Register `PermissionsGuard` before `FeatureEntitlementGuard` in `required-permissions.decorator.ts`.

---

## 6. Prioritized Remediation Roadmap

### Phase 1: High-Severity API Boundary Hardening

1. In `apps/api/src/doctors/doctors.controller.ts`:
   - Decorate `POST /v1/doctors` with `@RequireBodyPermissions({ scheduleMode: 'SCHEDULE_WRITE' })`.
   - In `DoctorsService.create`, verify `SERVICE_WRITE` and plan feature `services` if `input.serviceIds` has elements.
2. In `apps/api/src/doctors/doctors.controller.ts` & `apps/api/src/services/services.controller.ts`:
   - Align doctor-service association endpoints to verify both `DOCTOR_WRITE` and `SERVICE_WRITE` as well as their corresponding plan features.
3. In `apps/api/src/token-queue/token-queue.controller.ts`:
   - Enforce `APPOINTMENT_WRITE` along with `TOKEN_QUEUE_WRITE` on `POST /v1/token-queue/bookings`.
4. In `apps/api/src/schedules/schedules.service.ts`:
   - Prevent schedule replacement from mutating `doctor.scheduleMode` unless the actor holds `DOCTOR_WRITE`.

### Phase 2: Entitlement & Guard Pipeline Hardening

1. Update `FeatureEntitlementGuard` (`apps/api/src/entitlements/feature-entitlement.guard.ts`):
   - Evaluate `@RequireBodyPermissions` and assert matching plan features.
2. Update `required-permissions.decorator.ts`:
   - Execute `PermissionsGuard` before `FeatureEntitlementGuard`.
3. Update `apps/api/src/operations/operations.controller.ts`:
   - Add `@RequireClinicFeatures('reminders')` to `POST /v1/operations/reminders/:id/replay`.

### Phase 3: Doctor Self-Service & UI Safeguards

1. In `apps/api/src/doctors/doctor-self.controller.ts`:
   - Implement doctor-scoped appointment transition endpoints `/v1/doctor/me/appointments/:id/transition` to enable doctors to advance time-slot appointments safely without requiring clinic-wide `APPOINTMENT_WRITE`.
   - Prevent doctors from altering `scheduleMode` in `PUT /v1/doctor/me/schedule`.
2. In `apps/admin/components/doctor-self-workspace.tsx`:
   - Change `planFeatures` fallback from permissive to fail-closed (`[]`).
3. In `apps/admin/components/doctors/add-doctor-drawer.tsx`:
   - Conditionally gate schedule and service inputs based on staff permissions.

---

## 7. Verification Commands & Suites

```powershell
# Run contracts test suite
pnpm --filter @clinic/contracts test

# Run permissions and entitlement guards unit tests
pnpm --filter @clinic/api exec vitest run src/tenancy/permissions.guard.spec.ts src/entitlements/feature-entitlement.guard.spec.ts

# Run full permission audit suite with disposable database
pnpm --filter @clinic/api exec vitest run --config vitest.permission-audit.config.ts
```
