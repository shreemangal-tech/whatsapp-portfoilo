import { describe, expect, it } from 'vitest';
import {
  confirmationTemplateMappings,
  reminderTemplateMappings,
} from './appointment-confirmation-template.js';

const candidate = () => ({
  provider: 'META',
  purpose: 'APPOINTMENT_REMINDER',
  approvalStatus: 'APPROVED',
  category: 'UTILITY',
  isActive: true,
  providerTemplateName: 'synthetic_reminder',
  languageCode: 'en_US',
  parameterMappingJson: ['DOCTOR_NAME', 'APPOINTMENT_LOCAL_DATETIME'],
  componentsJson: [{ type: 'BODY', text: 'Reminder with {{1}} at {{2}}' }],
  blueprint: null,
});
describe('appointment reminder template policy', () => {
  it('accepts approved reminder bindings without requiring a portal link', () => {
    expect(reminderTemplateMappings(candidate())).toEqual([
      'DOCTOR_NAME',
      'APPOINTMENT_LOCAL_DATETIME',
    ]);
    expect(confirmationTemplateMappings(candidate())).toBeNull();
    expect(
      confirmationTemplateMappings({
        ...candidate(),
        purpose: 'APPOINTMENT_CONFIRMATION',
      }),
    ).toBeNull();
  });
  it.each([
    { approvalStatus: 'PAUSED' },
    { isActive: false },
    { category: 'MARKETING' },
    { provider: 'OTHER' },
    { purpose: 'APPOINTMENT_CONFIRMATION' },
    { parameterMappingJson: ['DOCTOR_NAME'] },
    { parameterMappingJson: ['UNSUPPORTED'] },
    { parameterMappingJson: ['DOCTOR_NAME', 'PORTAL_URL'] },
    { parameterMappingJson: ['DOCTOR_NAME', 'TOKEN_NUMBER'] },
    { componentsJson: [{ type: 'BODY', text: 'Reminder {{2}} {{3}}' }] },
  ])('rejects incompatible or unapproved configuration %j', (patch) => {
    expect(reminderTemplateMappings({ ...candidate(), ...patch })).toBeNull();
  });
  it('requires configured blueprint content and mappings to match provider facts', () => {
    const row = candidate();
    const blueprint = {
      bodyText: 'Reminder with {{1}} at {{2}}',
      category: 'UTILITY',
      footerText: null,
      isActive: true,
      languageCode: row.languageCode,
      parameterMappingJson: row.parameterMappingJson,
      providerTemplateName: row.providerTemplateName,
      purpose: row.purpose,
    };
    expect(reminderTemplateMappings({ ...row, blueprint })).not.toBeNull();
    expect(
      reminderTemplateMappings({
        ...row,
        blueprint: { ...blueprint, bodyText: 'Changed {{1}} {{2}}' },
      }),
    ).toBeNull();
    expect(
      reminderTemplateMappings({
        ...row,
        blueprint: { ...blueprint, purpose: 'APPOINTMENT_CONFIRMATION' },
      }),
    ).toBeNull();
  });
});
