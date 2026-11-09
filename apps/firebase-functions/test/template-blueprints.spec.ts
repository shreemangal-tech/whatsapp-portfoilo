import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { templateBlueprintImportSchema } from '../src/whatsapp/template-blueprints.js';
import {
  providerTemplateApproval,
  providerTemplateMatchesBlueprint,
  linkedTemplateMatchesBlueprint,
  templateOptionReadiness,
} from '@clinic/contracts';

const blueprint = () => ({
  id: randomUUID(),
  code: randomUUID(),
  title: 'Configured reminder',
  description: 'Configured appointment reminder',
  languageLabel: 'English',
  isActive: true,
  sortOrder: 0,
  input: {
    name: 'configured_reminder',
    languageCode: 'en_US',
    bodyText: 'Hello {{1}}',
    exampleValues: ['Configured example'],
    parameterMappings: ['PATIENT_NAME'],
    purpose: 'APPOINTMENT_REMINDER',
  },
});
describe('configured native message options and shared template rules', () => {
  it('starts empty and validates real explicit configuration without inventing defaults', () => {
    expect(templateBlueprintImportSchema.parse({ items: [] }).items).toEqual(
      [],
    );
    expect(
      templateBlueprintImportSchema.parse({ items: [blueprint()] }).items[0]
        ?.input.category,
    ).toBe('UTILITY');
    expect(templateBlueprintImportSchema.safeParse({}).success).toBe(false);
  });
  it('rejects duplicate option IDs, codes and provider identities', () => {
    for (const field of ['id', 'code', 'identity']) {
      const first = blueprint(),
        second = blueprint();
      if (field === 'id') second.id = first.id;
      if (field === 'code') second.code = first.code;
      if (field !== 'identity') second.input.name = 'other_reminder';
      expect(
        templateBlueprintImportSchema.safeParse({ items: [first, second] })
          .success,
      ).toBe(false);
    }
  });
  it('rejects invalid purpose, parameter gaps, missing mappings and claimed approvals', () => {
    for (const change of [
      { purpose: 'UNASSIGNED', parameterMappings: [] },
      { bodyText: 'Hello {{2}}' },
      { parameterMappings: [] },
      { approvalStatus: 'APPROVED' },
    ]) {
      const item = blueprint();
      expect(
        templateBlueprintImportSchema.safeParse({
          items: [{ ...item, input: { ...item.input, ...change } }],
        }).success,
      ).toBe(false);
    }
  });
  it('preserves strict first adoption and CRLF-normalized linked comparison from SQL', () => {
    const content = {
      providerTemplateName: 'configured_reminder',
      languageCode: 'en_US',
      category: 'UTILITY',
      bodyText: 'Hello\n{{1}}',
      footerText: null,
    };
    const provider = {
      name: content.providerTemplateName,
      languageCode: 'en_US',
      category: 'utility',
      components: [{ type: 'BODY', text: 'Hello\r\n{{1}}' }],
    };
    expect(providerTemplateMatchesBlueprint(provider, content)).toBe(false);
    expect(
      linkedTemplateMatchesBlueprint(
        { ...provider, providerTemplateName: provider.name },
        content,
      ),
    ).toBe(true);
    expect(
      linkedTemplateMatchesBlueprint(
        {
          ...provider,
          providerTemplateName: provider.name,
          components: [...provider.components, ...provider.components],
        },
        content,
      ),
    ).toBe(false);
    expect(providerTemplateApproval('new_meta_status')).toBe('UNKNOWN');
    expect(templateOptionReadiness('PENDING', true, false)).toBe(
      'WAITING_FOR_META',
    );
    expect(templateOptionReadiness('APPROVED', true, false)).toBe(
      'NEEDS_ATTENTION',
    );
  });
});
