import { describe, expect, it } from 'vitest';
import { auditLogQuerySchema } from './audit.js';

describe('retained audit query contract', () => {
  it('defaults to fifty and coerces bounded HTTP page sizes', () => {
    expect(auditLogQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(
      auditLogQuerySchema.parse({
        limit: '100',
        action: '',
        entityType: 'Doctor',
      }),
    ).toEqual({ limit: 100, action: '', entityType: 'Doctor' });
  });
  it.each([
    { limit: 101 },
    { limit: 0 },
    { cursor: '../clinic' },
    { action: 'x'.repeat(121) },
    { clinicId: 'untrusted' },
  ])('rejects invalid or extra filters: %j', (input) => {
    expect(auditLogQuerySchema.safeParse(input).success).toBe(false);
  });
});
