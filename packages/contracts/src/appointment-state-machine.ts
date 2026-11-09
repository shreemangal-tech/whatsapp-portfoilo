import type { AppointmentStatus } from './appointment.js';

const transitions: Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
  HELD: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['CANCELLED', 'COMPLETED', 'NO_SHOW'],
  CANCELLED: [],
  COMPLETED: [],
  NO_SHOW: [],
};

export function canTransitionAppointment(
  current: AppointmentStatus,
  target: AppointmentStatus,
): boolean {
  return transitions[current].includes(target);
}

export function canRescheduleAppointment(status: AppointmentStatus): boolean {
  return status === 'HELD' || status === 'CONFIRMED';
}
