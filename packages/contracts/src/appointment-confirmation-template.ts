import {
  templateParameterSourceSchema,
  type TemplateParameterSource,
} from './whatsapp-template.js';

const META_PROVIDER_NAME = 'META';

interface ConfirmationTemplateCandidate {
  approvalStatus: string;
  blueprint: {
    bodyText: string;
    category: string;
    footerText: string | null;
    isActive: boolean;
    languageCode: string;
    parameterMappingJson: unknown;
    providerTemplateName: string;
    purpose: string;
  } | null;
  category: string | null;
  componentsJson: unknown;
  isActive: boolean;
  languageCode: string;
  parameterMappingJson: unknown;
  provider: string;
  providerTemplateName: string;
  purpose: string;
}

export function confirmationTemplateMappings(
  template: ConfirmationTemplateCandidate,
): TemplateParameterSource[] | null {
  return appointmentTemplateMappings(template, 'APPOINTMENT_CONFIRMATION');
}

export function reminderTemplateMappings(
  template: ConfirmationTemplateCandidate,
): TemplateParameterSource[] | null {
  return appointmentTemplateMappings(template, 'APPOINTMENT_REMINDER');
}

function appointmentTemplateMappings(
  template: ConfirmationTemplateCandidate,
  purpose: 'APPOINTMENT_CONFIRMATION' | 'APPOINTMENT_REMINDER',
): TemplateParameterSource[] | null {
  if (
    template.provider !== META_PROVIDER_NAME ||
    template.purpose !== purpose ||
    template.approvalStatus !== 'APPROVED' ||
    !template.isActive ||
    template.category?.toUpperCase() !== 'UTILITY'
  ) {
    return null;
  }
  const mappings = templateParameterSourceSchema
    .array()
    .safeParse(template.parameterMappingJson);
  if (
    !mappings.success ||
    (purpose === 'APPOINTMENT_REMINDER' &&
      (mappings.data.length === 0 ||
        mappings.data.some((source) =>
          ['PORTAL_URL', 'TOKEN_NUMBER', 'QUEUE_SESSION_LOCAL_RANGE'].includes(
            source,
          ),
        ))) ||
    (purpose === 'APPOINTMENT_CONFIRMATION' &&
      !mappings.data.includes('PORTAL_URL')) ||
    !bodySupportsMappings(template.componentsJson, mappings.data.length)
  ) {
    return null;
  }

  if (template.blueprint !== null) {
    const blueprintMappings = templateParameterSourceSchema
      .array()
      .safeParse(template.blueprint.parameterMappingJson);
    if (
      !template.blueprint.isActive ||
      template.blueprint.purpose !== purpose ||
      template.providerTemplateName !==
        template.blueprint.providerTemplateName ||
      template.languageCode !== template.blueprint.languageCode ||
      template.category.toUpperCase() !==
        template.blueprint.category.toUpperCase() ||
      !blueprintMappings.success ||
      JSON.stringify(mappings.data) !==
        JSON.stringify(blueprintMappings.data) ||
      !componentsMatchBlueprint(template.componentsJson, template.blueprint)
    ) {
      return null;
    }
  }
  return mappings.data;
}

function componentsMatchBlueprint(
  value: unknown,
  blueprint: { bodyText: string; footerText: string | null },
): boolean {
  if (!Array.isArray(value)) return false;
  const components = value.filter(
    (component): component is Record<string, unknown> =>
      typeof component === 'object' &&
      component !== null &&
      !Array.isArray(component),
  );
  if (components.length !== value.length) return false;
  const bodies = components.filter(
    ({ type }) => typeof type === 'string' && type.toUpperCase() === 'BODY',
  );
  const bodyText = bodies[0]?.text;
  if (
    bodies.length !== 1 ||
    typeof bodyText !== 'string' ||
    normalizeProviderText(bodyText) !==
      normalizeProviderText(blueprint.bodyText)
  ) {
    return false;
  }
  const footers = components.filter(
    ({ type }) => typeof type === 'string' && type.toUpperCase() === 'FOOTER',
  );
  if (blueprint.footerText === null) return footers.length === 0;
  return (
    footers.length === 1 &&
    typeof footers[0]?.text === 'string' &&
    normalizeProviderText(footers[0].text) ===
      normalizeProviderText(blueprint.footerText)
  );
}

function bodySupportsMappings(value: unknown, mappingCount: number): boolean {
  if (!Array.isArray(value)) return false;
  const components: unknown[] = value;
  const body = components.find(
    (component): component is Record<string, unknown> =>
      typeof component === 'object' &&
      component !== null &&
      !Array.isArray(component) &&
      'type' in component &&
      typeof component.type === 'string' &&
      component.type.toUpperCase() === 'BODY',
  );
  if (typeof body?.text !== 'string') return false;
  const indexes = new Set(
    [...body.text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])),
  );
  return (
    indexes.size === mappingCount &&
    Array.from({ length: mappingCount }, (_, index) => index + 1).every(
      (index) => indexes.has(index),
    )
  );
}

function normalizeProviderText(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim();
}

export function isReadyConfirmationTemplate(
  template: ConfirmationTemplateCandidate,
): boolean {
  return confirmationTemplateMappings(template) !== null;
}
