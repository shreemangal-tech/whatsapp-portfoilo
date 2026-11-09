import { describe, expect, it } from 'vitest';

import {
  createInitialAddDoctorForm,
  hasUnsavedAddDoctorChanges,
} from './add-doctor-state';

describe('add doctor dirty state', () => {
  it('starts clean and becomes dirty when persisted doctor fields change', () => {
    const baseline = createInitialAddDoctorForm();

    expect(hasUnsavedAddDoctorChanges(baseline, baseline)).toBe(false);
    expect(
      hasUnsavedAddDoctorChanges({ ...baseline, name: 'Dr. Rivera' }, baseline),
    ).toBe(true);
    expect(
      hasUnsavedAddDoctorChanges(
        { ...baseline, serviceIds: ['service-1'] },
        baseline,
      ),
    ).toBe(true);
    expect(
      hasUnsavedAddDoctorChanges(
        { ...baseline, specializationId: 'cardiology' },
        baseline,
      ),
    ).toBe(true);
  });

  it('treats the automatic custom-hours fallback as pristine when it is the baseline', () => {
    const baseline = createInitialAddDoctorForm('CUSTOM');

    expect(hasUnsavedAddDoctorChanges(baseline, baseline)).toBe(false);
  });

  it('tracks the explicit add-without-service choice', () => {
    const baseline = createInitialAddDoctorForm();

    expect(
      hasUnsavedAddDoctorChanges(
        { ...baseline, allowWithoutService: true },
        baseline,
      ),
    ).toBe(true);
  });

  it('ignores hidden stale custom-specialization text after another specialization is selected', () => {
    const baseline = createInitialAddDoctorForm();
    const form = {
      ...baseline,
      specializationCustom: 'Old custom value',
      specializationId: 'cardiology',
    };
    const selectedBaseline = {
      ...baseline,
      specializationId: 'cardiology',
    };

    expect(hasUnsavedAddDoctorChanges(form, selectedBaseline)).toBe(false);
  });

  it('becomes clean again when the form returns to its baseline', () => {
    const baseline = createInitialAddDoctorForm();
    const changed = { ...baseline, name: 'Dr. Rivera' };

    expect(hasUnsavedAddDoctorChanges(changed, baseline)).toBe(true);
    expect(hasUnsavedAddDoctorChanges({ ...changed, name: '' }, baseline)).toBe(
      false,
    );
  });
});
