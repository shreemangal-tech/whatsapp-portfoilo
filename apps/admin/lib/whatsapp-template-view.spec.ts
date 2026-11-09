import { describe, expect, it } from 'vitest';

import type { MessageTemplate } from '@clinic/contracts';

import {
  operationalMetaUtilityTemplates,
  readyOperationalTemplateCount,
} from './whatsapp-template-view';

const base: MessageTemplate = {
  approvalStatus: 'APPROVED',
  category: 'UTILITY',
  components: [],
  createdAt: '2026-08-11T00:00:00.000Z',
  id: '00000000-0000-4000-8000-000000000001',
  isActive: true,
  languageCode: 'en_US',
  parameterMappings: [],
  provider: 'META',
  providerTemplateName: 'patient_contact',
  purpose: 'PATIENT_CONTACT',
  updatedAt: '2026-08-11T00:00:00.000Z',
};

describe('operational WhatsApp template view', () => {
  it('keeps only Meta utility templates in clinic operations', () => {
    const marketing = {
      ...base,
      category: 'MARKETING',
      id: crypto.randomUUID(),
    };
    const otherProvider = {
      ...base,
      id: crypto.randomUUID(),
      provider: 'OTHER',
    };
    const unassigned = {
      ...base,
      id: crypto.randomUUID(),
      purpose: 'UNASSIGNED' as const,
    };

    expect(
      operationalMetaUtilityTemplates([
        base,
        marketing,
        otherProvider,
        unassigned,
      ]),
    ).toEqual([base]);
  });

  it('counts only active approved operational templates as ready', () => {
    const pending = {
      ...base,
      approvalStatus: 'PENDING' as const,
      id: crypto.randomUUID(),
    };
    const inactive = { ...base, id: crypto.randomUUID(), isActive: false };
    const marketing = {
      ...base,
      category: 'MARKETING',
      id: crypto.randomUUID(),
    };
    const unassigned = {
      ...base,
      id: crypto.randomUUID(),
      purpose: 'UNASSIGNED' as const,
    };

    expect(
      readyOperationalTemplateCount([
        base,
        pending,
        inactive,
        marketing,
        unassigned,
      ]),
    ).toBe(1);
  });
});
