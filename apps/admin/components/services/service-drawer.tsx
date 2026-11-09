'use client';

import {
  MaterialButton,
  MaterialCard,
  MaterialInput,
  MaterialTextarea,
} from '../ui/material-controls';
import type { KeyboardEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, LoaderCircle, Save, Stethoscope, X } from 'lucide-react';

import { serviceSchema, type Doctor, type Service } from '@clinic/contracts';

import {
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../../lib/api-client';
import { formatClinicMoney } from '../../lib/clinic-format';
import { SettingsConfirmDialog } from '../settings/settings-ui';
import { ModalSurface } from '../ui/modal-surface';
import {
  amountToMinor,
  minorToAmount,
  serviceDetailsError,
  serviceDoctorDraftError,
  serviceDoctorDrafts,
  serviceDoctorDraftsEqual,
  serviceDoctorPayload,
  serviceReadiness,
  type ServiceDoctorDraft,
} from './service-runtime';

type ServiceTab = 'details' | 'doctors';
type PendingDrawerChange = 'close' | ServiceTab;

export function ServiceDrawer({
  access,
  canManage,
  canReadDoctors = true,
  doctors,
  initialTab = 'details',
  onClose,
  onDirtyChange,
  onUnauthorized,
  onUpdated,
  service,
}: {
  access: { clinicId: string; token: string };
  canManage: boolean;
  canReadDoctors?: boolean;
  doctors: Doctor[];
  initialTab?: ServiceTab;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onUnauthorized: () => void;
  onUpdated: (service: Service) => void;
  service: Service;
}) {
  const [tab, setTab] = useState<ServiceTab>(initialTab);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingChange, setPendingChange] =
    useState<PendingDrawerChange | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const titleId = `service-drawer-title-${service.id}`;
  const readiness = serviceReadiness(service, doctors);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange(false);
    },
    [onDirtyChange],
  );

  useEffect(() => {
    setTab(initialTab);
    setDirty(false);
    setBusy(false);
    setPendingChange(null);
  }, [initialTab, service.id]);

  function requestClose(): void {
    if (busy) return;
    if (dirty) {
      setPendingChange('close');
      return;
    }
    onClose();
  }

  function requestTab(nextTab: ServiceTab): boolean {
    if (nextTab === tab || busy) return false;
    if (dirty) {
      setPendingChange(nextTab);
      return false;
    }
    setTab(nextTab);
    return true;
  }

  function handleTabKey(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void {
    let targetIndex: number | null = null;
    if (event.key === 'ArrowRight') targetIndex = index + 1;
    else if (event.key === 'ArrowLeft') targetIndex = index - 1;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = 1;
    if (targetIndex === null) return;
    event.preventDefault();
    const normalized = (targetIndex + 2) % 2;
    const nextTab: ServiceTab = normalized === 0 ? 'details' : 'doctors';
    if (requestTab(nextTab)) tabRefs.current[normalized]?.focus();
  }

  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="desktop-drawer service-drawer-v2"
      onClose={requestClose}
    >
      <header className="desktop-drawer-header service-drawer-header-v2">
        <div>
          <p className="section-kicker">Service</p>
          <h2 id={titleId}>{service.name}</h2>
          <p>{service.description ?? 'No description added.'}</p>
        </div>
        <div className="service-drawer-header-actions-v2">
          <span
            className={`service-readiness-badge-v2 ${readiness.label
              .toLowerCase()
              .replace(' ', '-')}`}
          >
            {readiness.label}
          </span>
          <MaterialButton
            aria-label="Close service"
            className="icon-button"
            disabled={busy}
            onClick={requestClose}
            type="button"
          >
            <X aria-hidden="true" size={19} />
          </MaterialButton>
        </div>
      </header>

      <div
        aria-label="Service settings"
        className="service-drawer-tabs-v2"
        role="tablist"
      >
        <MaterialButton
          aria-controls={`service-panel-${service.id}-details`}
          aria-selected={tab === 'details'}
          className={tab === 'details' ? 'active' : ''}
          disabled={busy}
          id={`service-tab-${service.id}-details`}
          ref={(element) => {
            tabRefs.current[0] = element;
          }}
          onClick={() => {
            requestTab('details');
          }}
          role="tab"
          tabIndex={tab === 'details' ? 0 : -1}
          type="button"
          onKeyDown={(event) => {
            handleTabKey(event, 0);
          }}
        >
          Details
        </MaterialButton>
        <MaterialButton
          aria-controls={`service-panel-${service.id}-doctors`}
          aria-selected={tab === 'doctors'}
          className={tab === 'doctors' ? 'active' : ''}
          disabled={busy}
          id={`service-tab-${service.id}-doctors`}
          ref={(element) => {
            tabRefs.current[1] = element;
          }}
          onClick={() => {
            requestTab('doctors');
          }}
          role="tab"
          tabIndex={tab === 'doctors' ? 0 : -1}
          type="button"
          onKeyDown={(event) => {
            handleTabKey(event, 1);
          }}
        >
          Doctors
          <span>
            {service.doctors.filter(({ isActive }) => isActive).length}
          </span>
        </MaterialButton>
      </div>

      <div
        aria-labelledby={`service-tab-${service.id}-${tab}`}
        className="desktop-drawer-body service-drawer-body-v2"
        id={`service-panel-${service.id}-${tab}`}
        role="tabpanel"
        tabIndex={0}
      >
        {tab === 'details' ? (
          <ServiceDetailsPanel
            access={access}
            canManage={canManage}
            onBusyChange={setBusy}
            onDirtyChange={setDirty}
            onUnauthorized={onUnauthorized}
            onUpdated={onUpdated}
            service={service}
          />
        ) : !canReadDoctors ? (
          <p role="status">
            Doctor assignments require doctor read access. Existing assignments
            have been preserved.
          </p>
        ) : (
          <ServiceDoctorsPanel
            access={access}
            canManage={canManage}
            doctors={doctors}
            onBusyChange={setBusy}
            onDirtyChange={setDirty}
            onUnauthorized={onUnauthorized}
            onUpdated={onUpdated}
            service={service}
          />
        )}
      </div>

      {pendingChange !== null && (
        <SettingsConfirmDialog
          confirmLabel="Discard changes"
          description="You have changes to this service that have not been saved. Discard them and continue?"
          onCancel={() => {
            setPendingChange(null);
          }}
          onConfirm={() => {
            const next = pendingChange;
            setPendingChange(null);
            setDirty(false);
            if (next === 'close') onClose();
            else setTab(next);
          }}
          pending={false}
          title="Discard unsaved changes?"
        />
      )}
    </ModalSurface>
  );
}

function ServiceDetailsPanel({
  access,
  canManage,
  onBusyChange,
  onDirtyChange,
  onUnauthorized,
  onUpdated,
  service,
}: {
  access: { clinicId: string; token: string };
  canManage: boolean;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  onUnauthorized: () => void;
  onUpdated: (service: Service) => void;
  service: Service;
}) {
  const initial = useMemo(
    () => ({
      description: service.description ?? '',
      durationMinutes: String(service.durationMinutes),
      fee: minorToAmount(service.feeMinor),
      name: service.name,
    }),
    [service],
  );
  const [form, setForm] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  useEffect(() => {
    setForm(initial);
    setError('');
  }, [initial]);

  useEffect(() => {
    setSaved(false);
  }, [service.id]);

  const validation = serviceDetailsError(form);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  function updateForm(patch: Partial<typeof form>): void {
    setSaved(false);
    setError('');
    setForm((current) => ({ ...current, ...patch }));
  }

  useEffect(() => {
    onDirtyChange(dirty);
    return () => {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onBusyChange(pending);
    return () => {
      onBusyChange(false);
    };
  }, [onBusyChange, pending]);

  async function save(): Promise<void> {
    if (!canManage || !dirty || validation !== null) return;
    const body: Record<string, unknown> = {};
    if (form.name.trim() !== service.name) body.name = form.name.trim();
    const description = form.description.trim() || null;
    if (description !== service.description) body.description = description;
    const durationMinutes = Number(form.durationMinutes);
    if (durationMinutes !== service.durationMinutes) {
      body.durationMinutes = durationMinutes;
    }
    const feeMinor = amountToMinor(form.fee);
    if (feeMinor !== service.feeMinor) body.feeMinor = feeMinor;
    if (Object.keys(body).length === 0) {
      setForm(initial);
      setSaved(true);
      return;
    }

    setPending(true);
    setError('');
    setSaved(false);
    try {
      const updated = await apiRequest(
        `/services/${service.id}`,
        serviceSchema,
        {
          ...access,
          body,
          method: 'PATCH',
        },
      );
      onUpdated(updated);
      setSaved(true);
    } catch (reason: unknown) {
      handleRequestError(reason, onUnauthorized, setError);
    } finally {
      setPending(false);
    }
  }

  async function setActive(isActive: boolean): Promise<boolean> {
    if (dirty) {
      setError('Save or discard your changes before changing service status.');
      return false;
    }
    setPending(true);
    setError('');
    try {
      const updated = await apiRequest(
        `/services/${service.id}`,
        serviceSchema,
        {
          ...access,
          ...(isActive
            ? { body: { isActive: true }, method: 'PATCH' as const }
            : { method: 'DELETE' as const }),
        },
      );
      onUpdated(updated);
      return true;
    } catch (reason: unknown) {
      handleRequestError(reason, onUnauthorized, setError);
      return false;
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="service-panel-v2">
      <div className="service-panel-heading-v2">
        <h3>Service details</h3>
        <p>
          Keep the name, duration and standard fee patients and staff rely on.
        </p>
      </div>

      <div className="service-form-grid-v2">
        <label>
          <span>Service name</span>
          <MaterialInput
            disabled={!canManage || pending}
            maxLength={120}
            required
            value={form.name}
            onChange={(event) => {
              updateForm({ name: event.target.value });
            }}
          />
        </label>
        <label>
          <span>Duration</span>
          <div className="service-number-unit-v2 clinic-field-frame">
            <MaterialInput
              disabled={!canManage || pending}
              max={480}
              min={5}
              type="number"
              value={form.durationMinutes}
              onChange={(event) => {
                updateForm({ durationMinutes: event.target.value });
              }}
            />
            <span>minutes</span>
          </div>
        </label>
        <label>
          <span>Standard fee ({service.currency})</span>
          <MaterialInput
            disabled={!canManage || pending}
            max={1_000_000}
            min={0}
            placeholder="No fixed fee"
            step="0.01"
            type="number"
            value={form.fee}
            onChange={(event) => {
              updateForm({ fee: event.target.value });
            }}
          />
          <small>
            Current:{' '}
            {service.feeMinor === null
              ? 'No fixed fee'
              : formatClinicMoney(service.feeMinor, service.currency)}
          </small>
        </label>
        <label className="service-description-field-v2">
          <span>Description</span>
          <MaterialTextarea
            disabled={!canManage || pending}
            maxLength={1000}
            rows={4}
            value={form.description}
            onChange={(event) => {
              updateForm({ description: event.target.value });
            }}
          />
        </label>
      </div>

      {validation !== null && (
        <div className="inline-error" role="alert">
          {validation}
        </div>
      )}
      {error !== '' && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {saved && !dirty && <div className="success-banner">Changes saved.</div>}

      {canManage && (
        <div className="service-save-row-v2">
          <span>
            {dirty ? 'You have unsaved changes.' : 'Everything is up to date.'}
          </span>
          {dirty && (
            <MaterialButton
              className="plain-button"
              disabled={pending}
              onClick={() => {
                setSaved(false);
                setError('');
                setForm(initial);
              }}
              type="button"
            >
              Discard
            </MaterialButton>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending || !dirty || validation !== null}
            onClick={() => void save()}
            type="button"
          >
            {pending ? (
              <LoaderCircle aria-hidden="true" className="spin" size={16} />
            ) : (
              <Save aria-hidden="true" size={16} />
            )}
            {pending ? 'Saving…' : 'Save changes'}
          </MaterialButton>
        </div>
      )}

      {canManage && (
        <section className="service-status-zone-v2">
          <div>
            <strong>
              {service.isActive ? 'Service is active' : 'Service is inactive'}
            </strong>
            <span>
              {dirty
                ? 'Save or discard your changes before changing service status.'
                : service.isActive
                  ? 'Deactivating stops new bookings but keeps appointment and audit history.'
                  : 'Reactivate this service when it should be available for new bookings again.'}
            </span>
          </div>
          {service.isActive ? (
            <MaterialButton
              variant="contained"
              color="error"
              className="danger-button"
              disabled={pending || dirty}
              onClick={() => {
                setConfirmDeactivate(true);
              }}
              type="button"
            >
              Deactivate service
            </MaterialButton>
          ) : (
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              disabled={pending || dirty}
              onClick={() => void setActive(true)}
              type="button"
            >
              Reactivate service
            </MaterialButton>
          )}
        </section>
      )}

      {confirmDeactivate && (
        <SettingsConfirmDialog
          confirmLabel="Deactivate service"
          danger
          description="Patients and staff will no longer be able to create new bookings for this service. Existing appointments and history stay intact."
          onCancel={() => {
            setConfirmDeactivate(false);
          }}
          onConfirm={() => {
            void setActive(false).then((savedStatus) => {
              if (savedStatus) setConfirmDeactivate(false);
            });
          }}
          pending={pending}
          title={`Deactivate ${service.name}?`}
        />
      )}
    </div>
  );
}

function ServiceDoctorsPanel({
  access,
  canManage,
  doctors,
  onBusyChange,
  onDirtyChange,
  onUnauthorized,
  onUpdated,
  service,
}: {
  access: { clinicId: string; token: string };
  canManage: boolean;
  doctors: Doctor[];
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  onUnauthorized: () => void;
  onUpdated: (service: Service) => void;
  service: Service;
}) {
  const initial = useMemo(
    () => serviceDoctorDrafts(service, doctors),
    [doctors, service],
  );
  const [drafts, setDrafts] = useState<ServiceDoctorDraft[]>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setDrafts(initial);
    setError('');
    setSaved(false);
  }, [initial]);

  const validation = serviceDoctorDraftError(drafts);
  const dirty = !serviceDoctorDraftsEqual(drafts, initial);
  const bookingReadyAssigned = drafts.filter((draft) => {
    const doctor = doctors.find(({ id }) => id === draft.doctorId);
    return draft.assigned && doctor?.isActive === true && doctor.bookingReady;
  }).length;

  useEffect(() => {
    onDirtyChange(dirty);
    return () => {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onBusyChange(pending);
    return () => {
      onBusyChange(false);
    };
  }, [onBusyChange, pending]);

  function updateDraft(
    doctorId: string,
    patch: Partial<ServiceDoctorDraft>,
  ): void {
    setSaved(false);
    setError('');
    setDrafts((current) =>
      current.map((draft) =>
        draft.doctorId === doctorId ? { ...draft, ...patch } : draft,
      ),
    );
  }

  async function save(): Promise<void> {
    if (!canManage || !dirty || validation !== null) return;
    setPending(true);
    setError('');
    setSaved(false);
    try {
      const updated = await apiRequest(
        `/services/${service.id}/doctors`,
        serviceSchema,
        {
          ...access,
          body: { doctors: serviceDoctorPayload(drafts) },
          method: 'PUT',
        },
      );
      onUpdated(updated);
      setSaved(true);
    } catch (reason: unknown) {
      handleRequestError(reason, onUnauthorized, setError);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="service-panel-v2">
      <div className="service-panel-heading-v2">
        <h3>Doctors</h3>
        <p>
          Choose who can provide this service. Optional overrides apply only to
          this doctor-service pairing.
        </p>
      </div>

      {service.isActive && bookingReadyAssigned === 0 && (
        <div className="guided-notice service-warning-v2">
          <CircleAlert aria-hidden="true" size={17} />
          This active service needs at least one active assigned doctor with
          server-confirmed booking availability before patients can book it.
        </div>
      )}

      {doctors.length === 0 ? (
        <div className="service-empty-doctors-v2">
          <Stethoscope aria-hidden="true" size={25} />
          <strong>No doctors have been added yet</strong>
          <span>
            Add a doctor first, then return here to assign this service.
          </span>
        </div>
      ) : (
        <div className="service-doctor-list-v2">
          {doctors.map((doctor) => {
            const draft = drafts.find(({ doctorId }) => doctorId === doctor.id);
            if (draft === undefined) return null;
            const canAssign = doctor.isActive || draft.assigned;
            return (
              <MaterialCard
                className={`service-doctor-row-v2${draft.assigned ? ' assigned' : ''}`}
                key={doctor.id}
              >
                <label className="service-doctor-choice-v2">
                  <MaterialInput
                    checked={draft.assigned}
                    disabled={!canManage || pending || !canAssign}
                    type="checkbox"
                    onChange={(event) => {
                      updateDraft(doctor.id, {
                        assigned: event.target.checked,
                        ...(event.target.checked
                          ? {}
                          : {
                              durationOverrideMinutes: '',
                              feeOverride: '',
                            }),
                      });
                    }}
                  />
                  <span>
                    <strong>{doctor.name}</strong>
                    <small>
                      {doctor.specialization ?? 'No specialization'} ·{' '}
                      {doctor.isActive ? 'Active' : 'Inactive'}
                    </small>
                  </span>
                </label>

                {draft.assigned && (
                  <details className="service-doctor-overrides-v2">
                    <summary>
                      {draft.feeOverride === '' &&
                      draft.durationOverrideMinutes === ''
                        ? 'Uses Service price and duration · Customize'
                        : 'Custom price/duration'}
                    </summary>
                    <label>
                      <span>Fee override ({service.currency})</span>
                      <MaterialInput
                        disabled={!canManage || pending}
                        max={1_000_000}
                        min={0}
                        placeholder="Use service fee"
                        step="0.01"
                        type="number"
                        value={draft.feeOverride}
                        onChange={(event) => {
                          updateDraft(doctor.id, {
                            feeOverride: event.target.value,
                          });
                        }}
                      />
                    </label>
                    <label>
                      <span>Duration override</span>
                      <div className="service-number-unit-v2 clinic-field-frame">
                        <MaterialInput
                          disabled={!canManage || pending}
                          max={480}
                          min={5}
                          placeholder="Default"
                          type="number"
                          value={draft.durationOverrideMinutes}
                          onChange={(event) => {
                            updateDraft(doctor.id, {
                              durationOverrideMinutes: event.target.value,
                            });
                          }}
                        />
                        <span>min</span>
                      </div>
                    </label>
                  </details>
                )}
              </MaterialCard>
            );
          })}
        </div>
      )}

      {validation !== null && (
        <div className="inline-error" role="alert">
          {validation}
        </div>
      )}
      {error !== '' && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {saved && !dirty && (
        <div className="success-banner">Doctor assignments saved.</div>
      )}

      {canManage && doctors.length > 0 && (
        <div className="service-save-row-v2">
          <span>
            {dirty ? 'You have unsaved changes.' : 'Everything is up to date.'}
          </span>
          {dirty && (
            <MaterialButton
              className="plain-button"
              disabled={pending}
              onClick={() => {
                setSaved(false);
                setError('');
                setDrafts(initial);
              }}
              type="button"
            >
              Discard
            </MaterialButton>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending || !dirty || validation !== null}
            onClick={() => void save()}
            type="button"
          >
            {pending && (
              <LoaderCircle aria-hidden="true" className="spin" size={16} />
            )}
            {pending ? 'Saving…' : 'Save doctors'}
          </MaterialButton>
        </div>
      )}
    </div>
  );
}

function handleRequestError(
  reason: unknown,
  onUnauthorized: () => void,
  setError: (message: string) => void,
): void {
  if (reason instanceof ApiRequestError && reason.status === 401) {
    onUnauthorized();
    return;
  }
  setError(errorMessage(reason));
}
