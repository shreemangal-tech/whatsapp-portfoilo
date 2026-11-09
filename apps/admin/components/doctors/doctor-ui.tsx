'use client';

import { MaterialButton, MaterialInput } from '../ui/material-controls';
import { CircleAlert } from 'lucide-react';

import { ModalSurface } from '../ui/modal-surface';

export function SectionHeading({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  return (
    <div className="doctor-section-heading-v2">
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

export function Field({
  disabled = false,
  error,
  help,
  id,
  label,
  min,
  onChange,
  required = false,
  step,
  type = 'text',
  value,
}: {
  disabled?: boolean | undefined;
  error?: string | undefined;
  help?: string | undefined;
  id?: string | undefined;
  label: string;
  min?: string | undefined;
  onChange: (value: string) => void;
  required?: boolean | undefined;
  step?: string | undefined;
  type?: 'number' | 'text' | undefined;
  value: string;
}) {
  const inputId = id ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const errorId = `${inputId}-error`;
  const helpId = `${inputId}-help`;
  return (
    <label htmlFor={inputId}>
      <span>{label}</span>
      <MaterialInput
        id={inputId}
        aria-describedby={
          error ? errorId : help !== undefined ? helpId : undefined
        }
        aria-invalid={Boolean(error)}
        disabled={disabled}
        min={min}
        required={required}
        step={step}
        type={type}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {error !== undefined && (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
      {help !== undefined && !error && <small id={helpId}>{help}</small>}
    </label>
  );
}

export function InlineLoading({ text }: { text: string }) {
  return <div className="inline-loading">{text}</div>;
}

export function InlineError({ message }: { message: string }) {
  return (
    <div className="inline-error" role="alert">
      <CircleAlert size={17} /> {message}
    </div>
  );
}

export function ConfirmDialog({
  confirmLabel,
  description,
  onCancel,
  onConfirm,
  pending,
  title,
}: {
  confirmLabel: string;
  description: string;
  onCancel: () => void;
  onConfirm: () => void;
  pending: boolean;
  title: string;
}) {
  const titleId = 'doctor-confirm-title';
  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="doctor-confirm-dialog-v2"
      onClose={pending ? () => undefined : onCancel}
    >
      <div>
        <CircleAlert aria-hidden="true" size={24} />
        <h2 id={titleId}>{title}</h2>
        <p>{description}</p>
      </div>
      <div className="doctor-confirm-actions-v2">
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-button"
          disabled={pending}
          type="button"
          onClick={onCancel}
        >
          Keep current setup
        </MaterialButton>
        <MaterialButton
          variant="contained"
          color="error"
          className="danger-button"
          disabled={pending}
          type="button"
          onClick={onConfirm}
        >
          {pending ? 'Saving…' : confirmLabel}
        </MaterialButton>
      </div>
    </ModalSurface>
  );
}
