import { describe, expect, it } from 'vitest';

import {
  confirmationTemplateMappings,
  isReadyConfirmationTemplate,
} from './appointment-confirmation-template.js';

const ready = {
  approvalStatus: 'APPROVED',
  blueprint: null,
  category: 'UTILITY',
  componentsJson: [{ text: 'Hello {{1}} {{2}}', type: 'BODY' }],
  isActive: true,
  languageCode: 'en_US',
  parameterMappingJson: ['PATIENT_NAME', 'PORTAL_URL'],
  provider: 'META',
  providerTemplateName: 'appointment_confirmation',
  purpose: 'APPOINTMENT_CONFIRMATION',
};

describe('appointment confirmation template readiness', () => {
  it('requires an active approved Meta utility template with a portal URL', () => {
    expect(isReadyConfirmationTemplate(ready)).toBe(true);
    expect(
      isReadyConfirmationTemplate({
        ...ready,
        parameterMappingJson: ['PATIENT_NAME'],
      }),
    ).toBe(false);
    expect(
      isReadyConfirmationTemplate({ ...ready, category: 'MARKETING' }),
    ).toBe(false);
    expect(
      isReadyConfirmationTemplate({
        ...ready,
        componentsJson: [{ text: 'Hello {{1}}', type: 'BODY' }],
      }),
    ).toBe(false);
  });

  it('requires linked templates to retain the active blueprint mapping', () => {
    expect(
      confirmationTemplateMappings({
        ...ready,
        blueprint: {
          bodyText: 'Hello {{1}} {{2}}',
          category: 'UTILITY',
          footerText: null,
          isActive: true,
          languageCode: 'en_US',
          parameterMappingJson: ['PATIENT_NAME', 'PORTAL_URL'],
          providerTemplateName: 'appointment_confirmation',
          purpose: 'APPOINTMENT_CONFIRMATION',
        },
        componentsJson: [{ text: 'Hello {{1}} {{2}}', type: 'BODY' }],
      }),
    ).toEqual(['PATIENT_NAME', 'PORTAL_URL']);
    expect(
      isReadyConfirmationTemplate({
        ...ready,
        blueprint: {
          bodyText: 'Hello {{1}} {{2}}',
          category: 'UTILITY',
          footerText: null,
          isActive: true,
          languageCode: 'en_US',
          parameterMappingJson: ['CLINIC_NAME', 'PORTAL_URL'],
          providerTemplateName: 'appointment_confirmation',
          purpose: 'APPOINTMENT_CONFIRMATION',
        },
        componentsJson: [{ text: 'Hello {{1}} {{2}}', type: 'BODY' }],
      }),
    ).toBe(false);
  });
});
