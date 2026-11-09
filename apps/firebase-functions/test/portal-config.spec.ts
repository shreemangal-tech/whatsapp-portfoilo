import { describe, expect, it } from 'vitest';
import { portalOrigin } from '../src/patient-portal/portal-records.js';

describe('explicit patient portal origin', () => {
  it('accepts a canonical HTTPS origin and permits local HTTP only in emulator mode', () => {
    expect(portalOrigin('https://portal.example.test', 'production')).toBe(
      'https://portal.example.test',
    );
    expect(portalOrigin('http://localhost:3000', 'emulator')).toBe(
      'http://localhost:3000',
    );
    expect(portalOrigin('http://127.0.0.1:3000', 'emulator')).toBe(
      'http://127.0.0.1:3000',
    );
    expect(() => portalOrigin('http://localhost:3000', 'staging')).toThrow();
    expect(() =>
      portalOrigin('http://foreign.example.test', 'emulator'),
    ).toThrow();
  });
  it.each([
    'https://user:secret@portal.example.test',
    'https://portal.example.test/path',
    'https://portal.example.test?query=x',
    'https://portal.example.test#x',
    'javascript:alert(1)',
    '',
  ])('rejects non-origin configuration %s', (value) => {
    expect(() => portalOrigin(value, 'production')).toThrow();
  });
});
