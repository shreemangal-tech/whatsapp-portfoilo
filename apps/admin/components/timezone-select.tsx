import { MaterialSelect } from './ui/material-controls';
import {
  clinicCurrencyOptions,
  clinicTimezoneOptions,
} from '../lib/clinic-form-options';

export function TimezoneSelect({
  label = 'Clinic timezone',
  helpText = 'Doctor schedules and appointment times use this timezone.',
  onChange,
  value,
}: {
  label?: string;
  helpText?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const isListed = clinicTimezoneOptions.some(
    (option) => option.value === value,
  );

  return (
    <label>
      <span>{label}</span>
      <MaterialSelect
        required
        aria-describedby="clinic-timezone-help"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {!isListed && <option value={value}>{value}</option>}
        {clinicTimezoneOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </MaterialSelect>
      <small className="field-help" id="clinic-timezone-help">
        {helpText}
      </small>
    </label>
  );
}

export function CurrencySelect({
  helpId = 'clinic-currency-help',
  helpText = 'Doctor and service fees use this currency.',
  label = 'Clinic currency',
  onChange,
  value,
}: {
  helpId?: string;
  helpText?: string;
  label?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const isListed = clinicCurrencyOptions.some(
    (option) => option.value === value,
  );
  return (
    <label>
      <span>{label}</span>
      <MaterialSelect
        required
        aria-describedby={helpId}
        aria-label={label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {!isListed && <option value={value}>{value}</option>}
        {clinicCurrencyOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </MaterialSelect>
      <small className="field-help" id={helpId}>
        {helpText}
      </small>
    </label>
  );
}
