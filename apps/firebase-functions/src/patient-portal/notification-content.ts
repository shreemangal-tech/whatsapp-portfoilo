import { DateTime } from 'luxon';
import type { Appointment, TemplateParameterSource } from '@clinic/contracts';

export function notificationContent(
  appointment: Appointment,
  clinicName: string,
  portalUrl: string,
  purpose: 'CONFIRMATION' | 'REMINDER' = 'CONFIRMATION',
) {
  const start = DateTime.fromISO(appointment.startAt).setZone(
      appointment.timezone,
    ),
    end = DateTime.fromISO(appointment.endAt).setZone(appointment.timezone),
    session = appointment.tokenQueue?.session,
    queueStart = session
      ? DateTime.fromISO(session.startsAt).setZone(session.timezone)
      : null,
    queueEnd = session
      ? DateTime.fromISO(session.endsAt).setZone(session.timezone)
      : null,
    range =
      queueStart && queueEnd
        ? `${queueStart.toFormat('HH:mm')}–${queueEnd.toFormat('HH:mm')}`
        : '';
  const patientName = appointment.patient.name?.trim();
  const values: Record<TemplateParameterSource, string> = {
    CLINIC_NAME: clinicName,
    DOCTOR_NAME: appointment.doctor.name,
    PATIENT_NAME:
      patientName === undefined || patientName === '' ? 'Patient' : patientName,
    BOOKING_REFERENCE: appointment.bookingReference,
    PORTAL_URL: portalUrl,
    TOKEN_NUMBER: appointment.tokenQueue
      ? String(appointment.tokenQueue.tokenNumber)
      : 'Not applicable',
    QUEUE_SESSION_LOCAL_RANGE: range || 'Fixed appointment time',
    APPOINTMENT_LOCAL_DATETIME: queueStart
      ? `${queueStart.toFormat('ccc, LLL d')} · ${range}`
      : start.toFormat("ccc, LLL d 'at' h:mm a"),
  };
  const when = queueStart
    ? `${queueStart.toFormat('ccc, dd LLL yyyy')} · Session ${range}\nYour token: #${String(appointment.tokenQueue?.tokenNumber)}`
    : `${start.toFormat('ccc, dd LLL yyyy')} · ${start.toFormat('hh:mm a')}–${end.toFormat('hh:mm a')}`;
  return {
    values,
    text: `${purpose === 'REMINDER' ? 'Appointment reminder' : 'Appointment confirmed'}\n\n${clinicName}\n${appointment.doctor.name}\n${when}\nReference: ${appointment.bookingReference}\n\nView or manage your appointment:\n${portalUrl}`,
  };
}
