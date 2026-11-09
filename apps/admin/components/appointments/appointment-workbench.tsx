'use client';

import {
  MaterialButton,
  MaterialTable,
  MaterialTableBody,
  MaterialTableCell,
  MaterialTableHead,
  MaterialTableRow,
} from '../ui/material-controls';
import { CalendarDays, Plus } from 'lucide-react';

import type { Appointment, Doctor } from '@clinic/contracts';

import {
  appointmentDisplayStart,
  appointmentTimeRangeLabel,
  dateInTimezone,
} from '../../lib/appointment-view';
import {
  appointmentOperationalStatusClass,
  appointmentOperationalStatusLabel,
  doctorBookingModeLabel,
  visibleDayDoctors,
} from './appointments-unified-runtime';

export function DaySchedule({
  canBook = true,
  appointments,
  clinicTimezone,
  doctors,
  onBookForDoctor,
  onSelect,
  selectedDoctorId,
}: {
  canBook?: boolean;
  appointments: Appointment[];
  clinicTimezone: string;
  doctors: Doctor[];
  onBookForDoctor: (doctorId: string, opener: HTMLButtonElement) => void;
  onSelect: (appointment: Appointment) => void;
  selectedDoctorId: string;
}) {
  const visibleDoctors = visibleDayDoctors(doctors, selectedDoctorId);
  if (visibleDoctors.length === 0) {
    return (
      <EmptyWorkbench
        description="Choose another doctor or configure an active doctor before booking."
        title="No active doctors match this view"
      />
    );
  }
  return (
    <div
      className="day-schedule-grid"
      style={{
        gridTemplateColumns: `repeat(${String(visibleDoctors.length)}, minmax(16rem, 1fr))`,
      }}
    >
      {visibleDoctors.map((doctor) => {
        const doctorAppointments = appointments.filter(
          ({ doctor: appointmentDoctor }) => appointmentDoctor.id === doctor.id,
        );
        return (
          <section
            aria-label={`${doctor.name} appointments`}
            className="doctor-day-column"
            key={doctor.id}
          >
            <header>
              <div>
                <strong>{doctor.name}</strong>
                <span>
                  {doctor.specialization ?? 'Clinic doctor'} ·{' '}
                  {doctorBookingModeLabel(doctor.bookingMode)}
                </span>
              </div>
              {doctor.isActive && canBook && (
                <MaterialButton
                  aria-label={`Book with ${doctor.name}`}
                  type="button"
                  onClick={(event) => {
                    onBookForDoctor(doctor.id, event.currentTarget);
                  }}
                >
                  <Plus aria-hidden="true" size={16} />
                  <span>Book</span>
                </MaterialButton>
              )}
            </header>
            {doctorAppointments.length === 0 ? (
              <div className="doctor-day-empty">
                <CalendarDays size={20} />
                <strong>No appointments</strong>
                <span>This doctor's day is clear in the selected filters.</span>
                {doctor.isActive && canBook && (
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    size="small"
                    className="secondary-button compact"
                    type="button"
                    onClick={(event) => {
                      onBookForDoctor(doctor.id, event.currentTarget);
                    }}
                  >
                    Book appointment
                  </MaterialButton>
                )}
              </div>
            ) : (
              <div className="doctor-day-list">
                {doctorAppointments.map((appointment) => (
                  <MaterialButton
                    className="schedule-appointment-block"
                    key={appointment.id}
                    type="button"
                    onClick={() => {
                      onSelect(appointment);
                    }}
                  >
                    <span className="schedule-appointment-time">
                      {appointmentTimeRangeLabel(appointment, clinicTimezone)}
                    </span>
                    <strong>
                      {appointment.patient.name ??
                        appointment.patient.whatsappE164}
                    </strong>
                    <span>
                      {appointment.service?.name ?? 'General appointment'}
                    </span>
                    <span
                      className={`status-badge ${appointmentOperationalStatusClass(appointment)}`}
                    >
                      {appointmentOperationalStatusLabel(appointment)}
                    </span>
                  </MaterialButton>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function WeekSchedule({
  appointments,
  clinicTimezone,
  from,
  onSelect,
}: {
  appointments: Appointment[];
  clinicTimezone: string;
  from: string;
  onSelect: (appointment: Appointment) => void;
}) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(from, index));
  return (
    <div className="week-schedule-grid">
      {days.map((day) => {
        const dayAppointments = appointments.filter(
          (appointment) =>
            dateInTimezone(
              new Date(appointmentDisplayStart(appointment)),
              clinicTimezone,
            ) === day,
        );
        return (
          <section className="week-day-column" key={day}>
            <header>
              <span>{weekdayLabel(day)}</span>
              <strong>{shortDateLabel(day)}</strong>
              <b>{dayAppointments.length}</b>
            </header>
            <div className="week-day-list">
              {dayAppointments.length === 0 ? (
                <span className="week-day-empty">No appointments</span>
              ) : (
                dayAppointments.map((appointment) => (
                  <MaterialButton
                    key={appointment.id}
                    type="button"
                    onClick={() => {
                      onSelect(appointment);
                    }}
                  >
                    <time>
                      {appointmentTimeRangeLabel(appointment, clinicTimezone)}
                    </time>
                    <strong>
                      {appointment.patient.name ??
                        appointment.patient.whatsappE164}
                    </strong>
                    <span>{appointment.doctor.name}</span>
                    <small>
                      {appointmentOperationalStatusLabel(appointment)}
                    </small>
                  </MaterialButton>
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function AppointmentList({
  appointments,
  clinicTimezone,
  onSelect,
}: {
  appointments: Appointment[];
  clinicTimezone: string;
  onSelect: (appointment: Appointment) => void;
}) {
  if (appointments.length === 0) {
    return (
      <EmptyWorkbench
        description="Try another date, doctor, or status."
        title="No appointments match"
      />
    );
  }
  return (
    <div className="appointment-table-shell">
      <MaterialTable className="appointment-table-v2">
        <MaterialTableHead>
          <MaterialTableRow>
            <MaterialTableCell component="th" scope="col">
              Time
            </MaterialTableCell>
            <MaterialTableCell component="th" scope="col">
              Patient
            </MaterialTableCell>
            <MaterialTableCell component="th" scope="col">
              Service
            </MaterialTableCell>
            <MaterialTableCell component="th" scope="col">
              Doctor
            </MaterialTableCell>
            <MaterialTableCell component="th" scope="col">
              Status
            </MaterialTableCell>
            <MaterialTableCell component="th" scope="col">
              Source
            </MaterialTableCell>
          </MaterialTableRow>
        </MaterialTableHead>
        <MaterialTableBody>
          {appointments.map((appointment) => (
            <MaterialTableRow
              key={appointment.id}
              tabIndex={0}
              onClick={() => {
                onSelect(appointment);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(appointment);
                }
              }}
            >
              <MaterialTableCell>
                <strong>
                  {appointmentTimeRangeLabel(appointment, clinicTimezone)}
                </strong>
              </MaterialTableCell>
              <MaterialTableCell>
                <strong>
                  {appointment.patient.name ?? appointment.patient.whatsappE164}
                </strong>
                <small>{appointment.patient.whatsappE164}</small>
              </MaterialTableCell>
              <MaterialTableCell>
                {appointment.service?.name ?? 'General appointment'}
              </MaterialTableCell>
              <MaterialTableCell>
                <strong>{appointment.doctor.name}</strong>
                <small>{doctorBookingModeLabel(appointment.bookingMode)}</small>
              </MaterialTableCell>
              <MaterialTableCell>
                <span
                  className={`status-badge ${appointmentOperationalStatusClass(appointment)}`}
                >
                  {appointmentOperationalStatusLabel(appointment)}
                </span>
              </MaterialTableCell>
              <MaterialTableCell>
                {sourceLabel(appointment.source)}
              </MaterialTableCell>
            </MaterialTableRow>
          ))}
        </MaterialTableBody>
      </MaterialTable>
    </div>
  );
}

function EmptyWorkbench({
  description,
  title,
}: {
  description: string;
  title: string;
}) {
  return (
    <div className="collection-state">
      <CalendarDays size={28} />
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

function addDays(value: string, amount: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function shortDateLabel(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${value}T12:00:00Z`));
}

function weekdayLabel(value: string): string {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short' }).format(
    new Date(`${value}T12:00:00Z`),
  );
}

function sourceLabel(source: Appointment['source']): string {
  if (source === 'ADMIN') return 'Staff';
  if (source === 'WHATSAPP_HUMAN') return 'WhatsApp staff';
  return 'WhatsApp bot';
}
