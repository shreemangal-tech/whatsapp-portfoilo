'use client';
import {
  DeletedRecordsButton,
  DeleteRecordButton,
} from './record-deletion/record-deletion-controls';

import {
  MaterialButton,
  MaterialCard,
  MaterialInput,
  MaterialTable,
  MaterialTableBody,
  MaterialTableCell,
  MaterialTableHead,
  MaterialTableRow,
} from './ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useState } from 'react';
import {
  CircleAlert,
  ChevronRight,
  LoaderCircle,
  MessageCircleMore,
  Plus,
  RefreshCw,
  Search,
  SearchX,
  UserRound,
  X,
} from 'lucide-react';

import {
  patientDetailSchema,
  patientSummarySchema,
  type PatientDetail,
  type PatientSummary,
} from '@clinic/contracts';

import { ApiRequestError, apiRequest, errorMessage } from '../lib/api-client';
import { appointmentDateTimeLabel } from '../lib/appointment-view';
import { formatClinicDateTime } from '../lib/clinic-format';
import { ModalSurface } from './ui/modal-surface';

type PatientCollectionState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; patients: PatientSummary[] };

type PatientDetailState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; patient: PatientDetail };

export function PatientsWorkspace({
  canWrite = true,
  canOpenConversation = true,
  clinicId,
  clinicTimezone,
  onOpenConversation,
  onUnauthorized,
  token,
}: {
  canWrite?: boolean;
  canOpenConversation?: boolean;
  clinicId: string;
  clinicTimezone: string;
  onOpenConversation: (conversationId: string) => void;
  onUnauthorized: () => void;
  token: string;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [detail, setDetail] = useState<PatientDetailState>({ status: 'idle' });
  const [state, setState] = useState<PatientCollectionState>({
    status: 'loading',
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim());
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    setState((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    const suffix = search === '' ? '' : `?search=${encodeURIComponent(search)}`;
    void apiRequest(`/patients${suffix}`, patientSummarySchema.array(), {
      clinicId,
      signal: controller.signal,
      token,
    })
      .then((patients) => {
        setState({ patients, status: 'ready' });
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
  }, [clinicId, onUnauthorized, reload, search, token]);

  useEffect(() => {
    if (selectedId === '') {
      setDetail({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    setDetail({ status: 'loading' });
    void apiRequest(`/patients/${selectedId}`, patientDetailSchema, {
      clinicId,
      signal: controller.signal,
      token,
    })
      .then((patient) => {
        setDetail({ patient, status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setDetail({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, onUnauthorized, selectedId, token]);

  return (
    <div className="workspace-content patients-workspace patients-desktop-page">
      <section className="page-heading patients-heading">
        <div>
          <p className="section-kicker">Patient directory</p>
          <h1>Patients</h1>
          <p>
            Appointment and communication contacts only—no clinical records.
          </p>
        </div>
        <div className="patients-heading-actions">
          {canWrite && (
            <DeletedRecordsButton
              access={{ clinicId, token }}
              resource="patients"
              onChanged={() => {
                setReload((value) => value + 1);
              }}
            />
          )}
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
          >
            <RefreshCw aria-hidden="true" size={17} /> Refresh
          </MaterialButton>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={!canWrite}
            type="button"
            onClick={() => {
              setShowCreate(true);
            }}
          >
            <Plus aria-hidden="true" size={17} /> Add patient
          </MaterialButton>
        </div>
      </section>

      <div className="patients-toolbar">
        <label className="patients-search-field clinic-field-frame">
          <Search aria-hidden="true" size={18} />
          <span className="sr-only">Search patients</span>
          <MaterialInput
            placeholder="Search name, WhatsApp number, or email"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
          {query !== '' && (
            <MaterialButton
              aria-label="Clear patient search"
              type="button"
              onClick={() => {
                setQuery('');
                setSearch('');
              }}
            >
              <X size={16} />
            </MaterialButton>
          )}
        </label>
        {state.status === 'ready' && (
          <span className="patients-result-count">
            {state.patients.length}{' '}
            {state.patients.length === 1 ? 'patient' : 'patients'}
          </span>
        )}
      </div>

      {state.status === 'loading' ? (
        <PatientTableLoading />
      ) : state.status === 'error' ? (
        <div className="collection-state error-collection">
          <CircleAlert size={28} />
          <h2>Patients could not be loaded</h2>
          <p>{state.message}</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
          >
            Try again
          </MaterialButton>
        </div>
      ) : state.patients.length === 0 ? (
        <PatientEmptyState
          canWrite={canWrite}
          hasSearch={search !== ''}
          onAdd={() => {
            setShowCreate(true);
          }}
          onClear={() => {
            setQuery('');
            setSearch('');
          }}
        />
      ) : (
        <PatientTable
          clinicTimezone={clinicTimezone}
          onSelect={setSelectedId}
          patients={state.patients}
          selectedId={selectedId}
        />
      )}

      {selectedId !== '' && (
        <PatientDetailDrawer
          canWrite={canWrite}
          access={{ clinicId, token }}
          onChanged={() => {
            setSelectedId('');
            setReload((value) => value + 1);
          }}
          canOpenConversation={canOpenConversation}
          clinicTimezone={clinicTimezone}
          detail={detail}
          onClose={() => {
            setSelectedId('');
          }}
          onOpenConversation={onOpenConversation}
        />
      )}

      {canWrite && showCreate && (
        <AddPatientDrawer
          clinicId={clinicId}
          token={token}
          onClose={() => {
            setShowCreate(false);
          }}
          onCreated={(patient) => {
            setShowCreate(false);
            setSelectedId(patient.id);
            setReload((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}

function PatientTable({
  clinicTimezone,
  onSelect,
  patients,
  selectedId,
}: {
  clinicTimezone: string;
  onSelect: (patientId: string) => void;
  patients: PatientSummary[];
  selectedId: string;
}) {
  return (
    <>
      <div className="patients-mobile-cards" aria-label="Patients">
        {patients.map((patient) => (
          <MaterialButton
            aria-label={`Open ${patient.name ?? 'patient'} details from patient card`}
            className={patient.id === selectedId ? 'selected' : ''}
            key={patient.id}
            type="button"
            onClick={() => {
              onSelect(patient.id);
            }}
          >
            <span className="patient-mobile-card-heading">
              <span className="patient-avatar" aria-hidden="true">
                <UserRound size={18} />
              </span>
              <span>
                <strong>{patient.name ?? 'Unnamed patient'}</strong>
                <small>{patient.whatsappE164}</small>
              </span>
              <span
                className={
                  patient.status === 'ACTIVE' ? 'active-pill' : 'muted-pill'
                }
              >
                {patient.status === 'ACTIVE' ? 'Active' : 'Blocked'}
              </span>
            </span>
            <span className="patient-mobile-card-meta">
              <span>
                <small>Next appointment</small>
                <strong>
                  {patient.nextAppointmentAt === null
                    ? 'None scheduled'
                    : formatClinicDateTime(
                        patient.nextAppointmentAt,
                        clinicTimezone,
                      )}
                </strong>
              </span>
              <span>
                <small>Appointments</small>
                <strong>{patient.appointmentCount}</strong>
              </span>
            </span>
          </MaterialButton>
        ))}
      </div>
      <div className="patients-table-shell">
        <MaterialTable className="patients-table table-interactive">
          <MaterialTableHead>
            <MaterialTableRow>
              <MaterialTableCell component="th" scope="col">
                Patient
              </MaterialTableCell>
              <MaterialTableCell component="th" scope="col">
                Phone
              </MaterialTableCell>
              <MaterialTableCell component="th" scope="col">
                Next appointment
              </MaterialTableCell>
              <MaterialTableCell component="th" scope="col">
                Last visit
              </MaterialTableCell>
              <MaterialTableCell component="th" scope="col">
                Appointments
              </MaterialTableCell>
              <MaterialTableCell component="th" scope="col">
                Status
              </MaterialTableCell>
            </MaterialTableRow>
          </MaterialTableHead>
          <MaterialTableBody>
            {patients.map((patient) => (
              <MaterialTableRow
                className={patient.id === selectedId ? 'selected' : ''}
                key={patient.id}
                onClick={() => {
                  onSelect(patient.id);
                }}
              >
                <MaterialTableCell>
                  <MaterialButton
                    aria-label={`Open ${patient.name ?? 'patient'} details`}
                    className="patient-row-action"
                    type="button"
                    onClick={() => {
                      onSelect(patient.id);
                    }}
                  >
                    <span className="patient-table-person">
                      <span className="patient-avatar" aria-hidden="true">
                        <UserRound size={18} />
                      </span>
                      <span>
                        <strong>{patient.name ?? 'Unnamed patient'}</strong>
                        <small>{patient.email ?? 'No email'}</small>
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="patient-row-chevron"
                      size={16}
                    />
                  </MaterialButton>
                </MaterialTableCell>
                <MaterialTableCell>{patient.whatsappE164}</MaterialTableCell>
                <MaterialTableCell>
                  {patient.nextAppointmentAt === null
                    ? '—'
                    : formatClinicDateTime(
                        patient.nextAppointmentAt,
                        clinicTimezone,
                      )}
                </MaterialTableCell>
                <MaterialTableCell>
                  {patient.lastAppointmentAt === null
                    ? '—'
                    : formatClinicDateTime(
                        patient.lastAppointmentAt,
                        clinicTimezone,
                      )}
                </MaterialTableCell>
                <MaterialTableCell>
                  {patient.appointmentCount}
                </MaterialTableCell>
                <MaterialTableCell>
                  <span
                    className={
                      patient.status === 'ACTIVE' ? 'active-pill' : 'muted-pill'
                    }
                  >
                    {patient.status === 'ACTIVE' ? 'Active' : 'Blocked'}
                  </span>
                </MaterialTableCell>
              </MaterialTableRow>
            ))}
          </MaterialTableBody>
        </MaterialTable>
      </div>
    </>
  );
}

function PatientEmptyState({
  canWrite,
  hasSearch,
  onAdd,
  onClear,
}: {
  canWrite: boolean;
  hasSearch: boolean;
  onAdd: () => void;
  onClear: () => void;
}) {
  return (
    <div className="collection-state">
      <SearchX size={28} />
      <h2>{hasSearch ? 'No patients match this search' : 'No patients yet'}</h2>
      <p>
        {hasSearch
          ? 'Try another name, WhatsApp number, or email.'
          : 'Patients appear when they contact the clinic or when staff adds them.'}
      </p>
      <div className="empty-state-actions">
        {hasSearch ? (
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={onClear}
          >
            Clear search
          </MaterialButton>
        ) : (
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={!canWrite}
            type="button"
            onClick={onAdd}
          >
            <Plus size={17} /> Add patient
          </MaterialButton>
        )}
      </div>
    </div>
  );
}

function PatientTableLoading() {
  return (
    <div className="patients-table-shell" aria-label="Loading patients">
      <div className="patient-table-loading">
        <LoaderCircle className="spin" size={22} /> Loading patients…
      </div>
    </div>
  );
}

function AddPatientDrawer({
  clinicId,
  onClose,
  onCreated,
  token,
}: {
  clinicId: string;
  onClose: () => void;
  onCreated: (patient: PatientSummary) => void;
  token: string;
}) {
  const [form, setForm] = useState({ email: '', name: '', whatsappE164: '' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const [phoneError, setPhoneError] = useState('');

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    setNameError('');
    setPhoneError('');
    setError('');

    if (form.name.trim() === '') {
      setNameError('Enter the patient name.');
      return;
    }
    if (form.whatsappE164.trim() === '') {
      setPhoneError('Enter the patient WhatsApp number.');
      return;
    }

    setPending(true);
    void apiRequest('/patients', patientSummarySchema, {
      body: {
        email: form.email.trim() === '' ? undefined : form.email.trim(),
        name: form.name.trim(),
        whatsappE164: form.whatsappE164.trim(),
      },
      clinicId,
      method: 'POST',
      token,
    })
      .then(onCreated)
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <ModalSurface
      ariaLabelledBy="add-patient-title"
      className="desktop-drawer"
      onClose={onClose}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">Patient directory</p>
          <h2 id="add-patient-title">Add patient</h2>
          <p>
            Add the minimum contact information needed for appointments and
            WhatsApp.
          </p>
        </div>
        <MaterialButton
          aria-label="Close add patient"
          className="icon-button"
          type="button"
          onClick={onClose}
        >
          <X size={19} />
        </MaterialButton>
      </header>
      <form className="desktop-drawer-form" onSubmit={submit}>
        <div className="desktop-drawer-body">
          <label htmlFor="patient-name">
            <span>Name</span>
            <MaterialInput
              autoFocus
              id="patient-name"
              required
              aria-describedby={nameError ? 'patient-name-error' : undefined}
              aria-invalid={Boolean(nameError)}
              maxLength={160}
              value={form.name}
              onChange={(event) => {
                setNameError('');
                setForm({ ...form, name: event.target.value });
              }}
            />
            {nameError !== '' && (
              <p className="field-error" id="patient-name-error" role="alert">
                {nameError}
              </p>
            )}
          </label>
          <label htmlFor="patient-phone">
            <span>Mobile / WhatsApp number</span>
            <MaterialInput
              id="patient-phone"
              required
              aria-describedby={
                phoneError ? 'patient-phone-error' : 'patient-phone-help'
              }
              aria-invalid={Boolean(phoneError)}
              inputMode="tel"
              placeholder="+919876543210"
              value={form.whatsappE164}
              onChange={(event) => {
                setPhoneError('');
                setForm({ ...form, whatsappE164: event.target.value });
              }}
            />
            {phoneError !== '' ? (
              <p className="field-error" id="patient-phone-error" role="alert">
                {phoneError}
              </p>
            ) : (
              <small className="field-help" id="patient-phone-help">
                Use the international format. This number matches the patient's
                WhatsApp conversation.
              </small>
            )}
          </label>
          <label htmlFor="patient-email">
            <span>Email (optional)</span>
            <MaterialInput
              id="patient-email"
              type="email"
              maxLength={254}
              value={form.email}
              onChange={(event) => {
                setForm({ ...form, email: event.target.value });
              }}
            />
          </label>
          {error !== '' && (
            <div className="inline-error" role="alert">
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
            Cancel
          </MaterialButton>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending}
            type="submit"
          >
            {pending ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Plus size={17} />
            )}
            {pending ? 'Adding…' : 'Add patient'}
          </MaterialButton>
        </footer>
      </form>
    </ModalSurface>
  );
}

function PatientDetailDrawer({
  canWrite,
  access,
  onChanged,
  canOpenConversation,
  clinicTimezone,
  detail,
  onClose,
  onOpenConversation,
}: {
  canWrite: boolean;
  access: { clinicId: string; token: string };
  onChanged: () => void;
  canOpenConversation: boolean;
  clinicTimezone: string;
  detail: PatientDetailState;
  onClose: () => void;
  onOpenConversation: (conversationId: string) => void;
}) {
  return (
    <ModalSurface
      ariaLabelledBy="patient-details-title"
      className="desktop-drawer desktop-drawer-wide"
      onClose={onClose}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">Patient details</p>
          <h2 id="patient-details-title">
            {detail.status === 'ready'
              ? (detail.patient.name ?? 'Unnamed patient')
              : 'Patient'}
          </h2>
        </div>
        <MaterialButton
          aria-label="Close patient details"
          className="icon-button"
          type="button"
          onClick={onClose}
        >
          <X size={19} />
        </MaterialButton>
      </header>
      <div className="desktop-drawer-body patient-drawer-body">
        {detail.status === 'loading' || detail.status === 'idle' ? (
          <div className="inline-loading">
            <LoaderCircle className="spin" size={17} /> Loading patient details…
          </div>
        ) : detail.status === 'error' ? (
          <div className="inline-error" role="alert">
            <CircleAlert size={17} /> {detail.message}
          </div>
        ) : (
          <>
            {canWrite && (
              <DeleteRecordButton
                access={access}
                resource="patients"
                id={detail.patient.id}
                onChanged={onChanged}
              />
            )}
            <div className="patient-drawer-identity">
              <div>
                <strong>{detail.patient.whatsappE164}</strong>
                <span>{detail.patient.email ?? 'No email address'}</span>
              </div>
              <span
                className={
                  detail.patient.status === 'ACTIVE'
                    ? 'active-pill'
                    : 'muted-pill'
                }
              >
                {detail.patient.status === 'ACTIVE' ? 'Active' : 'Blocked'}
              </span>
            </div>

            {canOpenConversation && detail.patient.conversationId !== null && (
              <MaterialButton
                variant="contained"
                color="primary"
                className="primary-action-button patient-drawer-conversation"
                type="button"
                onClick={() => {
                  const conversationId = detail.patient.conversationId;
                  if (conversationId !== null)
                    onOpenConversation(conversationId);
                }}
              >
                <MessageCircleMore size={17} /> Open WhatsApp conversation
              </MaterialButton>
            )}

            <PatientAppointmentGroup
              appointments={detail.patient.upcomingAppointments}
              clinicTimezone={clinicTimezone}
              empty="No upcoming appointments."
              title="Upcoming appointments"
            />
            <PatientAppointmentGroup
              appointments={detail.patient.previousAppointments}
              clinicTimezone={clinicTimezone}
              empty="No previous appointments."
              title="Previous appointments"
            />

            <div className="patient-history-summary patient-drawer-summary">
              <div>
                <strong>Doctors seen</strong>
                <p>
                  {detail.patient.doctorsSeen
                    .map(({ name }) => name)
                    .join(', ') || 'None'}
                </p>
              </div>
              <div>
                <strong>Services used</strong>
                <p>
                  {detail.patient.servicesUsed
                    .map(({ name }) => name)
                    .join(', ') || 'None'}
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </ModalSurface>
  );
}

function PatientAppointmentGroup({
  appointments,
  clinicTimezone,
  empty,
  title,
}: {
  appointments: PatientDetail['upcomingAppointments'];
  clinicTimezone: string;
  empty: string;
  title: string;
}) {
  return (
    <section className="patient-appointment-group patient-drawer-appointments">
      <h3>{title}</h3>
      {appointments.length === 0 ? (
        <p className="muted-copy">{empty}</p>
      ) : (
        appointments.map((appointment) => (
          <MaterialCard key={appointment.id}>
            <div>
              <strong>
                {appointmentDateTimeLabel(appointment, clinicTimezone)}
              </strong>
              <small>{appointment.bookingReference}</small>
            </div>
            <span>{appointment.doctor.name}</span>
            <span>{appointment.service?.name ?? 'Service not recorded'}</span>
            <span
              className={`status-badge status-${appointment.status.toLowerCase()}`}
            >
              {appointment.status === 'HELD'
                ? 'Pending'
                : appointment.status === 'NO_SHOW'
                  ? 'No-show'
                  : `${appointment.status.slice(0, 1)}${appointment.status.slice(1).toLowerCase()}`}
            </span>
          </MaterialCard>
        ))
      )}
    </section>
  );
}
