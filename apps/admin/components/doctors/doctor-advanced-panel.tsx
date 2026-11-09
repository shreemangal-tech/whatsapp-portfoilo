'use client';

import { MaterialButton } from '../ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

import { doctorSchema, type Doctor } from '@clinic/contracts';

import { apiRequest } from '../../lib/api-client';
import { handleDoctorRequestError } from './doctor-helpers';
import type { DoctorAccess } from './doctor-types';
import { Field, InlineError, SectionHeading } from './doctor-ui';

export function DoctorAdvancedPanel({
  access,
  canManage,
  doctor,
  onDirtyChange,
  onSaved,
  onUnauthorized,
}: {
  access: DoctorAccess;
  canManage: boolean;
  doctor: Doctor;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (message?: string) => void;
  onUnauthorized: () => void;
}) {
  const initial = () => doctorAdvancedForm(doctor);
  const [form, setForm] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const dirty = JSON.stringify(form) !== JSON.stringify(initial());

  useEffect(() => {
    setForm(doctorAdvancedForm(doctor));
  }, [doctor]);

  useEffect(() => {
    onDirtyChange(dirty);
    return () => {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);

  function save(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();

    const validation = validateAdvancedForm(form);
    if (validation !== null) {
      setError(validation);
      return;
    }

    const duration = Number(form.defaultSlotDurationMinutes);
    const fee = Number(form.fee);
    setPending(true);
    setError('');

    void apiRequest(`/doctors/${doctor.id}`, doctorSchema, {
      ...access,
      body: {
        bookingHorizonDays:
          form.bookingHorizonDays === ''
            ? null
            : Number(form.bookingHorizonDays),
        consultationFeeMinor: Math.round(fee * 100),
        defaultSlotDurationMinutes: duration,
        leadTimeMinutes:
          form.leadTimeMinutes === '' ? null : Number(form.leadTimeMinutes),
      },
      method: 'PATCH',
    })
      .then(() => {
        onSaved('Advanced doctor settings saved.');
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <form className="doctor-form-v2" onSubmit={save}>
      <SectionHeading
        title="Advanced booking exceptions"
        text="Leave doctor-specific booking rules blank to use Clinic defaults."
      />
      <p className="muted-copy">
        Most appointments use the Service price and duration. The legacy values
        below remain only for compatibility with older records and fallbacks.
      </p>

      <div className="form-grid">
        <Field
          disabled={!canManage}
          label="Doctor booking horizon (days)"
          min="1"
          type="number"
          value={form.bookingHorizonDays}
          onChange={(bookingHorizonDays) => {
            setForm({ ...form, bookingHorizonDays });
          }}
        />
        <Field
          disabled={!canManage}
          label="Doctor minimum notice (minutes)"
          min="0"
          type="number"
          value={form.leadTimeMinutes}
          onChange={(leadTimeMinutes) => {
            setForm({ ...form, leadTimeMinutes });
          }}
        />
        <Field
          disabled={!canManage}
          label={`Legacy fee (${doctor.currency})`}
          min="0"
          step="0.01"
          type="number"
          value={form.fee}
          onChange={(fee) => {
            setForm({ ...form, fee });
          }}
        />
        <Field
          disabled={!canManage}
          label="Legacy default duration (minutes)"
          min="5"
          type="number"
          value={form.defaultSlotDurationMinutes}
          onChange={(defaultSlotDurationMinutes) => {
            setForm({ ...form, defaultSlotDurationMinutes });
          }}
        />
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
            {pending ? 'Saving…' : 'Save advanced settings'}
          </MaterialButton>
        </div>
      )}
    </form>
  );
}

function doctorAdvancedForm(doctor: Doctor) {
  return {
    bookingHorizonDays:
      doctor.bookingHorizonDays === null
        ? ''
        : String(doctor.bookingHorizonDays),
    defaultSlotDurationMinutes: String(doctor.defaultSlotDurationMinutes),
    fee: String(doctor.consultationFeeMinor / 100),
    leadTimeMinutes:
      doctor.leadTimeMinutes === null ? '' : String(doctor.leadTimeMinutes),
  };
}

function validateAdvancedForm(
  form: ReturnType<typeof doctorAdvancedForm>,
): string | null {
  if (form.bookingHorizonDays !== '') {
    const horizon = Number(form.bookingHorizonDays);
    if (!Number.isInteger(horizon) || horizon < 1 || horizon > 365) {
      return 'Doctor booking horizon must be between 1 and 365 days.';
    }
  }

  if (form.leadTimeMinutes !== '') {
    const leadTime = Number(form.leadTimeMinutes);
    if (!Number.isInteger(leadTime) || leadTime < 0 || leadTime > 10_080) {
      return 'Doctor minimum notice must be between 0 and 10,080 minutes.';
    }
  }

  const fee = Number(form.fee);
  if (!Number.isFinite(fee) || fee < 0) {
    return 'Enter a valid legacy consultation fee.';
  }

  const duration = Number(form.defaultSlotDurationMinutes);
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
    return 'Legacy default duration must be between 5 and 480 minutes.';
  }

  return null;
}
