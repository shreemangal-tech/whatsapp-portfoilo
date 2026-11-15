import { MaterialSelect } from './ui/material-controls';
import {
  clinicCurrencyOptions,
  clinicTimezoneOptions,
} from '../lib/clinic-form-options';

export function TimezoneSelect({
  label = 'Timezone',
  helpText = 'Schedules and meeting times use this timezone.',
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
    <label className="clinic-select-field">
      <span>{label}</span>
      <MaterialSelect
        required
        aria-describedby="clinic-timezone-help"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {!isListed && (
          <option value={value} disabled={value === ''}>
            {value === '' ? 'Select timezone…' : value}
          </option>
        )}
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
  helpText = 'Service pricing and fees use this currency.',
  label = 'Currency',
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
    <label className="clinic-select-field">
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
        {!isListed && (
          <option value={value} disabled={value === ''}>
            {value === '' ? 'Select currency…' : value}
          </option>
        )}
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
