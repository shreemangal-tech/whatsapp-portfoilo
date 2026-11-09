import type { AppointmentStatus } from '@clinic/contracts';

import { formatClinicDateTime, formatClinicTime } from './clinic-format';

export interface AppointmentPresentation {
  bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
  endAt: string;
  startAt: string;
  tokenQueue: {
    tokenNumber: number;
    session: { endsAt: string; startsAt: string; timezone: string };
  } | null;
}

export interface AppointmentFilters {
  dateFrom: string;
  dateTo?: string | undefined;
  doctorId: string;
  search?: string | undefined;
  status: '' | AppointmentStatus;
}

export function appointmentQuery(filters: AppointmentFilters): string {
  const query = new URLSearchParams({
    dateFrom: filters.dateFrom,
  });
  if (filters.dateTo !== undefined) query.set('dateTo', filters.dateTo);
  if (filters.doctorId !== '') query.set('doctorId', filters.doctorId);
  const search = filters.search?.trim().slice(0, 120);
  if (search !== undefined && search.length >= 2) query.set('search', search);
  if (filters.status !== '') query.set('status', filters.status);
  return query.toString();
}

export function appointmentDisplayStart(
  appointment: AppointmentPresentation,
): string {
  return appointment.bookingMode === 'TOKEN_QUEUE' &&
    appointment.tokenQueue !== null
    ? appointment.tokenQueue.session.startsAt
    : appointment.startAt;
}

export function appointmentDisplayEnd(
  appointment: AppointmentPresentation,
): string {
  return appointment.bookingMode === 'TOKEN_QUEUE' &&
    appointment.tokenQueue !== null
    ? appointment.tokenQueue.session.endsAt
    : appointment.endAt;
}

export function appointmentTimeRangeLabel(
  appointment: AppointmentPresentation,
  fallbackTimezone: string,
): string {
  const timezone = appointment.tokenQueue?.session.timezone ?? fallbackTimezone;
  const range = `${formatClinicTime(appointmentDisplayStart(appointment), timezone)}–${formatClinicTime(appointmentDisplayEnd(appointment), timezone)}`;
  return appointment.bookingMode === 'TOKEN_QUEUE' &&
    appointment.tokenQueue !== null
    ? `${range} · Token ${String(appointment.tokenQueue.tokenNumber)}`
    : range;
}

export function appointmentDateTimeLabel(
  appointment: AppointmentPresentation,
  fallbackTimezone: string,
): string {
  const timezone = appointment.tokenQueue?.session.timezone ?? fallbackTimezone;
  const start = appointmentDisplayStart(appointment);
  if (
    appointment.bookingMode !== 'TOKEN_QUEUE' ||
    appointment.tokenQueue === null
  ) {
    return formatClinicDateTime(start, timezone);
  }
  return `${formatClinicDateTime(start, timezone)}–${formatClinicTime(
    appointmentDisplayEnd(appointment),
    timezone,
  )} · Token ${String(appointment.tokenQueue.tokenNumber)}`;
}

export function dateInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: timezone,
    year: 'numeric',
  }).formatToParts(date);
  const value = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${value.year ?? ''}-${value.month ?? ''}-${value.day ?? ''}`;
}

export function clinicLocalDateTime(
  isoInstant: string,
  timezone: string,
): string {
  const parts = zonedParts(new Date(isoInstant), timezone);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function clinicLocalToIso(value: string, timezone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (match === null) throw new Error('Choose a valid date and time.');
  const desired = {
    day: match[3] ?? '',
    hour: match[4] ?? '',
    minute: match[5] ?? '',
    month: match[2] ?? '',
    year: match[1] ?? '',
  };
  const desiredUtc = Date.UTC(
    Number(desired.year),
    Number(desired.month) - 1,
    Number(desired.day),
    Number(desired.hour),
    Number(desired.minute),
  );
  let candidate = new Date(desiredUtc);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const observed = zonedParts(candidate, timezone);
    const observedUtc = Date.UTC(
      Number(observed.year),
      Number(observed.month) - 1,
      Number(observed.day),
      Number(observed.hour),
      Number(observed.minute),
    );
    candidate = new Date(candidate.getTime() + desiredUtc - observedUtc);
  }
  const resolved = zonedParts(candidate, timezone);
  if (
    Object.keys(desired).some(
      (key) =>
        desired[key as keyof typeof desired] !==
        resolved[key as keyof typeof resolved],
    )
  ) {
    throw new Error('That local time does not exist in the clinic timezone.');
  }
  return candidate.toISOString();
}

function zonedParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    month: '2-digit',
    timeZone: timezone,
    year: 'numeric',
  }).formatToParts(date);
  const value = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return {
    day: value.day ?? '',
    hour: value.hour ?? '',
    minute: value.minute ?? '',
    month: value.month ?? '',
    year: value.year ?? '',
  };
}
