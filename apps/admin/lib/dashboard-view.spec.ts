import { describe, expect, it } from 'vitest';

import { patientMessageFailureText } from './dashboard-view';

describe('patientMessageFailureText', () => {
  it('hides credentials and provider error details from clinic staff', () => {
    expect(
      patientMessageFailureText('PROVIDER_AUTHENTICATION_FAILED'),
    ).not.toMatch(/access token|authentication/i);
    expect(patientMessageFailureText('131026')).not.toContain('131026');
  });

  it('gives a plain recovery action', () => {
    expect(patientMessageFailureText('PROVIDER_RATE_LIMITED')).toMatch(
      /temporarily busy/i,
    );
    expect(patientMessageFailureText(null)).toMatch(/setup provider/i);
  });
});
