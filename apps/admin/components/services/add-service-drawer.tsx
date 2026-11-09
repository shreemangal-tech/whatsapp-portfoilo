'use client';

import {
  MaterialButton,
  MaterialInput,
  MaterialTextarea,
} from '../ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useState } from 'react';
import { LoaderCircle, Stethoscope, X } from 'lucide-react';

import { serviceSchema, type Service } from '@clinic/contracts';

import {
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../../lib/api-client';
import { SettingsConfirmDialog } from '../settings/settings-ui';
import { ModalSurface } from '../ui/modal-surface';
import { amountToMinor, serviceDetailsError } from './service-runtime';

export function AddServiceDrawer({
  access,
  currency,
  onClose,
  onCreated,
  onDirtyChange,
  onUnauthorized,
}: {
  access: { clinicId: string; token: string };
  currency: string;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onCreated: (service: Service) => void;
  onUnauthorized: () => void;
}) {
  const [form, setForm] = useState({
    description: '',
    durationMinutes: '30',
    fee: '',
    name: '',
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const titleId = 'add-service-title';
  const dirty =
    form.description !== '' ||
    form.durationMinutes !== '30' ||
    form.fee !== '' ||
    form.name !== '';

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange(false);
    },
    [onDirtyChange],
  );

  function requestClose(): void {
    if (pending) return;
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }

  function updateForm(patch: Partial<typeof form>): void {
    setError('');
    setForm((current) => ({ ...current, ...patch }));
  }

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const validation = serviceDetailsError(form);
    if (validation !== null) {
      setError(validation);
      return;
    }
    setPending(true);
    setError('');
    void apiRequest('/services', serviceSchema, {
      ...access,
      body: {
        description: form.description.trim() || null,
        durationMinutes: Number(form.durationMinutes),
        feeMinor: amountToMinor(form.fee),
        name: form.name.trim(),
      },
      method: 'POST',
    })
      .then(onCreated)
      .catch((reason: unknown) => {
        if (reason instanceof ApiRequestError && reason.status === 401) {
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
      ariaLabelledBy={titleId}
      className="desktop-drawer service-create-drawer-v2"
      onClose={requestClose}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">New service</p>
          <h2 id={titleId}>Add service</h2>
          <p>
            Create the service first, then choose which doctors can provide it.
          </p>
        </div>
        <MaterialButton
          aria-label="Close add service"
          className="icon-button"
          disabled={pending}
          onClick={requestClose}
          type="button"
        >
          <X aria-hidden="true" size={19} />
        </MaterialButton>
      </header>

      <form className="desktop-drawer-form" onSubmit={submit}>
        <div className="desktop-drawer-body service-create-body-v2">
          <div className="service-form-grid-v2">
            <label>
              <span>Service name</span>
              <MaterialInput
                required
                maxLength={120}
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
                  required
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
              <span>Standard fee ({currency})</span>
              <MaterialInput
                max={1_000_000}
                min={0}
                placeholder="Optional"
                step="0.01"
                type="number"
                value={form.fee}
                onChange={(event) => {
                  updateForm({ fee: event.target.value });
                }}
              />
              <small>
                Leave blank when the service does not have a fixed fee.
              </small>
            </label>
            <label className="service-description-field-v2">
              <span>Description</span>
              <MaterialTextarea
                maxLength={1000}
                placeholder="Optional patient-friendly description"
                rows={4}
                value={form.description}
                onChange={(event) => {
                  updateForm({ description: event.target.value });
                }}
              />
            </label>
          </div>

          <div className="guided-notice service-guided-notice-v2">
            <Stethoscope aria-hidden="true" size={17} />
            After creation, assign at least one active doctor with working hours
            before patients can book this service.
          </div>

          {error !== '' && (
            <div className="inline-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <footer className="desktop-drawer-footer">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={pending}
            onClick={requestClose}
            type="button"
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
            {pending && (
              <LoaderCircle aria-hidden="true" className="spin" size={17} />
            )}
            {pending ? 'Adding…' : 'Add service'}
          </MaterialButton>
        </footer>
      </form>

      {confirmClose && (
        <SettingsConfirmDialog
          confirmLabel="Discard changes"
          description="You have started this service but have not created it yet. Discard these changes?"
          onCancel={() => {
            setConfirmClose(false);
          }}
          onConfirm={() => {
            onDirtyChange(false);
            onClose();
          }}
          pending={false}
          title="Discard new service?"
        />
      )}
    </ModalSurface>
  );
}
