import { describe, expect, it } from 'vitest';

import {
  provisionClinicSchema,
  updateOwnerInvitationEmailSchema,
  updatePlatformClinicStatusSchema,
} from './platform.js';

const validProvisioning = {
  clinic: {
    name: 'Sharma Clinic',
    slug: 'sharma-clinic',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
  },
  owner: {
    email: 'owner@example.test',
    name: 'Clinic Owner',
    password: 'a-secure-password',
  },
};

describe('platform clinic provisioning', () => {
  it('accepts an India clinic timezone', () => {
    expect(provisionClinicSchema.safeParse(validProvisioning).success).toBe(
      true,
    );
  });

  it('rejects invalid timezone names before persistence', () => {
    expect(
      provisionClinicSchema.safeParse({
        ...validProvisioning,
        clinic: { ...validProvisioning.clinic, timezone: 'India' },
      }).success,
    ).toBe(false);
  });
});

describe('pending owner invitation', () => {
  it('accepts only a valid email update', () => {
    expect(
      updateOwnerInvitationEmailSchema.parse({ email: 'owner@example.test' }),
    ).toEqual({ email: 'owner@example.test' });
    expect(
      updateOwnerInvitationEmailSchema.safeParse({ email: 'not-an-email' })
        .success,
    ).toBe(false);
    expect(
      updateOwnerInvitationEmailSchema.safeParse({
        email: 'owner@example.test',
        userId: 'client-controlled',
      }).success,
    ).toBe(false);
  });
});

describe('platform clinic lifecycle', () => {
  it.each(['ACTIVE', 'SUSPENDED', 'INACTIVE'] as const)(
    'accepts the %s status',
    (status) => {
      expect(updatePlatformClinicStatusSchema.parse({ status })).toEqual({
        status,
      });
    },
  );

  it('rejects unknown status values and extra fields', () => {
    expect(
      updatePlatformClinicStatusSchema.safeParse({ status: 'ARCHIVED' })
        .success,
    ).toBe(false);
    expect(
      updatePlatformClinicStatusSchema.safeParse({
        clinicId: '11111111-1111-4111-8111-111111111111',
        status: 'ACTIVE',
      }).success,
    ).toBe(false);
  });
});
