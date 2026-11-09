import { describe, it, expect } from 'vitest';
import { payloadRetentionDays } from '../src/operations/payload-retention.service.js';
describe('provider payload retention configuration', () => {
  it('uses the retained default and inclusive configured limits', () => {
    expect(payloadRetentionDays(undefined)).toBe(30);
    expect(payloadRetentionDays('1')).toBe(1);
    expect(payloadRetentionDays('365')).toBe(365);
  });
  it.each(['', '0', '366', '1.5', 'NaN', 'Infinity'])(
    'rejects invalid retention %s',
    (raw) => {
      expect(() => payloadRetentionDays(raw)).toThrow(
        'PAYLOAD_RETENTION_DAYS_INVALID',
      );
    },
  );
});
