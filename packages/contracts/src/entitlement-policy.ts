import {
  planFeatureKeyValues,
  type PlanEntitlement,
  type PlanFeatureKey,
  type SubscriptionStatus,
} from './plans.js';
import { requiredPlanFeatures } from './plan-dependencies.js';
import type { ClinicPermission } from './tenancy.js';

const permissionFeatures: Readonly<
  Partial<Record<ClinicPermission, PlanFeatureKey>>
> = {
  TEAM_MANAGE: 'staff_management',
  STAFF_PERMISSIONS_MANAGE: 'staff_custom_permissions',
  WHATSAPP_MANAGE: 'whatsapp',
  DOCTOR_READ: 'doctor_availability',
  DOCTOR_WRITE: 'doctor_availability',
  SERVICE_READ: 'services',
  SERVICE_WRITE: 'services',
  SCHEDULE_READ: 'doctor_availability',
  SCHEDULE_WRITE: 'doctor_availability',
  APPOINTMENT_READ: 'appointments',
  APPOINTMENT_WRITE: 'appointments',
  TOKEN_QUEUE_READ: 'token_queue',
  TOKEN_QUEUE_WRITE: 'token_queue',
  PATIENT_READ: 'patients',
  PATIENT_WRITE: 'patients',
  CONVERSATION_READ: 'whatsapp',
  CONVERSATION_WRITE: 'whatsapp',
  DASHBOARD_READ: 'analytics',
  AUDIT_READ: 'reports',
};
export function featuresForPermissions(
  permissions: readonly ClinicPermission[],
): PlanFeatureKey[] {
  return [
    ...new Set(
      permissions.flatMap((permission) =>
        permissionFeatures[permission] === undefined
          ? []
          : [permissionFeatures[permission]],
      ),
    ),
  ];
}
export function effectivePlanFeatures(
  configured: readonly string[],
): PlanFeatureKey[] {
  const grants = new Set(configured);
  return planFeatureKeyValues.filter(
    (feature) =>
      grants.has(feature) &&
      requiredPlanFeatures([feature]).every((required) => grants.has(required)),
  );
}
export type EntitlementDenial =
  | {
      code: 'CLINIC_SUBSCRIPTION_INACTIVE';
      status: SubscriptionStatus | 'EXPIRED' | 'NOT_STARTED' | 'UNASSIGNED';
    }
  | { code: 'PLAN_FEATURE_NOT_AVAILABLE'; feature: PlanFeatureKey };
export function entitlementDenial(
  entitlement: PlanEntitlement,
  required: readonly PlanFeatureKey[],
  now = Date.now(),
): EntitlementDenial | null {
  if (entitlement.source === 'UNASSIGNED')
    return { code: 'CLINIC_SUBSCRIPTION_INACTIVE', status: 'UNASSIGNED' };
  if (
    entitlement.subscriptionStatus === 'SUSPENDED' ||
    entitlement.subscriptionStatus === 'CANCELLED'
  )
    return {
      code: 'CLINIC_SUBSCRIPTION_INACTIVE',
      status: entitlement.subscriptionStatus,
    };
  if (
    entitlement.subscriptionStartsAt !== null &&
    now < Date.parse(entitlement.subscriptionStartsAt)
  )
    return { code: 'CLINIC_SUBSCRIPTION_INACTIVE', status: 'NOT_STARTED' };
  if (
    entitlement.subscriptionEndsAt !== null &&
    now >= Date.parse(entitlement.subscriptionEndsAt)
  )
    return { code: 'CLINIC_SUBSCRIPTION_INACTIVE', status: 'EXPIRED' };
  const missing = required.find(
    (feature) => !entitlement.features.includes(feature),
  );
  return missing === undefined
    ? null
    : { code: 'PLAN_FEATURE_NOT_AVAILABLE', feature: missing };
}
