import { describe, expect, it, vi } from 'vitest';

import type { MessageTemplate } from '@clinic/contracts';

import type { MessageTemplateService } from '../whatsapp/templates/message-template.service.js';
import { ProviderTemplateReviewController } from './provider-template-review.controller.js';

const template: MessageTemplate = {
  approvalStatus: 'APPROVED',
  category: 'UTILITY',
  components: [{ text: 'Please reply to continue.', type: 'BODY' }],
  createdAt: '2026-08-12T05:00:00.000Z',
  id: '10000000-0000-4000-8000-000000000001',
  isActive: true,
  languageCode: 'en_US',
  parameterMappings: [],
  provider: 'META',
  providerTemplateName: 'patient_contact',
  purpose: 'PATIENT_CONTACT',
  updatedAt: '2026-08-12T06:00:00.000Z',
};

describe('ProviderTemplateReviewController', () => {
  it('returns only safe verification metadata', async () => {
    const templates = {
      list: vi.fn().mockResolvedValue([template]),
    } as unknown as MessageTemplateService;
    const controller = new ProviderTemplateReviewController(templates);

    const result = await controller.listTemplates(
      '20000000-0000-4000-8000-000000000002',
    );

    expect(result).toEqual([
      {
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        id: template.id,
        isActive: true,
        languageCode: 'en_US',
        provider: 'META',
        providerTemplateName: 'patient_contact',
        purpose: 'PATIENT_CONTACT',
        updatedAt: '2026-08-12T06:00:00.000Z',
      },
    ]);
    expect(result[0]).not.toHaveProperty('components');
    expect(result[0]).not.toHaveProperty('parameterMappings');
    expect(result[0]).not.toHaveProperty('accessToken');
  });
});
