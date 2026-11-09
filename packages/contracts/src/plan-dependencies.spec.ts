import { describe, expect, it } from 'vitest';
import {
  missingPlanFeatures,
  requiredPlanFeatures,
} from './plan-dependencies.js';

describe('plan dependencies', () => {
  it('identifies the S4 missing doctor capability without mutating stored grants', () => {
    const features = ['appointments', 'patients', 'services'] as const;
    expect(missingPlanFeatures(features)).toEqual(['doctor_availability']);
    expect(features).toHaveLength(3);
  });
  it('includes transitive dependencies once, with stable ordering', () => {
    expect(requiredPlanFeatures(['token_queue', 'reminders'])).toEqual([
      'appointments',
      'token_queue',
      'patients',
      'whatsapp',
      'doctor_availability',
      'reminders',
      'services',
    ]);
  });
  it('does not turn quotas or unrelated modules into extra grants', () => {
    expect(requiredPlanFeatures([])).toEqual([]);
    expect(requiredPlanFeatures(['patients'])).toEqual(['patients']);
    expect(missingPlanFeatures(requiredPlanFeatures(['appointments']))).toEqual(
      [],
    );
  });
});
