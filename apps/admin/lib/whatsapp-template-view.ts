import type { MessageTemplate } from '@clinic/contracts';

export function operationalMetaUtilityTemplates(
  templates: readonly MessageTemplate[],
): MessageTemplate[] {
  return templates.filter(
    (template) =>
      template.provider === 'META' &&
      template.category?.toUpperCase() === 'UTILITY' &&
      (template.purpose === 'APPOINTMENT_REMINDER' ||
        template.purpose === 'PATIENT_CONTACT'),
  );
}

export function readyOperationalTemplateCount(
  templates: readonly MessageTemplate[],
): number {
  return operationalMetaUtilityTemplates(templates).filter(
    (template) => template.approvalStatus === 'APPROVED' && template.isActive,
  ).length;
}
