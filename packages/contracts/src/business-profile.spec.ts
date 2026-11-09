import { describe, expect, it } from 'vitest';
import {
  businessProfileSchema,
  updateBusinessProfileSchema,
} from './business-profile.js';

describe('business profile contract', () => {
  const valid = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Small Business',
    ownerName: 'Business Owner',
    category: 'CONSULTANT',
    description: 'Consulting by appointment.',
    phone: null,
    email: null,
    website: 'https://example.org',
    updatedAt: '2026-11-09T12:00:00.000Z',
  } as const;

  it('accepts a single-owner business profile', () => {
    expect(businessProfileSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts partial editable fields', () => {
    expect(updateBusinessProfileSchema.parse({ description: '' })).toEqual({
      description: '',
    });
  });

  it('rejects unknown or forbidden fields', () => {
    expect(
      updateBusinessProfileSchema.safeParse({
        id: valid.id,
        name: valid.name,
      }).success,
    ).toBe(false);
    expect(
      updateBusinessProfileSchema.safeParse({
        updatedAt: valid.updatedAt,
      }).success,
    ).toBe(false);
  });

  it('rejects empty update, insecure website, invalid email and excessive text', () => {
    for (const patch of [
      {},
      { website: 'http://example.org' },
      { email: 'not-an-email' },
      { description: 'x'.repeat(1501) },
    ]) {
      expect(updateBusinessProfileSchema.safeParse(patch).success).toBe(false);
    }
  });
});
