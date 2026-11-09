import {
  templateApprovalStatusSchema,
  type TemplatePurpose,
} from './whatsapp-template.js';

export const normalizeTemplateText = (text: string) =>
  text.replaceAll('\r\n', '\n');

export function providerTemplateApproval(status: string) {
  const value = templateApprovalStatusSchema.safeParse(status.toUpperCase());
  return value.success ? value.data : 'UNKNOWN';
}
export interface TemplateBlueprintContent {
  providerTemplateName: string;
  languageCode: string;
  category: string;
  bodyText: string;
  footerText: string | null;
}
export function providerTemplateMatchesBlueprint(
  template: {
    name: string;
    languageCode: string;
    category?: string | undefined;
    components: unknown[];
  },
  blueprint: TemplateBlueprintContent,
) {
  if (
    template.name !== blueprint.providerTemplateName ||
    template.languageCode !== blueprint.languageCode ||
    template.category?.toUpperCase() !== blueprint.category.toUpperCase()
  )
    return false;
  const components = template.components.filter(
    (value): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value),
  );
  if (
    components.length !== template.components.length ||
    components.length !== (blueprint.footerText === null ? 1 : 2)
  )
    return false;
  const body = components.find(
    ({ type }) => typeof type === 'string' && type.toUpperCase() === 'BODY',
  );
  const footer = components.find(
    ({ type }) => typeof type === 'string' && type.toUpperCase() === 'FOOTER',
  );
  return (
    body?.text === blueprint.bodyText &&
    (blueprint.footerText === null
      ? footer === undefined
      : footer?.text === blueprint.footerText)
  );
}
export function linkedTemplateMatchesBlueprint(
  template: {
    providerTemplateName: string;
    languageCode: string;
    category: string | null;
    components: unknown[];
  },
  blueprint: TemplateBlueprintContent,
) {
  if (
    template.providerTemplateName !== blueprint.providerTemplateName ||
    template.languageCode !== blueprint.languageCode ||
    template.category?.toUpperCase() !== blueprint.category.toUpperCase()
  )
    return false;
  const components = template.components.filter(
    (value): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value),
  );
  if (components.length !== template.components.length) return false;
  const bodies = components.filter(
    ({ type }) => typeof type === 'string' && type.toUpperCase() === 'BODY',
  );
  const footers = components.filter(
    ({ type }) => typeof type === 'string' && type.toUpperCase() === 'FOOTER',
  );
  const body = bodies[0]?.text,
    footer = footers[0]?.text;
  return (
    bodies.length === 1 &&
    typeof body === 'string' &&
    normalizeTemplateText(body) === normalizeTemplateText(blueprint.bodyText) &&
    (blueprint.footerText === null
      ? footers.length === 0
      : footers.length === 1 &&
        typeof footer === 'string' &&
        normalizeTemplateText(footer) ===
          normalizeTemplateText(blueprint.footerText))
  );
}
export function templateOptionReadiness(
  approvalStatus: string,
  isActive: boolean,
  compatible = true,
) {
  if (isActive && compatible && approvalStatus === 'APPROVED')
    return 'READY' as const;
  if (isActive && approvalStatus === 'PENDING')
    return 'WAITING_FOR_META' as const;
  return 'NEEDS_ATTENTION' as const;
}
export const patientMessagePurposes: readonly TemplatePurpose[] = [
  'APPOINTMENT_CONFIRMATION',
  'APPOINTMENT_REMINDER',
  'PATIENT_CONTACT',
];
