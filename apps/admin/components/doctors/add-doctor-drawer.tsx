'use client';

import { MaterialButton, MaterialInput } from '../ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle, Search, X } from 'lucide-react';

import {
  clinicProfileSchema,
  doctorSchema,
  specializationsSchema,
  type ClinicProfile,
  type Doctor,
  type Service,
  type Specialization,
} from '@clinic/contracts';

import { apiRequest } from '../../lib/api-client';
import { ModalSurface } from '../ui/modal-surface';
import {
  createInitialAddDoctorForm,
  hasUnsavedAddDoctorChanges,
} from './add-doctor-state';
import { handleDoctorRequestError } from './doctor-helpers';
import { SpecializationCombobox } from './specialization-combobox';
import type { DoctorAccess } from './doctor-types';
import { ConfirmDialog, Field, InlineError } from './doctor-ui';

export function AddDoctorDrawer({
  access,
  canManageSchedule,
  canManageServices,
  onClose,
  onCreated,
  onDirtyChange,
  onOpenClinicHours,
  onOpenServices,
  onUnauthorized,
  services,
}: {
  access: DoctorAccess;
  canManageSchedule: boolean;
  canManageServices: boolean;
  onClose: () => void;
  onCreated: (doctor: Doctor) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenClinicHours: () => void;
  onOpenServices: () => void;
  onUnauthorized: () => void;
  services: Service[];
}) {
  const [form, setForm] = useState(createInitialAddDoctorForm);
  const [baseline, setBaseline] = useState(createInitialAddDoctorForm);
  const [specializations, setSpecializations] = useState<Specialization[]>([]);
  const [profile, setProfile] = useState<ClinicProfile | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(false);
  const [serviceQuery, setServiceQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const [specError, setSpecError] = useState('');
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const activeServices = useMemo(
    () => services.filter(({ isActive }) => isActive),
    [services],
  );
  const normalizedServiceQuery = serviceQuery.trim().toLowerCase();
  const visibleServices = activeServices.filter(
    ({ name }) =>
      normalizedServiceQuery === '' ||
      name.toLowerCase().includes(normalizedServiceQuery),
  );
  const clinicHoursSummary = summarizeClinicHours(profile);
  const clinicHoursAvailable =
    profile !== null && profile.openingHours.length > 0;
  const dirty = hasUnsavedAddDoctorChanges(form, baseline);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      apiRequest('/specializations', specializationsSchema, {
        ...access,
        signal: controller.signal,
      }),
      canManageSchedule
        ? apiRequest('/clinics/current', clinicProfileSchema, {
            ...access,
            signal: controller.signal,
          })
        : Promise.resolve(null),
    ])
      .then(([catalog, clinic]) => {
        if (controller.signal.aborted) return;
        setSpecializations(catalog);
        setProfile(clinic);
        setSetupLoaded(true);
        if (clinic !== null && clinic.openingHours.length === 0) {
          setBaseline(createInitialAddDoctorForm('CUSTOM'));
          setForm((current) =>
            current.scheduleMode === 'INHERIT_CLINIC'
              ? { ...current, scheduleMode: 'CUSTOM' }
              : current,
          );
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setSetupLoaded(true);
        handleDoctorRequestError(reason, onUnauthorized, setError);
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, canManageSchedule, onUnauthorized]);

  useEffect(() => {
    onDirtyChange(dirty);
    return () => {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);

  function requestClose(): void {
    if (pending) return;
    if (dirty) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  }

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!setupLoaded) return;
    setNameError('');
    setSpecError('');
    setError('');

    if (form.name.trim() === '') {
      const msg = 'Enter the doctor name.';
      setNameError(msg);
      setError(msg);
      return;
    }
    if (
      form.specializationId === 'other' &&
      form.specializationCustom.trim() === ''
    ) {
      const msg = 'Enter the specialization name.';
      setSpecError(msg);
      setError(msg);
      return;
    }
    if (
      canManageServices &&
      form.serviceIds.length === 0 &&
      !form.allowWithoutService
    ) {
      setError('Choose a service, or explicitly add the doctor without one.');
      return;
    }
    if (
      canManageSchedule &&
      form.scheduleMode === 'INHERIT_CLINIC' &&
      !clinicHoursAvailable
    ) {
      setError(
        'Clinic working hours are not configured. Choose custom hours or set clinic hours first.',
      );
      return;
    }

    setPending(true);
    setError('');
    void apiRequest('/doctors', doctorSchema, {
      ...access,
      body: {
        name: form.name.trim(),
        ...(canManageSchedule ? { scheduleMode: form.scheduleMode } : {}),
        ...(canManageServices ? { serviceIds: form.serviceIds } : {}),
        specializationCustom:
          form.specializationId === 'other'
            ? form.specializationCustom.trim()
            : null,
        specializationId: form.specializationId || null,
      },
      method: 'POST',
    })
      .then(onCreated)
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <ModalSurface
      ariaLabelledBy="add-doctor-title"
      className="desktop-drawer doctor-create-drawer-v2"
      onClose={requestClose}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">New clinician</p>
          <h2 id="add-doctor-title">Add doctor</h2>
          <p>Add the clinician and choose how patients can book with them.</p>
        </div>
        <MaterialButton
          aria-label="Close add doctor"
          className="icon-button"
          disabled={pending}
          type="button"
          onClick={requestClose}
        >
          <X size={19} />
        </MaterialButton>
      </header>

      <form className="desktop-drawer-form" onSubmit={submit}>
        <div className="desktop-drawer-body doctor-create-body-v2">
          <section className="doctor-create-section-v2">
            <h3>Doctor details</h3>
            <Field
              error={nameError || undefined}
              id="doctor-name"
              label="Doctor name"
              required
              value={form.name}
              onChange={(name) => {
                setNameError('');
                setForm({ ...form, name });
              }}
            />
            <SpecializationCombobox
              items={specializations}
              value={form.specializationId}
              onChange={(specializationId) => {
                setForm({ ...form, specializationId });
              }}
            />
            {form.specializationId === 'other' && (
              <Field
                error={specError || undefined}
                id="doctor-specialization-custom"
                label="Specialization name"
                required
                value={form.specializationCustom}
                onChange={(specializationCustom) => {
                  setSpecError('');
                  setForm({ ...form, specializationCustom });
                }}
              />
            )}
          </section>

          {canManageServices && (
            <section className="doctor-create-section-v2">
              <div className="doctor-create-section-heading-v2">
                <div>
                  <h3>Services</h3>
                  <p>Price and duration are set on Services.</p>
                </div>
                {activeServices.length > 6 && (
                  <label className="doctor-service-search-v2 clinic-field-frame">
                    <Search aria-hidden="true" size={16} />
                    <span className="sr-only">Filter services</span>
                    <MaterialInput
                      placeholder="Filter services"
                      type="search"
                      value={serviceQuery}
                      onChange={(event) => {
                        setServiceQuery(event.target.value);
                      }}
                    />
                  </label>
                )}
              </div>

              {activeServices.length === 0 ? (
                <div className="doctor-empty-action-v2">
                  <div>
                    <strong>No active services yet</strong>
                    <p>Create a Service before making this doctor bookable.</p>
                  </div>
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-button"
                    type="button"
                    onClick={onOpenServices}
                  >
                    Create service
                  </MaterialButton>
                </div>
              ) : visibleServices.length === 0 ? (
                <p className="muted-copy">No services match your search.</p>
              ) : (
                <div className="doctor-create-services-v2">
                  {visibleServices.map((service) => (
                    <label key={service.id}>
                      <MaterialInput
                        checked={form.serviceIds.includes(service.id)}
                        type="checkbox"
                        onChange={(event) => {
                          setForm({
                            ...form,
                            serviceIds: event.target.checked
                              ? [...form.serviceIds, service.id]
                              : form.serviceIds.filter(
                                  (id) => id !== service.id,
                                ),
                          });
                        }}
                      />
                      <span>{service.name}</span>
                    </label>
                  ))}
                </div>
              )}

              {form.serviceIds.length === 0 && (
                <label className="doctor-without-service-v2">
                  <MaterialInput
                    checked={form.allowWithoutService}
                    type="checkbox"
                    onChange={(event) => {
                      setForm({
                        ...form,
                        allowWithoutService: event.target.checked,
                      });
                    }}
                  />
                  <span>
                    Add doctor without a service
                    <small>
                      The doctor will not be bookable until a service is
                      assigned.
                    </small>
                  </span>
                </label>
              )}
            </section>
          )}

          {canManageSchedule && (
            <fieldset className="doctor-create-section-v2 doctor-hours-choice-v2">
              <legend>Working hours</legend>
              {!setupLoaded ? (
                <p className="muted-copy">Loading clinic hours…</p>
              ) : (
                <>
                  <label className={!clinicHoursAvailable ? 'disabled' : ''}>
                    <MaterialInput
                      checked={form.scheduleMode === 'INHERIT_CLINIC'}
                      disabled={!clinicHoursAvailable}
                      name="scheduleMode"
                      type="radio"
                      onChange={() => {
                        setForm({ ...form, scheduleMode: 'INHERIT_CLINIC' });
                      }}
                    />
                    <span>
                      <strong>Use clinic hours</strong>
                      <small>Recommended</small>
                      <em>
                        {clinicHoursSummary ??
                          'Clinic working hours have not been set.'}
                      </em>
                    </span>
                  </label>

                  {!clinicHoursAvailable && (
                    <div className="doctor-hours-missing-v2">
                      <span>
                        Set Clinic hours first if this doctor should follow the
                        Clinic schedule.
                      </span>
                      <MaterialButton
                        className="plain-action-link"
                        type="button"
                        onClick={onOpenClinicHours}
                      >
                        Set clinic hours
                      </MaterialButton>
                    </div>
                  )}

                  <label>
                    <MaterialInput
                      checked={form.scheduleMode === 'CUSTOM'}
                      name="scheduleMode"
                      type="radio"
                      onChange={() => {
                        setForm({ ...form, scheduleMode: 'CUSTOM' });
                      }}
                    />
                    <span>
                      <strong>Custom hours</strong>
                      <em>
                        Set this doctor's weekly availability after adding.
                      </em>
                    </span>
                  </label>
                </>
              )}
            </fieldset>
          )}

          {error !== '' && <InlineError message={error} />}
        </div>

        <footer className="desktop-drawer-footer">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={pending}
            type="button"
            onClick={requestClose}
          >
            Cancel
          </MaterialButton>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending || !setupLoaded}
            type="submit"
          >
            {pending && <LoaderCircle className="spin" size={17} />}
            {pending ? 'Adding…' : 'Add doctor'}
          </MaterialButton>
        </footer>
      </form>

      {showDiscardConfirm && (
        <ConfirmDialog
          confirmLabel="Discard changes"
          description="You have unsaved changes for this new doctor. Discard them?"
          onCancel={() => {
            setShowDiscardConfirm(false);
          }}
          onConfirm={() => {
            setShowDiscardConfirm(false);
            onClose();
          }}
          pending={false}
          title="Discard doctor changes?"
        />
      )}
    </ModalSurface>
  );
}

function summarizeClinicHours(profile: ClinicProfile | null): string | null {
  if (profile === null || profile.openingHours.length === 0) return null;

  const displayOrder = [1, 2, 3, 4, 5, 6, 0];
  const labels = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.UTC(1970, 0, 4 + i));
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'UTC',
      weekday: 'short',
    }).format(d);
  });
  const byDay = new Map<number, ClinicProfile['openingHours']>();

  for (const weekday of displayOrder) {
    byDay.set(
      weekday,
      profile.openingHours
        .filter((range) => range.weekday === weekday)
        .toSorted((left, right) =>
          left.startLocalTime.localeCompare(right.startLocalTime),
        ),
    );
  }

  const openDays = displayOrder.filter(
    (weekday) => (byDay.get(weekday)?.length ?? 0) > 0,
  );
  if (openDays.length === 0) return null;

  const signatures = openDays.map((weekday) =>
    (byDay.get(weekday) ?? [])
      .map(
        ({ startLocalTime, endLocalTime }) =>
          `${startLocalTime}-${endLocalTime}`,
      )
      .join('|'),
  );
  const uniform = signatures.every((value) => value === signatures[0]);

  if (!uniform) {
    return `${String(openDays.length)} days configured · Hours vary by day`;
  }

  const firstDay = openDays[0];
  const ranges = firstDay === undefined ? [] : (byDay.get(firstDay) ?? []);
  const dayText = formatDaySet(openDays, labels);
  const timeText = ranges
    .map(
      ({ startLocalTime, endLocalTime }) =>
        `${formatTime(startLocalTime)}–${formatTime(endLocalTime)}`,
    )
    .join(', ');
  return `${dayText} · ${timeText}`;
}

function formatDaySet(days: number[], labels: string[]): string {
  const displayOrder = [1, 2, 3, 4, 5, 6, 0];
  const indexes = days.map((day) => displayOrder.indexOf(day));
  const contiguous = indexes.every(
    (value, index) => index === 0 || value === (indexes[index - 1] ?? 0) + 1,
  );

  if (days.length > 2 && contiguous) {
    const firstLabel = labels[days[0] ?? 1] ?? '';
    const lastLabel = labels[days.at(-1) ?? 5] ?? '';
    return `${firstLabel}–${lastLabel}`;
  }
  return days
    .map((day) => labels[day] ?? '')
    .filter(Boolean)
    .join(', ');
}

function formatTime(value: string): string {
  const [hourText = '0', minute = '00'] = value.split(':');
  const date = new Date(Date.UTC(2026, 0, 1, Number(hourText), Number(minute)));
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}
