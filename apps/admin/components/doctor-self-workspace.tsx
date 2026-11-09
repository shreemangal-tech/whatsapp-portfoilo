'use client';

import { MaterialPanel } from './ui/material-controls';
import {
  MaterialButton,
  MaterialCard,
  MaterialTable,
  MaterialTableBody,
  MaterialTableCell,
  MaterialTableHead,
  MaterialTableRow,
} from './ui/material-controls';
import {
  CalendarClock,
  CalendarDays,
  CircleAlert,
  ListOrdered,
  LoaderCircle,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  appointmentSchema,
  doctorSchema,
  type Appointment,
  type Doctor,
  type PlanFeatureKey,
} from '@clinic/contracts';

import { ApiRequestError, apiRequest, errorMessage } from '../lib/api-client';
import { dateInTimezone } from '../lib/appointment-view';
import { DoctorLeavePanel } from './doctors/doctor-leave-panel';
import { DoctorSchedulePanel } from './doctors/doctor-schedule-panel';
import { TokenQueuePanel } from './token-queue/token-queue-panel';

type DoctorView =
  'day' | 'appointments' | 'queue' | 'patients' | 'availability';

type State =
  | { status: 'loading' }
  | { message: string; status: 'error' }
  | { appointments: Appointment[]; doctor: Doctor; status: 'ready' };

type AppointmentActionState =
  | { status: 'idle' }
  | { appointmentId: string; status: 'pending' }
  | { message: string; status: 'error' }
  | { message: string; status: 'success' };

const views: readonly {
  icon: typeof CalendarDays;
  id: DoctorView;
  label: string;
}[] = [
  { icon: CalendarDays, id: 'day', label: 'My Day' },
  { icon: CalendarClock, id: 'appointments', label: 'My Appointments' },
  { icon: ListOrdered, id: 'queue', label: 'My Queue' },
  { icon: UserRound, id: 'patients', label: 'My Patients' },
  { icon: Stethoscope, id: 'availability', label: 'My Availability' },
];

const EMPTY_DOCTOR_PLAN_FEATURES: readonly PlanFeatureKey[] = [];

export function DoctorSelfWorkspace({
  clinicId,
  clinicTimezone,
  onDirtyChange,
  onUnauthorized,
  planFeatures = EMPTY_DOCTOR_PLAN_FEATURES,
  token,
}: {
  clinicId: string;
  clinicTimezone: string;
  onDirtyChange?: (dirty: boolean) => void;
  onUnauthorized: () => void;
  planFeatures?: readonly PlanFeatureKey[];
  token: string;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [activeView, setActiveView] = useState<DoctorView>('day');
  const [reload, setReload] = useState(0);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [leaveDirty, setLeaveDirty] = useState(false);
  const [appointmentAction, setAppointmentAction] =
    useState<AppointmentActionState>({ status: 'idle' });
  const access = useMemo(() => ({ clinicId, token }), [clinicId, token]);
  const allowedViews = useMemo(
    () =>
      views.filter(({ id }) =>
        id === 'queue'
          ? planFeatures.includes('token_queue')
          : id === 'availability'
            ? planFeatures.includes('doctor_availability')
            : planFeatures.includes('appointments'),
      ),
    [planFeatures],
  );
  const handleScheduleDirty = useCallback((dirty: boolean) => {
    setScheduleDirty(dirty);
  }, []);
  const handleLeaveDirty = useCallback((dirty: boolean) => {
    setLeaveDirty(dirty);
  }, []);

  const transitionAppointment = useCallback(
    (appointmentId: string, status: 'COMPLETED' | 'NO_SHOW') => {
      setAppointmentAction({ appointmentId, status: 'pending' });
      void apiRequest(
        `/doctor/me/appointments/${appointmentId}/transition`,
        appointmentSchema,
        {
          ...access,
          body: { status },
          method: 'POST',
        },
      )
        .then(() => {
          setAppointmentAction({
            message:
              status === 'COMPLETED'
                ? 'Appointment marked complete.'
                : 'Appointment marked as no-show.',
            status: 'success',
          });
          setReload((value) => value + 1);
        })
        .catch((reason: unknown) => {
          if (reason instanceof ApiRequestError && reason.status === 401) {
            onUnauthorized();
            return;
          }
          setAppointmentAction({
            message: errorMessage(reason),
            status: 'error',
          });
        });
    },
    [access, onUnauthorized],
  );

  useEffect(() => {
    onDirtyChange?.(scheduleDirty || leaveDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [leaveDirty, onDirtyChange, scheduleDirty]);

  useEffect(() => {
    if (!allowedViews.some(({ id }) => id === activeView)) {
      const first = allowedViews.at(0);
      if (first !== undefined) setActiveView(first.id);
    }
  }, [activeView, allowedViews]);

  useEffect(() => {
    if (!planFeatures.includes('doctor_availability')) {
      setState({
        message: 'Your clinic plan does not include the Doctor workspace.',
        status: 'error',
      });
      return;
    }
    const controller = new AbortController();
    setState({ status: 'loading' });
    const requestAccess = { clinicId, signal: controller.signal, token };
    void Promise.all([
      apiRequest('/doctor/me', doctorSchema, requestAccess),
      planFeatures.includes('appointments')
        ? apiRequest('/doctor/me/appointments', appointmentSchema.array(), {
            ...requestAccess,
          })
        : Promise.resolve([]),
    ])
      .then(([doctor, appointments]) => {
        if (!controller.signal.aborted) {
          setState({ appointments, doctor, status: 'ready' });
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setState({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, onUnauthorized, planFeatures, reload, token]);

  if (state.status === 'loading') {
    return (
      <div className="workspace-content">
        <div className="collection-state" role="status">
          <LoaderCircle aria-hidden="true" className="spin" size={24} />
          <p>Loading your Doctor workspace…</p>
        </div>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="workspace-content">
        <div className="collection-state error-collection" role="alert">
          <CircleAlert aria-hidden="true" size={28} />
          <h2>Doctor workspace unavailable</h2>
          <p>{state.message}</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
            type="button"
          >
            Try again
          </MaterialButton>
        </div>
      </div>
    );
  }

  const today = dateInTimezone(new Date(), clinicTimezone);
  const todayAppointments = state.appointments.filter(
    (appointment) =>
      dateInTimezone(
        new Date(appointmentDisplayTime(appointment)),
        clinicTimezone,
      ) === today,
  );
  const patients = uniquePatients(state.appointments);

  return (
    <div className="workspace-content doctor-self-page-v2">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Doctor workspace</p>
          <h1>Welcome, {state.doctor.name}</h1>
          <p>
            {state.doctor.specialization ?? 'General practice'} ·{' '}
            {state.doctor.bookingMode === 'TOKEN_QUEUE'
              ? 'Token queue'
              : 'Scheduled appointments'}
          </p>
        </div>
      </section>

      <nav
        aria-label="Doctor workspace"
        className="doctor-tabs-v2 doctor-self-tabs-v2"
      >
        {allowedViews.map(({ icon: Icon, id, label }) => (
          <MaterialButton
            aria-current={activeView === id ? 'page' : undefined}
            className={activeView === id ? 'active' : ''}
            key={id}
            onClick={() => {
              setActiveView(id);
            }}
            type="button"
          >
            <Icon aria-hidden="true" size={17} /> {label}
          </MaterialButton>
        ))}
      </nav>

      {appointmentAction.status === 'success' && (
        <div aria-live="polite" className="success-banner">
          {appointmentAction.message}
        </div>
      )}
      {appointmentAction.status === 'error' && (
        <div role="alert" className="error-banner">
          {appointmentAction.message}
        </div>
      )}

      {activeView === 'day' ? (
        <>
          <MaterialPanel className="settings-v2-card">
            <div className="settings-v2-card-heading">
              <CalendarDays aria-hidden="true" size={22} />
              <h2>My Day</h2>
              <p className="doctor-self-date-v2">
                <time dateTime={today}>{today}</time> · Only your server-linked
                Doctor profile.
              </p>
            </div>
            <div className="settings-v2-staff-summary">
              <span>
                <strong>{todayAppointments.length}</strong> appointments
              </span>
              <span>
                <strong>
                  {
                    todayAppointments.filter(({ status }) =>
                      ['HELD', 'CONFIRMED'].includes(status),
                    ).length
                  }
                </strong>{' '}
                upcoming
              </span>
              <span>
                <strong>
                  {
                    todayAppointments.filter(
                      ({ status }) => status === 'COMPLETED',
                    ).length
                  }
                </strong>{' '}
                completed
              </span>
            </div>
          </MaterialPanel>
          <AppointmentTable
            appointments={todayAppointments}
            actionState={appointmentAction}
            clinicTimezone={clinicTimezone}
            empty="You have no appointments today."
            title="Today's appointments"
            onTransition={transitionAppointment}
          />
        </>
      ) : activeView === 'appointments' ? (
        <AppointmentTable
          appointments={state.appointments}
          actionState={appointmentAction}
          clinicTimezone={clinicTimezone}
          empty="No appointments match your current Doctor profile."
          title="My appointments"
          onTransition={transitionAppointment}
        />
      ) : activeView === 'queue' ? (
        state.doctor.bookingMode === 'TOKEN_QUEUE' ? (
          <TokenQueuePanel
            clinicId={clinicId}
            clinicTimezone={clinicTimezone}
            date={today}
            doctor={state.doctor}
            onChanged={() => {
              setReload((value) => value + 1);
            }}
            onUnauthorized={onUnauthorized}
            resourcePath="/doctor/me/queue"
            token={token}
          />
        ) : (
          <MaterialPanel className="settings-v2-card">
            <div className="collection-state">
              <ListOrdered aria-hidden="true" size={28} />
              <h2>No token queue for this profile</h2>
              <p>Your clinic has configured you for scheduled appointments.</p>
            </div>
          </MaterialPanel>
        )
      ) : activeView === 'patients' ? (
        <MaterialPanel className="settings-v2-card">
          <div className="settings-v2-card-heading">
            <UserRound aria-hidden="true" size={22} />
            <h2>My patients</h2>
            <p>Patients are derived only from appointments assigned to you.</p>
          </div>
          {patients.length === 0 ? (
            <div className="collection-state">
              <p>No patients are assigned to your Doctor profile.</p>
            </div>
          ) : (
            <>
              <div
                className="doctor-self-mobile-list-v2"
                aria-label="My patients"
              >
                {patients.map((patient) => (
                  <MaterialCard key={patient.id}>
                    <strong>{patient.name ?? 'Patient'}</strong>
                    <span>{patient.whatsappE164}</span>
                    <small>
                      {patient.appointmentCount}{' '}
                      {patient.appointmentCount === 1
                        ? 'appointment'
                        : 'appointments'}
                    </small>
                  </MaterialCard>
                ))}
              </div>
              <div className="settings-v2-staff-table-wrap doctor-self-table-v2">
                <MaterialTable className="settings-v2-staff-table">
                  <MaterialTableHead>
                    <MaterialTableRow>
                      <MaterialTableCell component="th">
                        Patient
                      </MaterialTableCell>
                      <MaterialTableCell component="th">
                        Contact
                      </MaterialTableCell>
                      <MaterialTableCell component="th">
                        Appointments
                      </MaterialTableCell>
                    </MaterialTableRow>
                  </MaterialTableHead>
                  <MaterialTableBody>
                    {patients.map((patient) => (
                      <MaterialTableRow key={patient.id}>
                        <MaterialTableCell>
                          {patient.name ?? 'Patient'}
                        </MaterialTableCell>
                        <MaterialTableCell>
                          {patient.whatsappE164}
                        </MaterialTableCell>
                        <MaterialTableCell>
                          {patient.appointmentCount}
                        </MaterialTableCell>
                      </MaterialTableRow>
                    ))}
                  </MaterialTableBody>
                </MaterialTable>
              </div>
            </>
          )}
        </MaterialPanel>
      ) : (
        <>
          <DoctorSchedulePanel
            access={access}
            canManage
            doctor={state.doctor}
            onDirtyChange={handleScheduleDirty}
            onSaved={() => {
              setReload((value) => value + 1);
            }}
            onUnauthorized={onUnauthorized}
            resourcePath="/doctor/me"
          />
          <DoctorLeavePanel
            access={access}
            canManage
            clinicTimezone={clinicTimezone}
            doctor={state.doctor}
            onDirtyChange={handleLeaveDirty}
            onUnauthorized={onUnauthorized}
            resourcePath="/doctor/me"
          />
        </>
      )}
    </div>
  );
}

function AppointmentTable({
  actionState,
  appointments,
  clinicTimezone,
  empty,
  title,
  onTransition,
}: {
  actionState: AppointmentActionState;
  appointments: Appointment[];
  clinicTimezone: string;
  empty: string;
  title: string;
  onTransition: (
    appointmentId: string,
    status: 'COMPLETED' | 'NO_SHOW',
  ) => void;
}) {
  return (
    <MaterialPanel className="settings-v2-card">
      <div className="settings-v2-card-heading">
        <CalendarClock aria-hidden="true" size={22} />
        <h2>{title}</h2>
        <p>Appointment and contact details only—no clinical notes.</p>
      </div>
      {appointments.length === 0 ? (
        <div className="collection-state">
          <p>{empty}</p>
        </div>
      ) : (
        <>
          <div
            aria-label={`${title} mobile list`}
            className="doctor-self-mobile-list-v2"
          >
            {appointments.map((appointment) => (
              <MaterialCard key={appointment.id}>
                <strong>
                  {appointment.patient.name ?? appointment.patient.whatsappE164}
                </strong>
                <span>
                  {new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: clinicTimezone,
                  }).format(new Date(appointmentDisplayTime(appointment)))}
                </span>
                <small>
                  {appointment.status === 'NO_SHOW'
                    ? 'No-show'
                    : `${appointment.status.slice(0, 1)}${appointment.status
                        .slice(1)
                        .toLowerCase()}`}
                </small>
                {appointment.bookingMode === 'TIME_SLOT' &&
                  appointment.status === 'CONFIRMED' && (
                    <div className="doctor-self-appointment-actions-v2">
                      <MaterialButton
                        disabled={actionState.status === 'pending'}
                        type="button"
                        onClick={() => {
                          onTransition(appointment.id, 'COMPLETED');
                        }}
                      >
                        Complete
                      </MaterialButton>
                      <MaterialButton
                        disabled={actionState.status === 'pending'}
                        type="button"
                        onClick={() => {
                          onTransition(appointment.id, 'NO_SHOW');
                        }}
                      >
                        No-show
                      </MaterialButton>
                    </div>
                  )}
              </MaterialCard>
            ))}
          </div>
          <div className="settings-v2-staff-table-wrap doctor-self-table-v2">
            <MaterialTable className="settings-v2-staff-table">
              <MaterialTableHead>
                <MaterialTableRow>
                  <MaterialTableCell component="th">Patient</MaterialTableCell>
                  <MaterialTableCell component="th">Time</MaterialTableCell>
                  <MaterialTableCell component="th">Status</MaterialTableCell>
                  <MaterialTableCell component="th">Actions</MaterialTableCell>
                </MaterialTableRow>
              </MaterialTableHead>
              <MaterialTableBody>
                {appointments.map((appointment) => (
                  <MaterialTableRow key={appointment.id}>
                    <MaterialTableCell>
                      {appointment.patient.name ??
                        appointment.patient.whatsappE164}
                    </MaterialTableCell>
                    <MaterialTableCell>
                      {new Intl.DateTimeFormat(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: clinicTimezone,
                      }).format(new Date(appointmentDisplayTime(appointment)))}
                    </MaterialTableCell>
                    <MaterialTableCell>
                      {appointment.status.replace('_', ' ')}
                    </MaterialTableCell>
                    <MaterialTableCell>
                      {appointment.bookingMode === 'TIME_SLOT' &&
                      appointment.status === 'CONFIRMED' ? (
                        <div className="doctor-self-appointment-actions-v2">
                          <MaterialButton
                            disabled={actionState.status === 'pending'}
                            type="button"
                            onClick={() => {
                              onTransition(appointment.id, 'COMPLETED');
                            }}
                          >
                            Complete
                          </MaterialButton>
                          <MaterialButton
                            disabled={actionState.status === 'pending'}
                            type="button"
                            onClick={() => {
                              onTransition(appointment.id, 'NO_SHOW');
                            }}
                          >
                            No-show
                          </MaterialButton>
                        </div>
                      ) : (
                        '—'
                      )}
                    </MaterialTableCell>
                  </MaterialTableRow>
                ))}
              </MaterialTableBody>
            </MaterialTable>
          </div>
        </>
      )}
    </MaterialPanel>
  );
}

function appointmentDisplayTime(appointment: Appointment): string {
  return appointment.bookingMode === 'TOKEN_QUEUE' &&
    appointment.tokenQueue !== null
    ? appointment.tokenQueue.session.startsAt
    : appointment.startAt;
}

function uniquePatients(appointments: Appointment[]) {
  const patients = new Map<
    string,
    {
      appointmentCount: number;
      id: string;
      name: string | null;
      whatsappE164: string;
    }
  >();
  for (const appointment of appointments) {
    const current = patients.get(appointment.patient.id);
    patients.set(appointment.patient.id, {
      appointmentCount: (current?.appointmentCount ?? 0) + 1,
      id: appointment.patient.id,
      name: appointment.patient.name,
      whatsappE164: appointment.patient.whatsappE164,
    });
  }
  return [...patients.values()].toSorted((left, right) =>
    (left.name ?? left.whatsappE164).localeCompare(
      right.name ?? right.whatsappE164,
    ),
  );
}
