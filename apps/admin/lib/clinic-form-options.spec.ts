import { describe, expect, it } from 'vitest';

import {
  clinicSlug,
  clinicTimezoneOptions,
  INDIA_CURRENCY,
  INDIA_TIMEZONE,
} from './clinic-form-options';

describe('clinic form options', () => {
  it('presents India as the first clinic timezone', () => {
    expect(clinicTimezoneOptions[0]).toEqual({
      label: 'India (IST) — Asia/Kolkata',
      value: INDIA_TIMEZONE,
    });
  });

  it('uses Indian rupees for India-first catalog forms', () => {
    expect(INDIA_CURRENCY).toBe('INR');
  });

  it('creates API-safe clinic slugs from names', () => {
    expect(clinicSlug('Sharma Clinic & Dental Care')).toBe(
      'sharma-clinic-dental-care',
    );
    expect(clinicSlug('  New Delhi Clinic  ')).toBe('new-delhi-clinic');
  });
});
