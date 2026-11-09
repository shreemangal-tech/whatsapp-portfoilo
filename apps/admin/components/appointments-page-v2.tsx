'use client';

import { MaterialPanel } from './ui/material-controls';
import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
  MaterialTextarea,
} from './ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';

import {
  appointmentNotificationDispatchSchema,
  appointmentNotificationStatusSchema,
  appointmentSchema,
  availabilityResponseSchema,
  doctorSchema,
  patientSummarySchema,
  serviceSchema,
  tokenQueueAvailabilitySchema,
  tokenQueueBookingResultSchema,
  type AppointmentNotificationStatus,
  type Appointment,
  type AppointmentStatus,
  type Doctor,
  type PatientSummary,
  type Service,
  type ClinicPermission,
  type PlanFeatureKey,
  clinicPermissionValues,
  planFeatureKeyValues,
} from '@clinic/contracts';

import { clinicAccess } from '../lib/clinic-access';

import {
  appointmentDateTimeLabel,
  appointmentDisplayStart,
  appointmentQuery,
  dateInTimezone,
} from '../lib/appointment-view';
import {
  ApiRequestError,
  apiRequest,
  apiRequestNullable,
  errorMessage,
} from '../lib/api-client';
import {
  formatClinicDateTime,
  formatClinicMoney,
  formatClinicTime,
} from '../lib/clinic-format';
import {
  appointmentOperationalStatusClass,
  appointmentOperationalStatusLabel,
  appointmentDetailActionPolicy,
  doctorBookingModeLabel,
  getActiveDoctors,
  initialDoctorFocus,
} from './appointments/appointments-unified-runtime';
import {
  AppointmentList,
  DaySchedule,
  WeekSchedule,
} from './appointments/appointment-workbench';
import { TokenQueuePanel } from './token-queue/token-queue-panel';
import { SettingsConfirmDialog } from './settings/settings-ui';
import { ModalSurface } from './ui/modal-surface';

type ViewMode = 'day' | 'week' | 'list';
type AppointmentAction = 'cancel' | 'complete' | 'confirm' | 'no-show';
type AppointmentCollection =
  | { status: 'loading' }
  | { status: 'error'; clinicId: string; message: string }
  | {
      status: 'ready';
      appointments: Appointment[];
      clinicId: string;
      doctors: Doctor[];
      hasMore: boolean;
    };
type AvailabilityState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      mode: 'TIME_SLOT';
      slots: {
        endLocalTime: string;
        startAt: string;
        startLocalTime: string;
      }[];
    }
  | {
      status: 'ready';
      mode: 'TOKEN_QUEUE';
      sessions: {
        endsAt: string;
        id: string;
        startsAt: string;
        timezone: string;
      }[];
    };
type PatientSearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; patients: PatientSummary[] };
type NotificationState =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error'; message: string }
  | { status: 'ready'; value: AppointmentNotificationStatus };
type BookingStep = 1 | 2 | 3 | 4 | 5;

const statuses: AppointmentStatus[] = [
  'HELD',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
];
const APPOINTMENT_PAGE_SIZE = 100;

export function AppointmentsPage({
  permissions = clinicPermissionValues,
  planFeatures = planFeatureKeyValues,
  clinicId,
  clinicTimezone,
  onUnauthorized,
  tokenQueueEnabled = true,
  token,
}: {
  permissions?: readonly ClinicPermission[];
  planFeatures?: readonly PlanFeatureKey[];
  clinicId: string;
  clinicTimezone: string;
  onUnauthorized: () => void;
  tokenQueueEnabled?: boolean;
  token: string;
}) {
  const capability = clinicAccess(permissions, planFeatures);
  const [view, setView] = useState<ViewMode>('day');
  const [date, setDate] = useState(() =>
    dateInTimezone(new Date(), clinicTimezone),
  );
  const [doctorId, setDoctorId] = useState('');
  const [status, setStatus] = useState<'' | AppointmentStatus>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [reload, setReload] = useState(0);
  const [collection, setCollection] = useState<AppointmentCollection>({
    status: 'loading',
  });
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const autoFocusedClinicRef = useRef('');
  const bookingOpenerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    autoFocusedClinicRef.current = '';
    setDate(dateInTimezone(new Date(), clinicTimezone));
    setDoctorId('');
    setStatus('');
    setSearchInput('');
    setSearch('');
    setSelected(null);
    setBookingOpen(false);
    setNotice('');
    setLoadingMore(false);
    setCollection({ status: 'loading' });
  }, [clinicId, clinicTimezone]);

  useEffect(() => {
    const normalized = searchInput.trim();
    const timer = window.setTimeout(() => {
      setSearch(normalized.length >= 2 ? normalized : '');
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [searchInput]);

  const range = useMemo<{ from: string; to?: string }>(() => {
    if (view === 'list') return { from: date };
    if (view === 'day') return { from: date, to: date };
    const from = startOfWeek(date);
    return { from, to: addDays(from, 6) };
  }, [date, view]);
  const queryIdentity = [
    clinicId,
    range.from,
    range.to ?? '',
    doctorId,
    status,
    search,
  ].join('|');
  const queryIdentityRef = useRef(queryIdentity);
  queryIdentityRef.current = queryIdentity;

  useEffect(() => {
    const controller = new AbortController();
    setCollection((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    const query = new URLSearchParams(
      appointmentQuery({
        dateFrom: range.from,
        dateTo: range.to,
        doctorId,
        search,
        status,
      }),
    );
    query.set('limit', String(APPOINTMENT_PAGE_SIZE));
    const access = { clinicId, signal: controller.signal, token };
    const requestIdentity = queryIdentity;
    void Promise.all([
      apiRequest(
        `/appointments?${query.toString()}`,
        appointmentSchema.array(),
        access,
      ),
      capability.doctors
        ? apiRequest('/doctors', doctorSchema.array(), access)
        : Promise.resolve([] as Doctor[]),
    ])
      .then(([appointments, doctors]) => {
        if (queryIdentityRef.current !== requestIdentity) return;
        setCollection({
          appointments,
          clinicId,
          doctors,
          hasMore: appointments.length === APPOINTMENT_PAGE_SIZE,
          status: 'ready',
        });
        setSelected((current) =>
          current === null
            ? null
            : (appointments.find(({ id }) => id === current.id) ?? current),
        );
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (queryIdentityRef.current !== requestIdentity) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setCollection({
          clinicId,
          message: errorMessage(reason),
          status: 'error',
        });
      });
    return () => {
      controller.abort();
    };
  }, [
    capability.doctors,
    clinicId,
    doctorId,
    onUnauthorized,
    range.from,
    range.to,
    reload,
    search,
    status,
    token,
  ]);

  const today = dateInTimezone(new Date(), clinicTimezone);
  const currentCollection =
    collection.status === 'ready' && collection.clinicId === clinicId
      ? collection
      : null;
  const currentError =
    collection.status === 'error' && collection.clinicId === clinicId
      ? collection
      : null;
  const appointments = currentCollection?.appointments ?? [];
  const doctors = currentCollection?.doctors ?? [];
  // Historical appointments remain visible after a queue entitlement is removed.
  const workspaceDoctors = doctors;
  const activeDoctors = useMemo(
    () => getActiveDoctors(workspaceDoctors),
    [workspaceDoctors],
  );
  const inactiveDoctors = useMemo(
    () => workspaceDoctors.filter(({ isActive }) => !isActive),
    [workspaceDoctors],
  );
  const selectedDoctor = workspaceDoctors.find(
    (doctor) => doctor.id === doctorId,
  );
  const selectedQueueDoctor =
    selectedDoctor?.isActive === true &&
    selectedDoctor.bookingMode === 'TOKEN_QUEUE'
      ? selectedDoctor
      : undefined;
  const tokenQueueDoctors = activeDoctors.filter(
    ({ bookingMode }) => bookingMode === 'TOKEN_QUEUE',
  );
  const timeSlotDoctors = activeDoctors.filter(
    ({ bookingMode }) => bookingMode === 'TIME_SLOT',
  );
  const activeCount = appointments.filter(({ status: appointmentStatus }) =>
    ['HELD', 'CONFIRMED'].includes(appointmentStatus),
  ).length;

  useEffect(() => {
    if (
      currentCollection === null ||
      autoFocusedClinicRef.current === clinicId
    ) {
      return;
    }
    autoFocusedClinicRef.current = clinicId;
    const nextDoctorId = initialDoctorFocus(workspaceDoctors);
    if (nextDoctorId === '') return;
    setDoctorId(nextDoctorId);
    setStatus('');
    setView('day');
    setDate(today);
  }, [clinicId, currentCollection, today, workspaceDoctors]);

  useEffect(() => {
    if (
      currentCollection !== null &&
      doctorId !== '' &&
      !workspaceDoctors.some(({ id }) => id === doctorId)
    ) {
      setDoctorId('');
      setStatus('');
      setView('day');
    }
  }, [currentCollection, doctorId, workspaceDoctors]);

  async function loadMoreAppointments(): Promise<void> {
    if (
      currentCollection === null ||
      !currentCollection.hasMore ||
      loadingMore
    ) {
      return;
    }
    const cursor = currentCollection.appointments.at(-1)?.id;
    if (cursor === undefined) return;
    setLoadingMore(true);
    const requestIdentity = queryIdentity;
    const query = new URLSearchParams(
      appointmentQuery({
        dateFrom: range.from,
        dateTo: range.to,
        doctorId,
        search,
        status,
      }),
    );
    query.set('cursor', cursor);
    query.set('limit', String(APPOINTMENT_PAGE_SIZE));
    try {
      const next = await apiRequest(
        `/appointments?${query.toString()}`,
        appointmentSchema.array(),
        { clinicId, token },
      );
      if (queryIdentityRef.current !== requestIdentity) return;
      setCollection((current) => {
        if (
          current.status !== 'ready' ||
          current.clinicId !== clinicId ||
          queryIdentityRef.current !== requestIdentity
        ) {
          return current;
        }
        const existingIds = new Set(current.appointments.map(({ id }) => id));
        return {
          ...current,
          appointments: [
            ...current.appointments,
            ...next.filter(({ id }) => !existingIds.has(id)),
          ],
          hasMore: next.length === APPOINTMENT_PAGE_SIZE,
        };
      });
    } catch (reason: unknown) {
      if (reason instanceof ApiRequestError && reason.status === 401) {
        onUnauthorized();
      } else {
        setNotice(
          `More appointments could not be loaded: ${errorMessage(reason)}`,
        );
      }
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="workspace-content appointments-page-v2 appointments-unified">
      <section className="page-heading appointments-v2-heading">
        <div>
          <p className="section-kicker">Reception</p>
          <h1>Appointments</h1>
          <p>Run timed appointments and token queues from one workspace.</p>
        </div>
        <MaterialButton
          variant="contained"
          color="primary"
          className="primary-action-button"
          disabled={!capability.book}
          title={
            capability.book
              ? undefined
              : 'Booking requires appointment, doctor, service, patient and schedule access. Ask your clinic owner to review access.'
          }
          type="button"
          onClick={(event) => {
            bookingOpenerRef.current = event.currentTarget;
            setBookingOpen(true);
          }}
        >
          <Plus size={17} /> Book appointment
        </MaterialButton>
      </section>

      {currentCollection !== null && (
        <section
          aria-label="Doctor work areas"
          className="appointments-doctor-workspaces"
        >
          <div className="appointments-doctor-workspaces-copy">
            <p className="section-kicker">
              {view === 'week'
                ? weekLabel(range.from, range.to ?? range.from)
                : view === 'list'
                  ? `Upcoming from ${shortDateLabel(date)}`
                  : date === today
                    ? "Today's work"
                    : dayLabel(date)}
            </p>
            <strong>
              {activeDoctors.length === 0
                ? 'No active doctors'
                : `${String(activeDoctors.length)} active ${activeDoctors.length === 1 ? 'doctor' : 'doctors'}`}
            </strong>
            <span>
              {`${String(timeSlotDoctors.length)} time-slot · ${String(tokenQueueDoctors.length)} token-queue`}
            </span>
          </div>
          <div className="appointments-doctor-tabs">
            <MaterialButton
              aria-pressed={doctorId === ''}
              className={doctorId === '' ? 'active' : ''}
              type="button"
              onClick={() => {
                setDoctorId('');
                setStatus('');
                setView('day');
              }}
            >
              <strong>All doctors</strong>
              <small>Clinic view</small>
            </MaterialButton>
            {activeDoctors.map((doctor) => (
              <MaterialButton
                aria-pressed={doctorId === doctor.id}
                className={doctorId === doctor.id ? 'active' : ''}
                key={doctor.id}
                type="button"
                onClick={() => {
                  setDoctorId(doctor.id);
                  setStatus('');
                  setView('day');
                }}
              >
                <strong>{doctor.name}</strong>
                <small>{doctorBookingModeLabel(doctor.bookingMode)}</small>
              </MaterialButton>
            ))}
          </div>
        </section>
      )}

      <section
        aria-label="Appointment controls"
        className="appointments-v2-toolbar"
      >
        <div className="date-navigator">
          <MaterialButton
            aria-label={view === 'week' ? 'Previous week' : 'Previous day'}
            type="button"
            onClick={() => {
              setDate((current) => addDays(current, view === 'week' ? -7 : -1));
            }}
          >
            <ChevronLeft size={18} />
          </MaterialButton>
          <MaterialButton
            className="date-current-button"
            type="button"
            onClick={() => {
              setDate(today);
            }}
          >
            Today
          </MaterialButton>
          <MaterialButton
            aria-label={view === 'week' ? 'Next week' : 'Next day'}
            type="button"
            onClick={() => {
              setDate((current) => addDays(current, view === 'week' ? 7 : 1));
            }}
          >
            <ChevronRight size={18} />
          </MaterialButton>
          <label className="date-picker-control">
            <CalendarDays size={17} />
            <span>
              {view === 'week'
                ? weekLabel(range.from, range.to ?? range.from)
                : view === 'list'
                  ? `Upcoming from ${shortDateLabel(date)}`
                  : dayLabel(date)}
            </span>
            <MaterialInput
              aria-label="Appointment date"
              type="date"
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
              }}
            />
          </label>
        </div>

        <div aria-label="Appointment view" className="view-segmented">
          {(['day', 'week', 'list'] as const).map((item) => (
            <MaterialButton
              aria-pressed={view === item}
              className={view === item ? 'active' : ''}
              key={item}
              type="button"
              onClick={() => {
                setView(item);
              }}
            >
              {item === 'list' ? 'Upcoming' : capitalize(item)}
            </MaterialButton>
          ))}
        </div>

        <label className="appointments-compact-filter appointments-search-filter">
          <span>Search</span>
          <span className="appointments-board-search clinic-field-frame">
            <Search aria-hidden="true" size={17} />
            <MaterialInput
              placeholder="Patient, mobile or booking reference"
              type="search"
              value={searchInput}
              onChange={(event) => {
                setSearchInput(event.target.value);
              }}
            />
            {searchInput !== '' && (
              <MaterialButton
                aria-label="Clear appointment search"
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearch('');
                }}
              >
                <X size={15} />
              </MaterialButton>
            )}
          </span>
        </label>

        <label className="appointments-compact-filter">
          <span>Doctor</span>
          <MaterialSelect
            value={doctorId}
            onChange={(event) => {
              setDoctorId(event.target.value);
            }}
          >
            <option value="">All doctors</option>
            <optgroup label="Active doctors">
              {activeDoctors.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {doctor.name} · {doctorBookingModeLabel(doctor.bookingMode)}
                </option>
              ))}
            </optgroup>
            {inactiveDoctors.length > 0 && (
              <optgroup label="Inactive doctors · history">
                {inactiveDoctors.map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>
                    {doctor.name} · Inactive
                  </option>
                ))}
              </optgroup>
            )}
          </MaterialSelect>
        </label>

        <label className="appointments-compact-filter">
          <span>Status</span>
          <MaterialSelect
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as '' | AppointmentStatus);
            }}
          >
            <option value="">All statuses</option>
            {statuses.map((item) => (
              <option key={item} value={item}>
                {statusLabel(item)}
              </option>
            ))}
          </MaterialSelect>
        </label>

        <MaterialButton
          variant="outlined"
          color="secondary"
          className="refresh-button appointments-refresh"
          type="button"
          onClick={() => {
            setReload((value) => value + 1);
          }}
        >
          <RefreshCw size={17} /> Refresh
        </MaterialButton>
      </section>

      <div aria-live="polite" className="appointments-v2-summary">
        <span>{appointments.length} shown</span>
        <span>{activeCount} active</span>
        <span>
          {!capability.doctors
            ? 'Doctor access unavailable'
            : selectedDoctor === undefined
              ? `${String(activeDoctors.length)} active doctors`
              : `${selectedDoctor.name} · ${doctorBookingModeLabel(selectedDoctor.bookingMode)}`}
        </span>
        {selectedQueueDoctor !== undefined && view !== 'day' && (
          <MaterialButton
            className="plain-action-link"
            type="button"
            onClick={() => {
              setView('day');
              setDate(today);
              setStatus('');
            }}
          >
            Open live queue
          </MaterialButton>
        )}
        {notice !== '' && <strong>{notice}</strong>}
      </div>

      {capability.queueRead &&
        selectedQueueDoctor !== undefined &&
        view === 'day' && (
          <div className="appointments-live-queue">
            <div className="appointments-live-queue-note">
              <strong>Token queue</strong>
              <span>
                Live sessions allow call, complete and no-show actions while
                preserving token order.
              </span>
            </div>
            <TokenQueuePanel
              canWrite={capability.queueWrite}
              clinicId={clinicId}
              clinicTimezone={clinicTimezone}
              date={date}
              doctor={selectedQueueDoctor}
              onChanged={() => {
                setReload((value) => value + 1);
              }}
              onUnauthorized={onUnauthorized}
              token={token}
            />
          </div>
        )}

      {currentCollection === null ? (
        currentError === null ? (
          <AppointmentsLoading />
        ) : (
          <AppointmentsError
            message={currentError.message}
            onRetry={() => {
              setReload((value) => value + 1);
            }}
          />
        )
      ) : view === 'day' && capability.doctors ? (
        <DaySchedule
          canBook={capability.book}
          appointments={currentCollection.appointments}
          clinicTimezone={clinicTimezone}
          doctors={workspaceDoctors}
          selectedDoctorId={doctorId}
          onSelect={setSelected}
          onBookForDoctor={(nextDoctorId, opener) => {
            bookingOpenerRef.current = opener;
            setDoctorId(nextDoctorId);
            setBookingOpen(true);
          }}
        />
      ) : view === 'week' ? (
        <WeekSchedule
          appointments={currentCollection.appointments}
          clinicTimezone={clinicTimezone}
          from={range.from}
          onSelect={setSelected}
        />
      ) : (
        <AppointmentList
          appointments={currentCollection.appointments}
          clinicTimezone={clinicTimezone}
          onSelect={setSelected}
        />
      )}

      {currentCollection !== null && currentCollection.hasMore && (
        <div className="appointments-v2-summary">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="refresh-button"
            disabled={loadingMore}
            type="button"
            onClick={() => void loadMoreAppointments()}
          >
            {loadingMore ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <ChevronRight size={17} />
            )}
            {loadingMore ? 'Loading…' : 'Load more appointments'}
          </MaterialButton>
        </div>
      )}

      {!capability.doctors && currentCollection !== null && (
        <p role="status">
          Doctor filters are unavailable with your current plan or staff
          permissions. Existing appointments are shown below their recorded
          doctor names.
        </p>
      )}

      {bookingOpen && capability.book && (
        <BookingDrawer
          canCreatePatient={capability.patientWrite}
          canBookQueue={
            tokenQueueEnabled && capability.queueRead && capability.queueWrite
          }
          clinicId={clinicId}
          clinicTimezone={clinicTimezone}
          doctors={workspaceDoctors}
          initialDate={date}
          initialDoctorId={doctorId}
          returnFocusTo={bookingOpenerRef.current}
          onClose={() => {
            setBookingOpen(false);
          }}
          onCreated={(appointment) => {
            setBookingOpen(false);
            setSelected(appointment);
            setNotice(
              `Appointment ${appointment.bookingReference} created. WhatsApp link delivery is being checked separately.`,
            );
            setReload((value) => value + 1);
          }}
          onUnauthorized={onUnauthorized}
          token={token}
        />
      )}

      {selected !== null && (
        <AppointmentDetailDrawer
          canWrite={capability.appointmentsWrite}
          canReadSchedule={capability.schedule}
          appointment={selected}
          clinicId={clinicId}
          clinicTimezone={clinicTimezone}
          onChanged={(appointment, message) => {
            setSelected(appointment);
            setNotice(message);
            setReload((value) => value + 1);
          }}
          onClose={() => {
            setSelected(null);
          }}
          onOpenQueue={() => {
            setDate(
              dateInTimezone(
                new Date(appointmentDisplayStart(selected)),
                clinicTimezone,
              ),
            );
            setDoctorId(selected.doctor.id);
            setStatus('');
            setView('day');
            setSelected(null);
          }}
          onUnauthorized={onUnauthorized}
          tokenQueueEnabled={tokenQueueEnabled}
          token={token}
        />
      )}
    </div>
  );
}

function BookingDrawer({
  canCreatePatient,
  canBookQueue,
  clinicId,
  clinicTimezone,
  doctors,
  initialDate,
  initialDoctorId,
  onClose,
  onCreated,
  onUnauthorized,
  returnFocusTo,
  token,
}: {
  canCreatePatient: boolean;
  canBookQueue: boolean;
  clinicId: string;
  clinicTimezone: string;
  doctors: Doctor[];
  initialDate: string;
  initialDoctorId: string;
  onClose: () => void;
  onCreated: (appointment: Appointment) => void;
  onUnauthorized: () => void;
  returnFocusTo: HTMLButtonElement | null;
  token: string;
}) {
  const [services, setServices] = useState<Service[]>([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientSearch, setPatientSearch] = useState<PatientSearchState>({
    status: 'idle',
  });
  const [selectedPatient, setSelectedPatient] = useState<PatientSummary | null>(
    null,
  );
  const [addingPatient, setAddingPatient] = useState(false);
  const [patientForm, setPatientForm] = useState({
    email: '',
    name: '',
    whatsappE164: '',
  });
  const [patientPending, setPatientPending] = useState(false);
  const [patientError, setPatientError] = useState('');
  const [activePatientIndex, setActivePatientIndex] = useState(0);
  const [patientResultsDismissed, setPatientResultsDismissed] = useState(false);
  const [availability, setAvailability] = useState<AvailabilityState>({
    status: 'idle',
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [bookingStep, setBookingStep] = useState<BookingStep>(1);
  const [confirmClose, setConfirmClose] = useState(false);
  const [discardConfirmed, setDiscardConfirmed] = useState(false);
  const [form, setForm] = useState({
    date: initialDate,
    doctorId: initialDoctorId,
    queueSessionId: '',
    serviceId: '',
    startAt: '',
  });

  useEffect(() => {
    const controller = new AbortController();
    setServicesLoading(true);
    void apiRequest('/services', serviceSchema.array(), {
      clinicId,
      signal: controller.signal,
      token,
    })
      .then((records) => {
        setServices(records.filter(({ isActive }) => isActive));
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setError(errorMessage(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setServicesLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, onUnauthorized, token]);

  useEffect(() => {
    const query = patientQuery.trim();
    if (query.length < 2 || selectedPatient !== null) {
      setPatientSearch({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setPatientSearch({ status: 'loading' });
      void apiRequest(
        `/patients?search=${encodeURIComponent(query)}`,
        patientSummarySchema.array(),
        { clinicId, signal: controller.signal, token },
      )
        .then((patients) => {
          setPatientSearch({
            patients: patients.slice(0, 10),
            status: 'ready',
          });
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return;
          if (isUnauthorized(reason)) {
            onUnauthorized();
            return;
          }
          setPatientSearch({ message: errorMessage(reason), status: 'error' });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [clinicId, onUnauthorized, patientQuery, selectedPatient, token]);

  const selectedService = services.find(({ id }) => id === form.serviceId);
  const eligibleDoctorIds = new Set(
    selectedService?.doctors
      .filter(({ isActive }) => isActive)
      .map(({ id }) => id) ?? [],
  );
  const eligibleDoctors = doctors.filter(
    ({ id, isActive, bookingMode }) =>
      isActive &&
      eligibleDoctorIds.has(id) &&
      (bookingMode !== 'TOKEN_QUEUE' || canBookQueue),
  );
  const selectedDoctor = eligibleDoctors.find(({ id }) => id === form.doctorId);
  const availabilitySelected =
    selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
      ? form.queueSessionId !== ''
      : form.startAt !== '';
  const bookingDirty =
    selectedPatient !== null ||
    patientQuery.trim() !== '' ||
    addingPatient ||
    Object.values(patientForm).some((value) => value.trim() !== '') ||
    form.serviceId !== '' ||
    form.startAt !== '' ||
    form.queueSessionId !== '';
  const canAdvance =
    (bookingStep === 1 && selectedPatient !== null) ||
    (bookingStep === 2 && form.serviceId !== '') ||
    (bookingStep === 3 && selectedDoctor !== undefined) ||
    (bookingStep === 4 && availabilitySelected);

  useEffect(() => {
    if (patientSearch.status !== 'ready') return;
    setActivePatientIndex((current) =>
      Math.min(current, Math.max(0, patientSearch.patients.length - 1)),
    );
  }, [patientSearch]);

  useEffect(() => {
    if (!discardConfirmed) return;
    const timeout = window.setTimeout(onClose, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [discardConfirmed, onClose]);

  useEffect(() => {
    if (
      form.serviceId === '' ||
      form.doctorId === '' ||
      form.date === '' ||
      (selectedDoctor?.bookingMode === 'TOKEN_QUEUE' &&
        selectedPatient === null)
    ) {
      setAvailability({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    setAvailability({ status: 'loading' });
    setForm((current) => ({
      ...current,
      queueSessionId: '',
      startAt: '',
    }));
    const load =
      selectedDoctor?.bookingMode === 'TOKEN_QUEUE' && selectedPatient !== null
        ? apiRequest(
            `/token-queue/availability?${new URLSearchParams({
              doctorId: form.doctorId,
              localDate: form.date,
              patientId: selectedPatient.id,
              serviceId: form.serviceId,
            }).toString()}`,
            tokenQueueAvailabilitySchema,
            { clinicId, signal: controller.signal, token },
          ).then((response) => {
            const sessions = response.sessions.filter(
              ({ available }) => available,
            );
            setAvailability(
              sessions.length === 0
                ? { status: 'empty' }
                : { mode: 'TOKEN_QUEUE', sessions, status: 'ready' },
            );
          })
        : apiRequest(
            `/availability?${new URLSearchParams({
              date: form.date,
              doctorId: form.doctorId,
              serviceId: form.serviceId,
            }).toString()}`,
            availabilityResponseSchema,
            { clinicId, signal: controller.signal, token },
          ).then((response) => {
            setAvailability(
              response.slots.length === 0
                ? { status: 'empty' }
                : {
                    mode: 'TIME_SLOT',
                    slots: response.slots,
                    status: 'ready',
                  },
            );
          });
    void load.catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (isUnauthorized(reason)) {
        onUnauthorized();
        return;
      }
      setAvailability({ message: errorMessage(reason), status: 'error' });
    });
    return () => {
      controller.abort();
    };
  }, [
    clinicId,
    form.date,
    form.doctorId,
    form.serviceId,
    onUnauthorized,
    selectedDoctor?.bookingMode,
    selectedPatient,
    token,
  ]);

  function createPatient(): void {
    if (
      patientForm.name.trim() === '' ||
      patientForm.whatsappE164.trim() === ''
    ) {
      setPatientError('Enter the patient name and WhatsApp number.');
      return;
    }
    setPatientPending(true);
    setPatientError('');
    void apiRequest('/patients', patientSummarySchema, {
      body: {
        email:
          patientForm.email.trim() === ''
            ? undefined
            : patientForm.email.trim(),
        name: patientForm.name.trim(),
        whatsappE164: patientForm.whatsappE164.trim(),
      },
      clinicId,
      method: 'POST',
      token,
    })
      .then((patient) => {
        choosePatient(patient);
        setAddingPatient(false);
        setPatientForm({ email: '', name: '', whatsappE164: '' });
      })
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setPatientError(errorMessage(reason));
      })
      .finally(() => {
        setPatientPending(false);
      });
  }

  function choosePatient(patient: PatientSummary): void {
    setSelectedPatient(patient);
    setPatientQuery(patient.name ?? patient.whatsappE164);
    setPatientResultsDismissed(true);
  }

  function requestClose(): void {
    if (pending || patientPending) return;
    if (bookingDirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }

  function advanceBooking(): void {
    if (!canAdvance) return;
    setError('');
    setBookingStep((bookingStep + 1) as BookingStep);
  }

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (bookingStep < 5) {
      advanceBooking();
      return;
    }
    if (selectedPatient === null) {
      setError('Choose a patient before creating the appointment.');
      return;
    }
    setPending(true);
    setError('');
    const create =
      selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
        ? apiRequest('/token-queue/bookings', tokenQueueBookingResultSchema, {
            body: {
              patientId: selectedPatient.id,
              queueSessionId: form.queueSessionId,
              serviceId: form.serviceId,
            },
            clinicId,
            method: 'POST',
            token,
          }).then((result) =>
            apiRequest(
              `/appointments/${result.appointmentId}`,
              appointmentSchema,
              {
                clinicId,
                token,
              },
            ),
          )
        : apiRequest('/appointments', appointmentSchema, {
            body: {
              doctorId: form.doctorId,
              patientId: selectedPatient.id,
              serviceId: form.serviceId,
              startAt: form.startAt,
            },
            clinicId,
            method: 'POST',
            token,
          });
    void create
      .then(onCreated)
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setError(errorMessage(reason));
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <ModalSurface
      ariaLabelledBy="booking-drawer-title"
      className="desktop-drawer desktop-drawer-wide booking-drawer"
      onClose={requestClose}
      returnFocusTo={returnFocusTo}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">Appointments</p>
          <h2 id="booking-drawer-title">Book appointment</h2>
          <p>
            Choose the patient, service and doctor. We will show the correct
            time-slot or token-queue availability.
          </p>
        </div>
        <MaterialButton
          aria-label="Close booking"
          className="icon-button"
          disabled={pending || patientPending}
          type="button"
          onClick={requestClose}
        >
          <X size={19} />
        </MaterialButton>
      </header>

      <form className="desktop-drawer-form" onSubmit={submit}>
        <ol aria-label="Booking progress" className="booking-progress">
          {[
            'Patient',
            'Service',
            'Doctor',
            selectedDoctor?.bookingMode === 'TOKEN_QUEUE' ? 'Session' : 'Time',
            'Review',
          ].map((label, index) => {
            const number = (index + 1) as BookingStep;
            return (
              <li
                className={
                  number === bookingStep
                    ? 'active'
                    : number < bookingStep
                      ? 'complete'
                      : ''
                }
                key={`${String(number)}-${label}`}
              >
                <MaterialButton
                  aria-current={number === bookingStep ? 'step' : undefined}
                  disabled={number >= bookingStep}
                  type="button"
                  onClick={() => {
                    setBookingStep(number);
                  }}
                >
                  <span>{number}</span>
                  {label}
                </MaterialButton>
              </li>
            );
          })}
        </ol>
        <div className="desktop-drawer-body booking-drawer-body">
          <section className="booking-step" hidden={bookingStep !== 1}>
            <StepHeading number="1" title="Patient" />
            {selectedPatient === null ? (
              <>
                <label className="booking-patient-search">
                  <span>Search patient</span>
                  <div className="clinic-field-frame">
                    <Search size={17} />
                    <MaterialInput
                      autoFocus
                      aria-activedescendant={
                        patientSearch.status === 'ready' &&
                        !patientResultsDismissed &&
                        patientSearch.patients[activePatientIndex] !== undefined
                          ? `booking-patient-option-${patientSearch.patients[activePatientIndex].id}`
                          : undefined
                      }
                      aria-autocomplete="list"
                      aria-controls="booking-patient-results"
                      aria-expanded={
                        patientSearch.status === 'ready' &&
                        !patientResultsDismissed
                      }
                      role="combobox"
                      placeholder="Name, phone, or email"
                      value={patientQuery}
                      onChange={(event) => {
                        setPatientQuery(event.target.value);
                        setPatientResultsDismissed(false);
                        setActivePatientIndex(0);
                      }}
                      onKeyDown={(event) => {
                        if (
                          patientSearch.status !== 'ready' ||
                          patientResultsDismissed
                        ) {
                          return;
                        }
                        const count = patientSearch.patients.length;
                        if (event.key === 'ArrowDown' && count > 0) {
                          event.preventDefault();
                          setActivePatientIndex(
                            (current) => (current + 1) % count,
                          );
                        } else if (event.key === 'ArrowUp' && count > 0) {
                          event.preventDefault();
                          setActivePatientIndex(
                            (current) => (current - 1 + count) % count,
                          );
                        } else if (event.key === 'Enter' && count > 0) {
                          event.preventDefault();
                          const patient =
                            patientSearch.patients[activePatientIndex];
                          if (patient !== undefined) choosePatient(patient);
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          setPatientResultsDismissed(true);
                        }
                      }}
                    />
                  </div>
                </label>
                {patientQuery.trim().length > 0 &&
                  patientQuery.trim().length < 2 && (
                    <small className="field-help">
                      Type at least 2 characters.
                    </small>
                  )}
                {patientSearch.status === 'loading' && (
                  <div className="inline-loading">
                    <LoaderCircle className="spin" size={16} /> Searching
                    patients…
                  </div>
                )}
                {patientSearch.status === 'error' && (
                  <div className="inline-error" role="alert">
                    <CircleAlert size={16} /> {patientSearch.message}
                  </div>
                )}
                {patientSearch.status === 'ready' &&
                  !patientResultsDismissed && (
                    <div
                      aria-label="Matching patients"
                      className="patient-combobox-results"
                      id="booking-patient-results"
                      role="listbox"
                    >
                      {patientSearch.patients.length === 0 ? (
                        <span aria-disabled="true" role="option">
                          No existing patients match this search.
                        </span>
                      ) : (
                        patientSearch.patients.map((patient, index) => (
                          <MaterialButton
                            aria-selected={index === activePatientIndex}
                            id={`booking-patient-option-${patient.id}`}
                            key={patient.id}
                            role="option"
                            tabIndex={-1}
                            type="button"
                            onClick={() => {
                              choosePatient(patient);
                            }}
                            onMouseEnter={() => {
                              setActivePatientIndex(index);
                            }}
                          >
                            <strong>{patient.name ?? 'Unnamed patient'}</strong>
                            <span>{patient.whatsappE164}</span>
                            <small>
                              {patient.nextAppointmentAt !== null
                                ? `Next ${formatClinicDateTime(
                                    patient.nextAppointmentAt,
                                    clinicTimezone,
                                  )}`
                                : patient.lastAppointmentAt !== null
                                  ? `Last visit ${formatClinicDateTime(
                                      patient.lastAppointmentAt,
                                      clinicTimezone,
                                    )}`
                                  : 'No appointments yet'}
                            </small>
                          </MaterialButton>
                        ))
                      )}
                    </div>
                  )}
                <MaterialButton
                  className="plain-action-link"
                  disabled={!canCreatePatient}
                  title={
                    canCreatePatient
                      ? undefined
                      : 'Patient creation is not included in your staff permissions.'
                  }
                  type="button"
                  onClick={() => {
                    setAddingPatient(true);
                  }}
                >
                  <Plus size={16} /> Create new patient
                </MaterialButton>
              </>
            ) : (
              <div className="selected-patient-card">
                <div>
                  <strong>{selectedPatient.name ?? 'Unnamed patient'}</strong>
                  <span>{selectedPatient.whatsappE164}</span>
                  {selectedPatient.email !== null && (
                    <small>{selectedPatient.email}</small>
                  )}
                </div>
                <MaterialButton
                  type="button"
                  onClick={() => {
                    setSelectedPatient(null);
                    setPatientQuery('');
                  }}
                >
                  Change
                </MaterialButton>
              </div>
            )}
          </section>

          {canCreatePatient &&
            bookingStep === 1 &&
            addingPatient &&
            selectedPatient === null && (
              <section className="inline-create-patient">
                <div className="inline-create-patient-heading">
                  <strong>Create new patient</strong>
                  <MaterialButton
                    aria-label="Close new patient form"
                    type="button"
                    onClick={() => {
                      setAddingPatient(false);
                    }}
                  >
                    <X size={16} />
                  </MaterialButton>
                </div>
                <div className="inline-create-patient-fields">
                  <label>
                    <span>Name</span>
                    <MaterialInput
                      required
                      maxLength={160}
                      value={patientForm.name}
                      onChange={(event) => {
                        setPatientForm({
                          ...patientForm,
                          name: event.target.value,
                        });
                      }}
                    />
                  </label>
                  <label>
                    <span>Mobile / WhatsApp number</span>
                    <MaterialInput
                      required
                      placeholder="+919876543210"
                      value={patientForm.whatsappE164}
                      onChange={(event) => {
                        setPatientForm({
                          ...patientForm,
                          whatsappE164: event.target.value,
                        });
                      }}
                    />
                  </label>
                  <label>
                    <span>Email (optional)</span>
                    <MaterialInput
                      type="email"
                      value={patientForm.email}
                      onChange={(event) => {
                        setPatientForm({
                          ...patientForm,
                          email: event.target.value,
                        });
                      }}
                    />
                  </label>
                </div>
                {patientError !== '' && (
                  <div className="inline-error">
                    <CircleAlert size={16} /> {patientError}
                  </div>
                )}
                <div className="inline-create-actions">
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-button"
                    type="button"
                    onClick={() => {
                      setAddingPatient(false);
                    }}
                  >
                    Cancel
                  </MaterialButton>
                  <MaterialButton
                    variant="contained"
                    color="primary"
                    className="primary-action-button"
                    disabled={patientPending}
                    type="button"
                    onClick={createPatient}
                  >
                    {patientPending ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <Plus size={16} />
                    )}
                    {patientPending ? 'Creating…' : 'Create & use patient'}
                  </MaterialButton>
                </div>
              </section>
            )}

          <section className="booking-step" hidden={bookingStep !== 2}>
            <StepHeading number="2" title="Service" />
            {servicesLoading ? (
              <div className="inline-loading">
                <LoaderCircle className="spin" size={16} /> Loading services…
              </div>
            ) : services.length === 0 ? (
              <div className="availability-empty" role="status">
                <strong>No active services are available.</strong>
                <span>
                  Configure an active service and doctor assignment before
                  creating an appointment.
                </span>
              </div>
            ) : (
              <label>
                <span>Service</span>
                <MaterialSelect
                  required
                  value={form.serviceId}
                  onChange={(event) => {
                    const serviceId = event.target.value;
                    const service = services.find(({ id }) => id === serviceId);
                    const activeAssignedDoctors =
                      service?.doctors.filter(({ isActive }) => isActive) ?? [];
                    const compatible = new Set(
                      activeAssignedDoctors.map(({ id }) => id),
                    );
                    setForm((current) => ({
                      ...current,
                      doctorId: compatible.has(current.doctorId)
                        ? current.doctorId
                        : activeAssignedDoctors.length === 1
                          ? (activeAssignedDoctors[0]?.id ?? '')
                          : '',
                      serviceId,
                      queueSessionId: '',
                      startAt: '',
                    }));
                  }}
                >
                  <option value="">Choose service</option>
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name} · {service.durationMinutes} min
                    </option>
                  ))}
                </MaterialSelect>
              </label>
            )}
          </section>

          <section className="booking-step" hidden={bookingStep !== 3}>
            <StepHeading number="3" title="Doctor" />
            <label>
              <span>Doctor</span>
              <MaterialSelect
                required
                disabled={form.serviceId === ''}
                value={form.doctorId}
                onChange={(event) => {
                  setForm({
                    ...form,
                    doctorId: event.target.value,
                    queueSessionId: '',
                    startAt: '',
                  });
                }}
              >
                <option value="">Choose doctor</option>
                {eligibleDoctors.map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>
                    {doctor.name} · {doctorBookingModeLabel(doctor.bookingMode)}
                  </option>
                ))}
              </MaterialSelect>
            </label>
            {form.serviceId !== '' && eligibleDoctors.length === 0 && (
              <div className="availability-empty" role="status">
                <strong>No active doctor can provide this service.</strong>
                <span>
                  Choose another service or update its doctor assignments.
                </span>
              </div>
            )}
            {selectedDoctor !== undefined && (
              <div className="booking-mode-hint">
                <strong>
                  {selectedDoctor.name} ·{' '}
                  {doctorBookingModeLabel(selectedDoctor.bookingMode)}
                </strong>
                <span>
                  {selectedDoctor.bookingMode === 'TOKEN_QUEUE'
                    ? 'Choose a queue session. The patient receives a token, not a fixed visit time.'
                    : 'Choose an exact available time for this appointment.'}
                </span>
              </div>
            )}
          </section>

          <section
            className="booking-step booking-date-time-step"
            hidden={bookingStep !== 4}
          >
            <StepHeading
              number="4"
              title={
                selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
                  ? 'Date & session'
                  : 'Date & time'
              }
            />
            <label>
              <span>Date</span>
              <MaterialInput
                required
                type="date"
                value={form.date}
                onChange={(event) => {
                  setForm({
                    ...form,
                    date: event.target.value,
                    queueSessionId: '',
                    startAt: '',
                  });
                }}
              />
            </label>
            <AvailableTimePicker
              availability={availability}
              selected={
                selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
                  ? form.queueSessionId
                  : form.startAt
              }
              onSelect={(value) => {
                setForm(
                  selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
                    ? { ...form, queueSessionId: value, startAt: '' }
                    : { ...form, queueSessionId: '', startAt: value },
                );
              }}
            />
          </section>

          {bookingStep === 5 &&
            selectedPatient !== null &&
            selectedService !== undefined &&
            form.doctorId !== '' &&
            (selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
              ? form.queueSessionId !== ''
              : form.startAt !== '') && (
              <MaterialPanel className="booking-summary-card booking-review-card">
                <StepHeading number="5" title="Review appointment" />
                <strong>
                  {selectedPatient.name ?? selectedPatient.whatsappE164}
                </strong>
                <p>
                  {selectedService.name} ·{' '}
                  {doctors.find(({ id }) => id === form.doctorId)?.name ??
                    'Doctor'}
                </p>
                <p>
                  {selectedDoctor?.bookingMode === 'TOKEN_QUEUE'
                    ? `Token-queue session · ${queueSessionLabel(
                        availability,
                        form.queueSessionId,
                        clinicTimezone,
                      )}`
                    : formatClinicDateTime(form.startAt, clinicTimezone)}
                </p>
              </MaterialPanel>
            )}

          {error !== '' && (
            <div className="inline-error">
              <CircleAlert size={17} /> {error}
            </div>
          )}
        </div>
        <footer className="desktop-drawer-footer">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={pending || patientPending}
            type="button"
            onClick={requestClose}
          >
            Cancel
          </MaterialButton>
          <div className="booking-footer-primary">
            {bookingStep > 1 && (
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                disabled={pending}
                type="button"
                onClick={() => {
                  setBookingStep((bookingStep - 1) as BookingStep);
                }}
              >
                Back
              </MaterialButton>
            )}
            {bookingStep === 5 ? (
              <MaterialButton
                variant="contained"
                color="primary"
                key="booking-create"
                className="primary-action-button"
                disabled={pending}
                type="submit"
              >
                {pending ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <CalendarDays size={17} />
                )}
                {pending ? 'Booking…' : 'Create appointment'}
              </MaterialButton>
            ) : (
              <MaterialButton
                variant="contained"
                color="primary"
                key="booking-continue"
                className="primary-action-button"
                disabled={pending || !canAdvance}
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  advanceBooking();
                }}
              >
                <ChevronRight size={17} /> Continue
              </MaterialButton>
            )}
          </div>
        </footer>
      </form>
      {confirmClose && (
        <SettingsConfirmDialog
          cancelLabel="Keep editing"
          confirmLabel="Discard booking"
          description="Your patient, service, doctor and availability selections will be lost."
          onCancel={() => {
            setConfirmClose(false);
          }}
          onConfirm={() => {
            setConfirmClose(false);
            setDiscardConfirmed(true);
          }}
          pending={false}
          title="Discard this booking?"
        />
      )}
    </ModalSurface>
  );
}

function StepHeading({ number, title }: { number: string; title: string }) {
  return (
    <div className="booking-step-heading">
      <span>{number}</span>
      <strong>{title}</strong>
    </div>
  );
}

function AvailableTimePicker({
  availability,
  onSelect,
  selected,
}: {
  availability: AvailabilityState;
  onSelect: (startAt: string) => void;
  selected: string;
}) {
  if (availability.status === 'idle') {
    return (
      <div className="availability-hint">
        Choose a patient, service, doctor, and date to see real availability.
      </div>
    );
  }
  if (availability.status === 'loading') {
    return (
      <div className="availability-hint">
        <LoaderCircle className="spin" size={16} /> Checking availability…
      </div>
    );
  }
  if (availability.status === 'error') {
    return (
      <div className="inline-error">
        <CircleAlert size={16} /> {availability.message}
      </div>
    );
  }
  if (availability.status === 'empty') {
    return (
      <div className="availability-empty">
        <strong>No availability on this date.</strong>
        <span>Choose another date or doctor.</span>
      </div>
    );
  }
  if (availability.mode === 'TOKEN_QUEUE') {
    return (
      <div className="available-time-picker">
        <span>Available queue sessions</span>
        <div>
          {availability.sessions.map((session) => (
            <MaterialButton
              aria-pressed={selected === session.id}
              className={selected === session.id ? 'selected' : ''}
              key={session.id}
              type="button"
              onClick={() => {
                onSelect(session.id);
              }}
            >
              {formatClinicTime(session.startsAt, session.timezone)}
              <small>
                to {formatClinicTime(session.endsAt, session.timezone)}
              </small>
            </MaterialButton>
          ))}
        </div>
        <small className="field-help">
          The patient receives a token after booking. Exact internal capacity
          times are not shown.
        </small>
      </div>
    );
  }
  return (
    <div className="available-time-picker">
      <span>Available times</span>
      <div>
        {availability.slots.map((slot) => (
          <MaterialButton
            aria-pressed={selected === slot.startAt}
            className={selected === slot.startAt ? 'selected' : ''}
            key={slot.startAt}
            type="button"
            onClick={() => {
              onSelect(slot.startAt);
            }}
          >
            {slot.startLocalTime}
            <small>to {slot.endLocalTime}</small>
          </MaterialButton>
        ))}
      </div>
    </div>
  );
}

function queueSessionLabel(
  availability: AvailabilityState,
  sessionId: string,
  clinicTimezone: string,
): string {
  if (availability.status !== 'ready' || availability.mode !== 'TOKEN_QUEUE') {
    return 'Queue session';
  }
  const session = availability.sessions.find(({ id }) => id === sessionId);
  return session === undefined
    ? 'Queue session'
    : `${formatClinicDateTime(session.startsAt, clinicTimezone)}–${formatClinicTime(session.endsAt, clinicTimezone)}`;
}

function AppointmentDetailDrawer({
  canWrite,
  canReadSchedule,
  appointment,
  clinicId,
  clinicTimezone,
  onChanged,
  onClose,
  onOpenQueue,
  onUnauthorized,
  tokenQueueEnabled,
  token,
}: {
  canWrite: boolean;
  canReadSchedule: boolean;
  appointment: Appointment;
  clinicId: string;
  clinicTimezone: string;
  onChanged: (appointment: Appointment, message: string) => void;
  onClose: () => void;
  onOpenQueue: () => void;
  onUnauthorized: () => void;
  tokenQueueEnabled: boolean;
  token: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [confirmAction, setConfirmAction] = useState<AppointmentAction | null>(
    null,
  );
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [notification, setNotification] = useState<NotificationState>({
    status: 'loading',
  });
  const [notificationReload, setNotificationReload] = useState(0);
  const [linkConfirmOpen, setLinkConfirmOpen] = useState(false);
  const [linkPending, setLinkPending] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    setNotification((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    void apiRequestNullable(
      `/appointments/${appointment.id}/notification`,
      appointmentNotificationStatusSchema,
      { clinicId, signal: controller.signal, token },
    )
      .then((value) => {
        setNotification(
          value === null ? { status: 'none' } : { status: 'ready', value },
        );
        if (
          value !== null &&
          (value.status === 'PENDING' ||
            value.status === 'QUEUED' ||
            value.deliveryStatus === 'SENT' ||
            value.failureCode ===
              'APPOINTMENT_CONFIRMATION_TEMPLATE_UNAVAILABLE' ||
            value.failureCode === 'WHATSAPP_CONNECTION_UNAVAILABLE')
        ) {
          refreshTimer = setTimeout(() => {
            setNotificationReload((reload) => reload + 1);
          }, 5_000);
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setNotification({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
      controller.abort();
    };
  }, [appointment.id, clinicId, notificationReload, onUnauthorized, token]);

  useEffect(() => {
    if (menuOpen) {
      moreMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    }
  }, [menuOpen]);

  function sendNewLink(): void {
    if (!canWrite) return;
    setLinkPending(true);
    setError('');
    void apiRequest(
      `/appointments/${appointment.id}/send-new-link`,
      appointmentNotificationDispatchSchema,
      { clinicId, method: 'POST', token },
    )
      .then(() => {
        setNotificationReload((value) => value + 1);
      })
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setError(errorMessage(reason));
      })
      .finally(() => {
        setLinkPending(false);
        setLinkConfirmOpen(false);
      });
  }

  function mutate(action: AppointmentAction, body?: unknown): void {
    if (!canWrite) return;
    setPending(true);
    setError('');
    void apiRequest(
      `/appointments/${appointment.id}/${action}`,
      appointmentSchema,
      {
        ...(body === undefined ? {} : { body }),
        clinicId,
        method: 'POST',
        token,
      },
    )
      .then((updated) => {
        setConfirmAction(null);
        onChanged(
          updated,
          `${updated.patient.name ?? updated.patient.whatsappE164}'s appointment was ${actionPastTense(
            action,
          )}.`,
        );
      })
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setError(errorMessage(reason));
      })
      .finally(() => {
        setPending(false);
      });
  }

  const policy = appointmentDetailActionPolicy(appointment);
  const canCancel = canWrite && policy.canCancel;
  const canNoShow = canWrite && policy.canNoShow;
  const canReschedule = canWrite && canReadSchedule && policy.canReschedule;
  const primaryAction = canWrite ? policy.primaryAction : null;
  const hasMoreActions = canReschedule || canNoShow || canCancel;

  return (
    <>
      <ModalSurface
        ariaLabelledBy="appointment-detail-title"
        className="desktop-drawer desktop-drawer-wide appointment-detail-drawer"
        onClose={pending || linkPending ? () => undefined : onClose}
      >
        <header className="desktop-drawer-header">
          <div>
            <p className="section-kicker">Appointment</p>
            <h2 id="appointment-detail-title">
              {appointment.patient.name ?? appointment.patient.whatsappE164}
            </h2>
            <p>{appointment.bookingReference}</p>
          </div>
          <MaterialButton
            aria-label="Close appointment details"
            className="icon-button"
            disabled={pending || linkPending}
            type="button"
            onClick={onClose}
          >
            <X size={19} />
          </MaterialButton>
        </header>
        <div className="desktop-drawer-body appointment-detail-body">
          <div className="appointment-detail-status-row">
            <span
              className={`status-badge ${appointmentOperationalStatusClass(appointment)}`}
            >
              {appointmentOperationalStatusLabel(appointment)}
            </span>
            <span>{sourceLabel(appointment.source)}</span>
          </div>

          {appointment.tokenQueue !== null && (
            <section className="appointment-queue-guidance" role="note">
              <div>
                <strong>
                  Token #{String(appointment.tokenQueue.tokenNumber)} ·{' '}
                  {appointmentOperationalStatusLabel(appointment)}
                </strong>
                <span>
                  {appointment.tokenQueue.status === 'WAITING' ||
                  appointment.tokenQueue.status === 'CURRENT'
                    ? 'Use the live queue for call, complete and no-show actions so the next token advances safely.'
                    : 'This token is already finalized; no live queue action is required.'}
                </span>
              </div>
              {tokenQueueEnabled &&
                (appointment.tokenQueue.status === 'WAITING' ||
                  appointment.tokenQueue.status === 'CURRENT') && (
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-button"
                    type="button"
                    onClick={onOpenQueue}
                  >
                    Open {appointment.doctor.name} queue
                  </MaterialButton>
                )}
            </section>
          )}

          {appointment.bookingMode === 'TOKEN_QUEUE' &&
            appointment.tokenQueue === null && (
              <section className="appointment-queue-guidance" role="alert">
                <div>
                  <strong>Token queue data unavailable</strong>
                  <span>
                    Refresh the appointment. If the problem remains, contact
                    support. Standard appointment actions are disabled to
                    protect queue state.
                  </span>
                </div>
              </section>
            )}

          {['CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(
            appointment.status,
          ) && (
            <section className="appointment-final-state" role="note">
              <strong>
                {appointmentOperationalStatusLabel(appointment)} appointment
              </strong>
              <span>
                {appointment.status === 'CANCELLED'
                  ? (appointment.cancellationReason ??
                    'No cancellation reason was recorded.')
                  : appointment.status === 'COMPLETED'
                    ? 'The visit is complete. Operational actions are no longer available.'
                    : 'The patient was marked as a no-show. Operational actions are no longer available.'}
              </span>
            </section>
          )}

          <MaterialPanel className="appointment-detail-card">
            <DetailFact
              label="Patient"
              primary={appointment.patient.name ?? 'Unnamed patient'}
              secondary={appointment.patient.whatsappE164}
            />
            <DetailFact
              label="Service"
              primary={appointment.service?.name ?? 'General appointment'}
            />
            <DetailFact label="Doctor" primary={appointment.doctor.name} />
            {appointment.tokenQueue === null ? (
              <DetailFact
                label="Date & time"
                primary={formatClinicDateTime(
                  appointment.startAt,
                  clinicTimezone,
                )}
                secondary={`to ${formatClinicTime(
                  appointment.endAt,
                  clinicTimezone,
                )}`}
              />
            ) : (
              <DetailFact
                label="Queue session"
                primary={appointmentDateTimeLabel(appointment, clinicTimezone)}
                secondary={`Queue status: ${appointmentOperationalStatusLabel(appointment)}`}
              />
            )}
            <DetailFact
              label="Fee"
              primary={formatClinicMoney(
                appointment.feeMinor,
                appointment.currency,
              )}
            />
          </MaterialPanel>

          <MaterialPanel className="appointment-detail-card">
            <DetailFact
              label="Appointment link"
              primary={notificationLabel(notification)}
              secondary={notificationDetail(notification, clinicTimezone)}
            />
            {canWrite &&
              (appointment.status === 'HELD' ||
                appointment.status === 'CONFIRMED') && (
                <MaterialButton
                  variant="outlined"
                  color="secondary"
                  className="secondary-button"
                  disabled={linkPending}
                  type="button"
                  onClick={() => {
                    setLinkConfirmOpen(true);
                  }}
                >
                  {linkPending ? 'Sending…' : 'Send New Appointment Link'}
                </MaterialButton>
              )}
          </MaterialPanel>

          {(appointment.status === 'HELD' ||
            appointment.status === 'CONFIRMED') && (
            <div className="appointment-detail-actions">
              {primaryAction !== null && (
                <MaterialButton
                  variant="contained"
                  color="primary"
                  className="primary-action-button"
                  disabled={pending}
                  type="button"
                  onClick={() => {
                    setConfirmAction(primaryAction);
                  }}
                >
                  {primaryAction === 'confirm'
                    ? 'Confirm appointment'
                    : 'Mark complete'}
                </MaterialButton>
              )}
              {hasMoreActions && (
                <div className="appointment-more-menu-wrap">
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    ref={moreButtonRef}
                    aria-controls="appointment-more-actions"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    className="secondary-button"
                    type="button"
                    onClick={() => {
                      setMenuOpen((value) => !value);
                    }}
                  >
                    <Ellipsis size={17} /> More
                  </MaterialButton>
                  {menuOpen && (
                    <div
                      ref={moreMenuRef}
                      aria-label="Appointment actions"
                      className="appointment-more-menu"
                      id="appointment-more-actions"
                      role="menu"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setMenuOpen(false);
                          moreButtonRef.current?.focus();
                        }
                      }}
                    >
                      {canReschedule && (
                        <MaterialButton
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setRescheduleOpen(true);
                          }}
                        >
                          Reschedule
                        </MaterialButton>
                      )}
                      {canNoShow && (
                        <MaterialButton
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setConfirmAction('no-show');
                          }}
                        >
                          Mark no-show
                        </MaterialButton>
                      )}
                      {canCancel && (
                        <MaterialButton
                          className="text-danger"
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setConfirmAction('cancel');
                          }}
                        >
                          Cancel appointment
                        </MaterialButton>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {error !== '' && (
            <div className="inline-error">
              <CircleAlert size={17} /> {error}
            </div>
          )}

          <section className="appointment-history">
            <div>
              <p className="section-kicker">Activity</p>
              <h3>Appointment history</h3>
            </div>
            {appointment.events.length === 0 ? (
              <p className="muted-copy">
                No appointment activity has been recorded yet.
              </p>
            ) : (
              <ol>
                {appointment.events.map((event) => (
                  <li key={event.id}>
                    <span />
                    <div>
                      <strong>{eventLabel(event.eventType)}</strong>
                      <small>
                        {formatClinicDateTime(event.createdAt, clinicTimezone)}{' '}
                        · {actorLabel(event.actorType)}
                      </small>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </ModalSurface>

      {confirmAction !== null && (
        <ActionDialog
          action={confirmAction}
          appointment={appointment}
          onClose={() => {
            setConfirmAction(null);
          }}
          onConfirm={(reason) => {
            mutate(
              confirmAction,
              confirmAction === 'cancel'
                ? { reason: reason.trim() || undefined }
                : undefined,
            );
          }}
          pending={pending}
        />
      )}

      {linkConfirmOpen && (
        <SettingsConfirmDialog
          confirmLabel="Send replacement link"
          description="The current appointment link stays active until WhatsApp accepts the replacement. Repeated sends can confuse the patient, so send only one replacement at a time."
          onCancel={() => {
            setLinkConfirmOpen(false);
          }}
          onConfirm={sendNewLink}
          pending={linkPending}
          title="Send a new appointment link?"
        />
      )}

      {rescheduleOpen && (
        <RescheduleDrawer
          appointment={appointment}
          clinicId={clinicId}
          clinicTimezone={clinicTimezone}
          onChanged={(updated) => {
            setRescheduleOpen(false);
            onChanged(
              updated,
              `${updated.patient.name ?? updated.patient.whatsappE164}'s appointment was rescheduled.`,
            );
          }}
          onClose={() => {
            setRescheduleOpen(false);
          }}
          onUnauthorized={onUnauthorized}
          token={token}
        />
      )}
    </>
  );
}

function DetailFact({
  label,
  primary,
  secondary,
}: {
  label: string;
  primary: string;
  secondary?: string | undefined;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{primary}</strong>
      {secondary !== undefined && <small>{secondary}</small>}
    </div>
  );
}

function notificationLabel(state: NotificationState): string {
  if (state.status === 'loading') return 'Checking delivery…';
  if (state.status === 'none') return 'No link sent';
  if (state.status === 'error') return 'Delivery status unavailable';
  if (state.value.deliveryStatus === 'READ') return 'Link read';
  if (state.value.deliveryStatus === 'DELIVERED') return 'Link delivered';
  if (state.value.status === 'SENT') return 'Link accepted by WhatsApp';
  if (state.value.status === 'QUEUED') return 'Link queued';
  if (state.value.status === 'PENDING') return 'Preparing link';
  return 'Link delivery failed';
}

function notificationDetail(
  state: NotificationState,
  clinicTimezone: string,
): string | undefined {
  if (state.status === 'error') return state.message;
  if (state.status !== 'ready') return undefined;
  if (state.value.failureCode === null) {
    return `Updated ${formatClinicDateTime(state.value.updatedAt, clinicTimezone)}`;
  }
  if (state.value.failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE') {
    return 'The delivery queue is temporarily unavailable. Recovery will retry automatically.';
  }
  if (
    state.value.failureCode === 'APPOINTMENT_CONFIRMATION_TEMPLATE_UNAVAILABLE'
  ) {
    return 'An approved appointment-confirmation template is required for this patient.';
  }
  if (state.value.failureCode === 'WHATSAPP_CONNECTION_UNAVAILABLE') {
    return 'The clinic WhatsApp connection is unavailable. Delivery will resume after it is reconnected.';
  }
  return `WhatsApp could not deliver the link (${state.value.failureCode}).`;
}

function RescheduleDrawer({
  appointment,
  clinicId,
  clinicTimezone,
  onChanged,
  onClose,
  onUnauthorized,
  token,
}: {
  appointment: Appointment;
  clinicId: string;
  clinicTimezone: string;
  onChanged: (appointment: Appointment) => void;
  onClose: () => void;
  onUnauthorized: () => void;
  token: string;
}) {
  const service = appointment.service;
  const [date, setDate] = useState(() =>
    dateInTimezone(new Date(appointment.startAt), clinicTimezone),
  );
  const [availability, setAvailability] = useState<AvailabilityState>({
    status: service === null ? 'empty' : 'idle',
  });
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (service === null) return;
    const controller = new AbortController();
    const query = new URLSearchParams({
      date,
      doctorId: appointment.doctor.id,
      serviceId: service.id,
    });
    setAvailability({ status: 'loading' });
    setSelected('');
    void apiRequest(
      `/availability?${query.toString()}`,
      availabilityResponseSchema,
      {
        clinicId,
        signal: controller.signal,
        token,
      },
    )
      .then((response) => {
        const slots = response.slots.filter(
          ({ startAt }) => startAt !== appointment.startAt,
        );
        setAvailability(
          slots.length === 0
            ? { status: 'empty' }
            : { mode: 'TIME_SLOT', slots, status: 'ready' },
        );
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setAvailability({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [
    appointment.doctor.id,
    appointment.startAt,
    clinicId,
    date,
    onUnauthorized,
    service,
    token,
  ]);

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (selected === '' || service === null) return;
    setPending(true);
    setError('');
    void apiRequest(
      `/appointments/${appointment.id}/reschedule`,
      appointmentSchema,
      {
        body: { startAt: selected },
        clinicId,
        method: 'POST',
        token,
      },
    )
      .then(onChanged)
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          onUnauthorized();
          return;
        }
        setError(errorMessage(reason));
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <ModalSurface
      ariaLabelledBy="reschedule-title"
      backdropClassName="desktop-drawer-backdrop-front"
      className="desktop-drawer desktop-drawer-wide"
      onClose={pending ? () => undefined : onClose}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">Appointment change</p>
          <h2 id="reschedule-title">Reschedule appointment</h2>
          <p>
            {appointment.patient.name ?? appointment.patient.whatsappE164} ·{' '}
            {appointment.doctor.name}
          </p>
        </div>
        <MaterialButton
          aria-label="Close reschedule"
          className="icon-button"
          type="button"
          onClick={onClose}
        >
          <X size={19} />
        </MaterialButton>
      </header>
      <form className="desktop-drawer-form" onSubmit={submit}>
        <div className="desktop-drawer-body">
          <div className="current-appointment-card">
            <span>Current appointment</span>
            <strong>
              {formatClinicDateTime(appointment.startAt, clinicTimezone)}
            </strong>
            <small>
              {service?.name ?? 'Service not recorded'} ·{' '}
              {appointment.doctor.name}
            </small>
          </div>
          {service === null ? (
            <div className="inline-error">
              <CircleAlert size={17} /> This appointment has no service
              recorded, so real service availability cannot be calculated
              safely.
            </div>
          ) : (
            <>
              <label>
                <span>New date</span>
                <MaterialInput
                  required
                  type="date"
                  value={date}
                  onChange={(event) => {
                    setDate(event.target.value);
                  }}
                />
              </label>
              <AvailableTimePicker
                availability={availability}
                selected={selected}
                onSelect={setSelected}
              />
            </>
          )}
          {error !== '' && (
            <div className="inline-error">
              <CircleAlert size={17} /> {error}
            </div>
          )}
        </div>
        <footer className="desktop-drawer-footer">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={pending}
            type="button"
            onClick={onClose}
          >
            Keep current appointment
          </MaterialButton>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending || selected === '' || service === null}
            type="submit"
          >
            {pending ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <CalendarDays size={17} />
            )}
            {pending ? 'Rescheduling…' : 'Confirm reschedule'}
          </MaterialButton>
        </footer>
      </form>
    </ModalSurface>
  );
}

function ActionDialog({
  action,
  appointment,
  onClose,
  onConfirm,
  pending,
}: {
  action: AppointmentAction;
  appointment: Appointment;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  pending: boolean;
}) {
  const [reason, setReason] = useState('');
  const destructive = action === 'cancel' || action === 'no-show';
  return (
    <ModalSurface
      ariaLabelledBy="appointment-action-title"
      backdropClassName="modal-backdrop-front"
      className="action-dialog"
      onClose={pending ? () => undefined : onClose}
    >
      <MaterialButton
        aria-label="Close action"
        className="dialog-close"
        disabled={pending}
        type="button"
        onClick={onClose}
      >
        <X size={19} />
      </MaterialButton>
      <p className="section-kicker">Appointment action</p>
      <h2 id="appointment-action-title">{actionTitle(action)}</h2>
      <p>
        {appointment.patient.name ?? appointment.patient.whatsappE164} ·{' '}
        {appointment.bookingReference}
      </p>
      <div className="confirmation-copy">{actionDescription(action)}</div>
      {action === 'cancel' && (
        <label>
          <span>Cancellation reason (optional)</span>
          <MaterialTextarea
            maxLength={500}
            placeholder="Reason shared by the patient"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </label>
      )}
      <div className="dialog-actions">
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-button"
          disabled={pending}
          type="button"
          onClick={onClose}
        >
          Keep appointment
        </MaterialButton>
        <MaterialButton
          className={destructive ? 'danger-button' : 'primary-action-button'}
          disabled={pending}
          type="button"
          onClick={() => {
            onConfirm(reason);
          }}
        >
          {pending && <LoaderCircle className="spin" size={17} />}
          {pending ? 'Saving…' : actionTitle(action)}
        </MaterialButton>
      </div>
    </ModalSurface>
  );
}

function AppointmentsLoading() {
  return (
    <div aria-label="Loading appointments" className="appointments-v2-loading">
      <LoaderCircle className="spin" size={24} /> Loading schedule…
    </div>
  );
}

function AppointmentsError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="collection-state error-collection">
      <CircleAlert size={28} />
      <h2>Appointments could not be loaded</h2>
      <p>{message}</p>
      <MaterialButton
        variant="outlined"
        color="secondary"
        className="secondary-button"
        type="button"
        onClick={onRetry}
      >
        Try again
      </MaterialButton>
    </div>
  );
}

function isUnauthorized(reason: unknown): boolean {
  return reason instanceof ApiRequestError && reason.status === 401;
}

function addDays(value: string, amount: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function startOfWeek(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  const day = date.getUTCDay();
  return addDays(value, day === 0 ? -6 : 1 - day);
}

function dayLabel(value: string): string {
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'full',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`));
}

function shortDateLabel(value: string): string {
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`));
}

function weekLabel(from: string, to: string): string {
  return `${shortDateLabel(from)} – ${shortDateLabel(to)}`;
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

function statusLabel(status: AppointmentStatus): string {
  if (status === 'HELD') return 'Pending';
  if (status === 'NO_SHOW') return 'No-show';
  return capitalize(status.toLowerCase());
}

function sourceLabel(source: Appointment['source']): string {
  if (source === 'ADMIN') return 'Staff booking';
  if (source === 'WHATSAPP_HUMAN') return 'Reception chat';
  return 'WhatsApp bot';
}

function actionTitle(action: AppointmentAction): string {
  if (action === 'cancel') return 'Cancel appointment';
  if (action === 'complete') return 'Mark complete';
  if (action === 'confirm') return 'Confirm appointment';
  return 'Mark no-show';
}

function actionDescription(action: AppointmentAction): string {
  if (action === 'cancel') {
    return 'This cancels the appointment and makes the original time available for another patient.';
  }
  if (action === 'complete') {
    return 'This marks the appointment as completed and records the action in appointment history.';
  }
  if (action === 'confirm') {
    return 'This confirms the appointment immediately and records the action in appointment history.';
  }
  return 'This marks the patient as a no-show and records the action in appointment history.';
}

function actionPastTense(action: AppointmentAction): string {
  if (action === 'cancel') return 'cancelled';
  if (action === 'complete') return 'completed';
  if (action === 'confirm') return 'confirmed';
  return 'marked as a no-show';
}

function eventLabel(value: string): string {
  return capitalize(value.replaceAll('_', ' ').toLowerCase());
}

function actorLabel(actor: 'PATIENT' | 'SYSTEM' | 'USER'): string {
  if (actor === 'PATIENT') return 'Patient';
  if (actor === 'USER') return 'Clinic staff';
  return 'System';
}
