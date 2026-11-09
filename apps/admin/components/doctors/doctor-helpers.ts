import type { Doctor, Service } from '@clinic/contracts';

import { ApiRequestError, errorMessage } from '../../lib/api-client';

export function activeAssignedServiceCount(
  doctor: Doctor,
  services: Service[],
): number {
  const activeIds = new Set(
    services.filter(({ isActive }) => isActive).map(({ id }) => id),
  );
  return doctor.services.filter(({ id }) => activeIds.has(id)).length;
}

export function doctorReadiness(
  doctor: Doctor,
  services: Service[],
): { message: string; ready: boolean; title: string } {
  const activeServices = activeAssignedServiceCount(doctor, services);
  if (!doctor.isActive) {
    return {
      message: 'New patient bookings are stopped.',
      ready: false,
      title: 'Inactive doctor',
    };
  }
  if (activeServices === 0) {
    return {
      message: doctor.setupIssues[0]?.label ?? 'Assign an active service.',
      ready: false,
      title: 'Needs setup',
    };
  }
  if (!doctor.bookingReady) {
    return {
      message:
        doctor.setupIssues[0]?.label ??
        'Review availability and booking rules.',
      ready: false,
      title: 'Needs setup',
    };
  }
  return {
    message:
      'The server confirmed that this doctor can generate an online booking slot.',
    ready: true,
    title: 'Ready for patient bookings',
  };
}

export function handleDoctorRequestError(
  reason: unknown,
  onUnauthorized: () => void,
  setError: (message: string) => void,
): void {
  if (reason instanceof ApiRequestError && reason.status === 401) {
    onUnauthorized();
    return;
  }
  setError(errorMessage(reason));
}
