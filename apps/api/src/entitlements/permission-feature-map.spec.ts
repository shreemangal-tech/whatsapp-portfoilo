import { describe, expect, it } from 'vitest';

import { featuresForPermissions } from './permission-feature-map.js';

describe('permission feature mapping', () => {
  it('maps operational permissions to purchased capabilities', () => {
    expect(
      featuresForPermissions([
        'APPOINTMENT_READ',
        'APPOINTMENT_WRITE',
        'CONVERSATION_READ',
        'TEAM_MANAGE',
        'STAFF_PERMISSIONS_MANAGE',
      ]),
    ).toEqual([
      'appointments',
      'whatsapp',
      'staff_management',
      'staff_custom_permissions',
    ]);
  });

  it('leaves base clinic context permissions ungated', () => {
    expect(featuresForPermissions(['CLINIC_READ', 'CLINIC_UPDATE'])).toEqual(
      [],
    );
  });
});
