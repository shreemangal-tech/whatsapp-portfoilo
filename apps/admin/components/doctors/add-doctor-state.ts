export type AddDoctorScheduleMode = 'CUSTOM' | 'INHERIT_CLINIC';

export interface AddDoctorFormState {
  allowWithoutService: boolean;
  name: string;
  scheduleMode: AddDoctorScheduleMode;
  serviceIds: string[];
  specializationCustom: string;
  specializationId: string;
}

export function createInitialAddDoctorForm(
  scheduleMode: AddDoctorScheduleMode = 'INHERIT_CLINIC',
): AddDoctorFormState {
  return {
    allowWithoutService: false,
    name: '',
    scheduleMode,
    serviceIds: [],
    specializationCustom: '',
    specializationId: '',
  };
}

export function hasUnsavedAddDoctorChanges(
  form: AddDoctorFormState,
  baseline: AddDoctorFormState,
): boolean {
  return (
    form.allowWithoutService !== baseline.allowWithoutService ||
    form.name !== baseline.name ||
    form.scheduleMode !== baseline.scheduleMode ||
    !sameIds(form.serviceIds, baseline.serviceIds) ||
    form.specializationId !== baseline.specializationId ||
    effectiveCustomSpecialization(form) !==
      effectiveCustomSpecialization(baseline)
  );
}

function effectiveCustomSpecialization(form: AddDoctorFormState): string {
  return form.specializationId === 'other' ? form.specializationCustom : '';
}

function sameIds(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}
