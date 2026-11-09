import { planFeatureKeyValues, type PlanFeatureKey } from './plans.js';

const dependencies: Partial<Record<PlanFeatureKey, readonly PlanFeatureKey[]>> =
  {
    appointments: ['doctor_availability', 'services', 'patients'],
    token_queue: ['appointments'],
    staff_custom_permissions: ['staff_management'],
    reminders: ['appointments', 'whatsapp'],
    automation: ['whatsapp'],
    advanced_reports: ['reports'],
  };

/** Required capabilities are proposed explicitly; this never changes saved grants. */
export function requiredPlanFeatures(
  features: readonly PlanFeatureKey[],
): PlanFeatureKey[] {
  const result = new Set(features);
  for (const feature of result) {
    for (const dependency of dependencies[feature] ?? [])
      result.add(dependency);
  }
  return planFeatureKeyValues.filter((feature) => result.has(feature));
}

export function missingPlanFeatures(
  features: readonly PlanFeatureKey[],
): PlanFeatureKey[] {
  return requiredPlanFeatures(features).filter(
    (feature) => !features.includes(feature),
  );
}
