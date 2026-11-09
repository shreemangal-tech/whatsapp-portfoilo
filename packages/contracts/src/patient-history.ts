import type { PatientAppointmentSummary } from './patient.js';

type PatientTime = Pick<
  PatientAppointmentSummary,
  'bookingMode' | 'startAt'
> & {
  tokenQueue?: { session: { startsAt: string } } | null;
};
export function patientPresentationStart(appointment: PatientTime): string {
  return appointment.bookingMode === 'TOKEN_QUEUE' &&
    appointment.tokenQueue != null
    ? appointment.tokenQueue.session.startsAt
    : appointment.startAt;
}
type PatientTiming = Pick<
  PatientAppointmentSummary,
  'bookingMode' | 'status' | 'startAt' | 'tokenQueue'
>;
export function patientDirectoryUpcoming(
  appointment: PatientTiming,
  nowMillis: number,
): boolean {
  if (appointment.status !== 'HELD' && appointment.status !== 'CONFIRMED')
    return false;
  return appointment.bookingMode === 'TIME_SLOT'
    ? Date.parse(appointment.startAt) >= nowMillis
    : appointment.tokenQueue !== null &&
        Date.parse(appointment.tokenQueue.session.endsAt) >= nowMillis;
}
export function patientDirectoryPrevious(
  appointment: PatientTiming,
  nowMillis: number,
): boolean {
  return appointment.bookingMode === 'TIME_SLOT'
    ? Date.parse(appointment.startAt) < nowMillis
    : appointment.tokenQueue !== null &&
        Date.parse(appointment.tokenQueue.session.endsAt) < nowMillis;
}
export function patientHistory(
  appointments: readonly PatientAppointmentSummary[],
  nowMillis: number,
) {
  const upcomingAppointments = appointments
    .filter(
      (row) =>
        Date.parse(row.tokenQueue?.session.endsAt ?? row.endAt) >= nowMillis &&
        (row.status === 'HELD' || row.status === 'CONFIRMED'),
    )
    .sort((a, b) =>
      patientPresentationStart(a).localeCompare(patientPresentationStart(b)),
    );
  const upcoming = new Set(upcomingAppointments.map((row) => row.id));
  const previousAppointments = appointments.filter(
    (row) => !upcoming.has(row.id),
  );
  const lastAppointment = appointments.find(
    (row) =>
      Date.parse(row.tokenQueue?.session.endsAt ?? row.endAt) < nowMillis,
  );
  const doctors = new Map<string, string>(),
    services = new Map<string, string>();
  for (const row of appointments) {
    doctors.set(row.doctor.id, row.doctor.name);
    if (row.service !== null) services.set(row.service.id, row.service.name);
  }
  return {
    upcomingAppointments,
    previousAppointments,
    lastAppointment,
    doctorsSeen: [...doctors].map(([id, name]) => ({ id, name })),
    servicesUsed: [...services].map(([id, name]) => ({ id, name })),
  };
}
