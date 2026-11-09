'use client';

import { MaterialPanel } from '../ui/material-controls';
import { MaterialButton, MaterialSelect } from '../ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

import {
  doctorSchema,
  specializationsSchema,
  type Doctor,
  type DoctorBookingMode,
  type Service,
  type Specialization,
} from '@clinic/contracts';

import { apiRequest } from '../../lib/api-client';
import { handleDoctorRequestError } from './doctor-helpers';
import type { DoctorAccess } from './doctor-types';
import { ConfirmDialog, Field, InlineError, SectionHeading } from './doctor-ui';
import { SpecializationCombobox } from './specialization-combobox';

export function DoctorOverviewPanel({
  access,
  canManage,
  canReadServices = true,
  doctor,
  onSaved,
  onDirtyChange,
  onOpenServices,
  onUnauthorized,
  services,
}: {
  access: DoctorAccess;
  canManage: boolean;
  canReadServices?: boolean;
  doctor: Doctor;
  onSaved: (message?: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenServices: () => void;
  onUnauthorized: () => void;
  services: Service[];
}) {
  const [form, setForm] = useState(() => doctorOverviewForm(doctor));
  const [pending, setPending] = useState(false);
  const [bookingMode, setBookingMode] = useState<DoctorBookingMode>(
    doctor.bookingMode,
  );
  const [error, setError] = useState('');
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [specializations, setSpecializations] = useState<Specialization[]>([]);

  const activeServiceIds = useMemo(
    () =>
      new Set(services.filter(({ isActive }) => isActive).map(({ id }) => id)),
    [services],
  );
  const assignedServices = doctor.services.filter(({ id }) =>
    activeServiceIds.has(id),
  );

  useEffect(() => {
    setForm(doctorOverviewForm(doctor));
    setBookingMode(doctor.bookingMode);
  }, [doctor]);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest('/specializations', specializationsSchema, {
      ...access,
      signal: controller.signal,
    })
      .then(setSpecializations)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          handleDoctorRequestError(reason, onUnauthorized, setError);
        }
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, onUnauthorized]);

  const dirty =
    JSON.stringify(form) !== JSON.stringify(doctorOverviewForm(doctor));

  useEffect(() => {
    onDirtyChange(dirty);
    return () => {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);

  function save(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const validation = validateDoctorOverview(form);
    if (validation !== '') {
      setError(validation);
      return;
    }

    setPending(true);
    setError('');
    void apiRequest(`/doctors/${doctor.id}`, doctorSchema, {
      ...access,
      body: {
        name: form.name.trim(),
        specializationCustom:
          form.specializationId === 'other'
            ? form.specializationCustom.trim() || null
            : null,
        specializationId: form.specializationId || null,
      },
      method: 'PATCH',
    })
      .then(() => {
        onSaved('Doctor details saved.');
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  function deactivate(): void {
    setPending(true);
    setError('');
    void apiRequest(`/doctors/${doctor.id}`, doctorSchema, {
      ...access,
      method: 'DELETE',
    })
      .then(() => {
        setConfirmDeactivate(false);
        onSaved(`${doctor.name} was deactivated.`);
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  function reactivate(): void {
    setPending(true);
    setError('');
    void apiRequest(`/doctors/${doctor.id}`, doctorSchema, {
      ...access,
      body: { isActive: true },
      method: 'PATCH',
    })
      .then(() => {
        onSaved(`${doctor.name} is active again.`);
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  function saveBookingMode(): void {
    setPending(true);
    setError('');
    void apiRequest(`/doctors/${doctor.id}/booking-mode`, doctorSchema, {
      ...access,
      body: { bookingMode },
      method: 'PATCH',
    })
      .then(() => {
        onSaved(
          bookingMode === 'TOKEN_QUEUE'
            ? 'Token queue booking enabled.'
            : 'Fixed appointment times enabled.',
        );
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <>
      <MaterialPanel className="doctor-status-card-v2">
        <div>
          <strong>
            {doctor.bookingReady ? 'Ready for bookings' : 'Setup required'}
          </strong>
          <span>
            {doctor.bookingReady
              ? 'Patients can book this doctor using the current services and availability.'
              : (doctor.setupIssues[0]?.label ?? 'Review booking setup.')}
          </span>
        </div>
        <span className={doctor.isActive ? 'active-pill' : 'muted-pill'}>
          {doctor.isActive ? 'Active' : 'Inactive'}
        </span>
      </MaterialPanel>

      <section className="doctor-form-v2">
        <SectionHeading
          title="Patient booking mode"
          text="Choose how this doctor's working hours are presented to patients and reception."
        />
        <div className="form-grid">
          <label>
            <span>Booking mode</span>
            <MaterialSelect
              disabled={!canManage || pending}
              value={bookingMode}
              onChange={(event) => {
                setBookingMode(event.target.value as DoctorBookingMode);
              }}
            >
              <option value="TIME_SLOT">Fixed appointment times</option>
              <option value="TOKEN_QUEUE">Token queue sessions</option>
            </MaterialSelect>
            <small className="field-help">
              {bookingMode === 'TOKEN_QUEUE'
                ? 'Patients choose a public session window. A token is assigned at booking; the internal capacity time stays hidden.'
                : 'Patients choose an exact available start time.'}
            </small>
          </label>
        </div>
        <p className="muted-copy">
          {doctor.services.length > 0 && doctor.weeklyScheduleCount > 0
            ? 'Services and working hours are configured for this mode.'
            : 'Assign at least one service and working-hours range before accepting patient bookings.'}
        </p>
        {canManage && (
          <div className="doctor-form-actions-v2">
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              disabled={pending || bookingMode === doctor.bookingMode}
              type="button"
              onClick={saveBookingMode}
            >
              {pending && <LoaderCircle className="spin" size={17} />}
              {pending ? 'Saving…' : 'Apply booking mode'}
            </MaterialButton>
          </div>
        )}
      </section>

      <form className="doctor-form-v2" onSubmit={save}>
        <SectionHeading
          title="Doctor details"
          text="Patient-facing name and specialization."
        />
        <div className="form-grid">
          <Field
            disabled={!canManage}
            label="Name"
            required
            value={form.name}
            onChange={(name) => {
              setForm({ ...form, name });
            }}
          />
          <SpecializationCombobox
            disabled={!canManage}
            items={specializations}
            value={form.specializationId}
            onChange={(specializationId) => {
              setForm({ ...form, specializationId });
            }}
          />
          {form.specializationId === 'other' && (
            <Field
              disabled={!canManage}
              label="Specialization name"
              value={form.specializationCustom}
              onChange={(specializationCustom) => {
                setForm({ ...form, specializationCustom });
              }}
            />
          )}
        </div>

        {error !== '' && <InlineError message={error} />}

        {canManage && (
          <div className="doctor-form-actions-v2">
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              disabled={pending || !dirty}
              type="submit"
            >
              {pending && <LoaderCircle className="spin" size={17} />}
              {pending ? 'Saving…' : 'Save changes'}
            </MaterialButton>
          </div>
        )}
      </form>

      <section className="doctor-form-section-v2">
        <SectionHeading
          title="Assigned services"
          text="Price, duration, and doctor assignments are managed in Services."
        />
        {!canReadServices ? (
          <p className="muted-copy">
            Your access does not include the service catalog.
          </p>
        ) : assignedServices.length === 0 ? (
          <p className="muted-copy">No active services are assigned.</p>
        ) : (
          <ul className="simple-list">
            {assignedServices.map((service) => (
              <li key={service.id}>{service.name}</li>
            ))}
          </ul>
        )}
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-button"
          type="button"
          onClick={onOpenServices}
          disabled={!canReadServices}
        >
          Manage services
        </MaterialButton>
      </section>

      {canManage && !doctor.isActive && (
        <section className="reactivate-zone-v2">
          <div>
            <strong>Reactivate doctor</strong>
            <p>
              Re-enable new bookings. Services and availability remain as
              previously configured.
            </p>
          </div>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={pending}
            type="button"
            onClick={reactivate}
          >
            Reactivate doctor
          </MaterialButton>
        </section>
      )}

      {canManage && doctor.isActive && (
        <section className="danger-zone doctor-danger-zone-v2">
          <div>
            <strong>Deactivate doctor</strong>
            <p>
              Stop new patient bookings without deleting existing appointments
              or audit history.
            </p>
          </div>
          <MaterialButton
            variant="outlined"
            color="error"
            className="danger-outline-button"
            type="button"
            onClick={() => {
              setConfirmDeactivate(true);
            }}
          >
            Deactivate doctor
          </MaterialButton>
        </section>
      )}

      {confirmDeactivate && (
        <ConfirmDialog
          confirmLabel="Deactivate doctor"
          description="Patients will no longer be able to make new bookings with this doctor. Existing appointments and history remain unchanged."
          pending={pending}
          title={`Deactivate ${doctor.name}?`}
          onCancel={() => {
            setConfirmDeactivate(false);
          }}
          onConfirm={deactivate}
        />
      )}
    </>
  );
}

function doctorOverviewForm(doctor: Doctor) {
  return {
    name: doctor.name,
    specializationCustom: doctor.specializationCustom ?? '',
    specializationId: doctor.specializationId ?? '',
  };
}

function validateDoctorOverview(
  form: ReturnType<typeof doctorOverviewForm>,
): string {
  if (form.name.trim() === '') return 'Enter the doctor name.';
  if (
    form.specializationId === 'other' &&
    form.specializationCustom.trim() === ''
  ) {
    return 'Enter the specialization name.';
  }
  return '';
}
