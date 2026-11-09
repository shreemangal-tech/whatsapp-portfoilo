import type { Doctor, Service } from '@clinic/contracts';

export interface ServiceDoctorDraft {
  doctorId: string;
  assigned: boolean;
  feeOverride: string;
  durationOverrideMinutes: string;
}

export function activeAssignedDoctorCount(service: Service): number {
  return service.doctors.filter(({ isActive }) => isActive).length;
}

export function bookingReadyAssignedDoctorCount(
  service: Service,
  doctors: Doctor[],
): number {
  const bookingReadyDoctorIds = new Set(
    doctors.filter((doctor) => doctor.bookingReady).map((doctor) => doctor.id),
  );
  return service.doctors.filter(({ id }) => bookingReadyDoctorIds.has(id))
    .length;
}

export function serviceReadiness(
  service: Service,
  doctors: Doctor[],
): {
  label: 'Inactive' | 'Needs setup' | 'Ready';
  ready: boolean;
  text: string;
} {
  if (!service.isActive) {
    return {
      label: 'Inactive',
      ready: false,
      text: 'This service is not available for new bookings.',
    };
  }
  const activeDoctors = activeAssignedDoctorCount(service);
  if (activeDoctors === 0) {
    return {
      label: 'Needs setup',
      ready: false,
      text: 'Assign at least one active doctor before patients can book this service.',
    };
  }
  const bookingReadyDoctors = bookingReadyAssignedDoctorCount(service, doctors);
  if (!service.bookingReady) {
    return {
      label: 'Needs setup',
      ready: false,
      text: 'Current hours, breaks, exceptions, duration, or booking rules cannot generate an online slot.',
    };
  }
  return {
    label: 'Ready',
    ready: true,
    text: `${String(bookingReadyDoctors)} booking-ready ${bookingReadyDoctors === 1 ? 'doctor is' : 'doctors are'} assigned.`,
  };
}

export function sortServices(services: Service[]): Service[] {
  return [...services].sort((left, right) => {
    if (left.isActive !== right.isActive) return left.isActive ? -1 : 1;
    const byName = left.name.localeCompare(right.name);
    return byName !== 0 ? byName : left.id.localeCompare(right.id);
  });
}

export function serviceDoctorDrafts(
  service: Service,
  doctors: Doctor[],
): ServiceDoctorDraft[] {
  const assignments = new Map(
    service.doctors.map((doctor) => [doctor.id, doctor]),
  );
  return doctors.map((doctor) => {
    const assignment = assignments.get(doctor.id);
    return {
      doctorId: doctor.id,
      assigned: assignment !== undefined,
      feeOverride:
        assignment?.feeOverrideMinor === null ||
        assignment?.feeOverrideMinor === undefined
          ? ''
          : minorToAmount(assignment.feeOverrideMinor),
      durationOverrideMinutes:
        assignment?.durationOverrideMinutes === null ||
        assignment?.durationOverrideMinutes === undefined
          ? ''
          : String(assignment.durationOverrideMinutes),
    };
  });
}

export function serviceDoctorPayload(drafts: ServiceDoctorDraft[]): {
  doctorId: string;
  feeOverrideMinor: number | null;
  durationOverrideMinutes: number | null;
}[] {
  return drafts
    .filter(({ assigned }) => assigned)
    .map((draft) => ({
      doctorId: draft.doctorId,
      feeOverrideMinor: optionalMoneyMinor(draft.feeOverride),
      durationOverrideMinutes: optionalInteger(draft.durationOverrideMinutes),
    }));
}

export function serviceDoctorDraftError(
  drafts: ServiceDoctorDraft[],
): string | null {
  for (const draft of drafts) {
    if (!draft.assigned) continue;
    if (draft.feeOverride.trim() !== '') {
      if (!isValidMoneyAmount(draft.feeOverride)) {
        return 'Doctor-specific fee must be between 0 and 1,000,000 with at most two decimal places.';
      }
    }
    if (draft.durationOverrideMinutes.trim() !== '') {
      const duration = Number(draft.durationOverrideMinutes);
      if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
        return 'Doctor-specific duration must be between 5 and 480 minutes.';
      }
    }
  }
  return null;
}

export function serviceDoctorDraftsEqual(
  left: ServiceDoctorDraft[],
  right: ServiceDoctorDraft[],
): boolean {
  const normalize = (drafts: ServiceDoctorDraft[]) =>
    drafts
      .map((draft) => ({
        ...draft,
        feeOverride: draft.feeOverride.trim(),
        durationOverrideMinutes: draft.durationOverrideMinutes.trim(),
      }))
      .toSorted((a, b) => a.doctorId.localeCompare(b.doctorId));
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

export function serviceDetailsError(input: {
  name: string;
  description?: string;
  durationMinutes: string;
  fee: string;
}): string | null {
  const name = input.name.trim();
  if (name === '') return 'Enter the service name.';
  if (name.length > 120) return 'Service name must be 120 characters or fewer.';
  if ((input.description?.trim().length ?? 0) > 1_000) {
    return 'Service description must be 1,000 characters or fewer.';
  }
  const duration = Number(input.durationMinutes);
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
    return 'Service duration must be between 5 and 480 minutes.';
  }
  if (input.fee.trim() !== '' && !isValidMoneyAmount(input.fee)) {
    return 'Service fee must be between 0 and 1,000,000 with at most two decimal places.';
  }
  return null;
}

export function amountToMinor(value: string): number | null {
  return value.trim() === '' ? null : Math.round(Number(value) * 100);
}

export function minorToAmount(value: number | null): string {
  if (value === null) return '';
  const amount = value / 100;
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

function isValidMoneyAmount(value: string): boolean {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return false;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000;
}

function optionalInteger(value: string): number | null {
  return value.trim() === '' ? null : Number(value);
}

function optionalMoneyMinor(value: string): number | null {
  return amountToMinor(value);
}
