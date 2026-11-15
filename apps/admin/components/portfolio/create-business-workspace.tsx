'use client';

import { useState } from 'react';
import {
  clinicMembershipSchema,
  type ClinicMembership,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { CurrencySelect, TimezoneSelect } from '../timezone-select';
import { MaterialButton, MaterialInput } from '../ui/material-controls';

export function CreateBusinessWorkspace({
  token,
  onCreated,
}: {
  token: string;
  onCreated: (membership: ClinicMembership) => void;
}) {
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('');
  const [currency, setCurrency] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    try {
      onCreated(
        await apiRequest('/business/workspaces', clinicMembershipSchema, {
          token,
          method: 'POST',
          body: { name, timezone, currency },
        }),
      );
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="collection-state"
      aria-labelledby="create-business-title"
    >
      <h2 id="create-business-title">Create your business workspace</h2>
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label>
          <span>Business name</span>
          <MaterialInput
            required
            maxLength={160}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <TimezoneSelect
          label="Business timezone"
          helpText="Meetings use this timezone."
          value={timezone}
          onChange={setTimezone}
        />
        <CurrencySelect
          label="Business currency"
          helpText="Choose the currency for your business."
          value={currency}
          onChange={setCurrency}
        />
        {error && <p role="alert">{error}</p>}
        <MaterialButton
          type="submit"
          disabled={busy || !name.trim() || !timezone || !currency}
        >
          {busy ? 'Creating…' : 'Create business'}
        </MaterialButton>
      </form>
    </section>
  );
}
