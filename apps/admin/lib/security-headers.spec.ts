import { describe, expect, it } from 'vitest';

import {
  contentSecurityPolicy,
  patientPortalContentSecurityPolicy,
} from './security-headers';

describe('content security policy', () => {
  it('allows React development debugging only in development', () => {
    const policy = contentSecurityPolicy({
      apiBaseUrl: 'http://localhost:3001/api/v1',
      isDevelopment: true,
    });

    expect(policy).toContain("'unsafe-eval'");
  });

  it('keeps unsafe eval out of production', () => {
    const policy = contentSecurityPolicy({
      apiBaseUrl: 'https://api.example.test/api/v1',
      isDevelopment: false,
    });

    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain(
      "connect-src 'self' https://api.example.test https:",
    );
    expect(policy).toContain('script-src');
    expect(policy).toContain('https://connect.facebook.net');
    expect(policy).toContain(
      'frame-src https://business.facebook.com https://www.facebook.com https://web.facebook.com',
    );
  });

  it('keeps the patient portal isolated from Meta and arbitrary HTTPS origins', () => {
    const policy = patientPortalContentSecurityPolicy({
      apiBaseUrl: 'https://api.example.test/api/v1',
    });

    expect(policy).toContain("base-uri 'none'");
    expect(policy.split('; ')).toContain(
      "connect-src 'self' https://api.example.test",
    );
    expect(policy).not.toContain('connect.facebook.net');
    expect(policy).not.toContain('business.facebook.com');
    expect(policy.split(/\s+/)).not.toContain('https:');
  });
});
