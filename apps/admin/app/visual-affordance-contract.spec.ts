// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('visual affordance contracts', () => {
  it('keeps every shared action variant visibly styled', () => {
    const globals = source('app/globals.css');
    const doctors = source('app/doctors-architecture.css');

    expect(globals).toContain('.secondary-action-button');
    expect(globals).toContain('.danger-outline-button');
    expect(doctors).toContain('.doctor-self-appointment-actions-v2 button');
  });

  it('keeps the appointment toolbar at six desktop tracks', () => {
    const appointments = source('app/appointments-architecture.css');

    expect(appointments).toMatch(
      /grid-template-columns:\s*auto auto minmax\(11rem, 1fr\) minmax\(9rem, 0\.75fr\)\s*minmax\(8rem, auto\) auto;/,
    );
    expect(appointments).toContain('.appointments-search-filter');
    expect(appointments).toMatch(
      /\.appointments-refresh \{\s*grid-column: 1 \/ -1;\s*grid-row: auto;/,
    );
  });

  it('preserves explicit row and destructive-action affordances', () => {
    const patients = source('components/patients-workspace.tsx');
    const services = source('components/services-workspace.tsx');
    const portal = source('components/patient-portal/portal-actions.tsx');

    expect(patients).toContain('patients-table table-interactive');
    expect(patients).toContain('patient-row-chevron');
    expect(services).toContain('services-table-v2 table-interactive');
    expect(services).toContain(
      'secondary-button compact service-row-action-v2',
    );
    expect(portal).toContain('portal-danger-button');
  });
});
