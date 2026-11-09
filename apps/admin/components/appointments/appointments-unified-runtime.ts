import type { Appointment, Doctor } from '@clinic/contracts';

export function getActiveDoctors(
  doctors: readonly Pick<Doctor, 'bookingMode' | 'id' | 'isActive' | 'name'>[],
) {
  return doctors.filter(({ isActive }) => isActive);
}

export function initialDoctorFocus(
  doctors: readonly Pick<Doctor, 'id' | 'isActive'>[],
): string {
  const activeDoctors = doctors.filter(({ isActive }) => isActive);
  return activeDoctors.length === 1 ? (activeDoctors[0]?.id ?? '') : '';
}

export function visibleDayDoctors<T extends Pick<Doctor, 'id' | 'isActive'>>(
  doctors: readonly T[],
  selectedDoctorId: string,
): T[] {
  if (selectedDoctorId === '') {
    return doctors.filter(({ isActive }) => isActive);
  }
  return doctors.filter(({ id }) => id === selectedDoctorId);
}

export function doctorBookingModeLabel(
  bookingMode: Doctor['bookingMode'],
): string {
  return bookingMode === 'TOKEN_QUEUE' ? 'Token queue' : 'Time slots';
}

export function canUseStandardAppointmentActions(
  appointment: Pick<Appointment, 'bookingMode'>,
): boolean {
  return appointment.bookingMode !== 'TOKEN_QUEUE';
}

export function canCancelAppointmentFromDetails(
  appointment: Pick<Appointment, 'bookingMode' | 'status' | 'tokenQueue'>,
): boolean {
  if (!['HELD', 'CONFIRMED'].includes(appointment.status)) return false;
  if (canUseStandardAppointmentActions(appointment)) return true;
  return appointment.tokenQueue?.status === 'WAITING';
}

export function appointmentDetailActionPolicy(
  appointment: Pick<
    Appointment,
    'bookingMode' | 'service' | 'status' | 'tokenQueue'
  >,
): {
  canCancel: boolean;
  canNoShow: boolean;
  canReschedule: boolean;
  primaryAction: 'complete' | 'confirm' | null;
} {
  const standardActions = canUseStandardAppointmentActions(appointment);
  return {
    canCancel: canCancelAppointmentFromDetails(appointment),
    canNoShow: standardActions && appointment.status === 'CONFIRMED',
    canReschedule:
      standardActions &&
      appointment.service !== null &&
      appointment.bookingMode === 'TIME_SLOT' &&
      (appointment.status === 'HELD' || appointment.status === 'CONFIRMED'),
    primaryAction:
      standardActions && appointment.status === 'HELD'
        ? 'confirm'
        : standardActions && appointment.status === 'CONFIRMED'
          ? 'complete'
          : null,
  };
}

export function appointmentOperationalStatusLabel(
  appointment: Pick<Appointment, 'status' | 'tokenQueue'>,
): string {
  switch (appointment.tokenQueue?.status) {
    case 'WAITING':
      return 'Waiting';
    case 'CURRENT':
      return 'Now serving';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'NO_SHOW':
      return 'No-show';
    default:
      return appointmentStatusLabel(appointment.status);
  }
}

export function appointmentOperationalStatusClass(
  appointment: Pick<Appointment, 'status' | 'tokenQueue'>,
): string {
  const queueStatus = appointment.tokenQueue?.status;
  return `status-${(queueStatus ?? appointment.status).toLowerCase()}`;
}

function appointmentStatusLabel(status: Appointment['status']): string {
  switch (status) {
    case 'HELD':
      return 'Held';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'NO_SHOW':
      return 'No-show';
  }
}
