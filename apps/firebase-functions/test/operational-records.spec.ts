import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { operationalFailureQuerySchema } from '@clinic/contracts';
import { webhookOperationId } from '../src/operations/operational-records.js';

describe('operational reference and query boundary', () => {
  it('derives stable valid UUIDs separated by clinic and source', () => {
    const clinic = '12345678-1234-4234-8234-123456789abc';
    const id = webhookOperationId(clinic, 'a'.repeat(64));
    expect(z.uuid().safeParse(id).success).toBe(true);
    expect(webhookOperationId(clinic, 'a'.repeat(64))).toBe(id);
    expect(webhookOperationId(clinic, 'b'.repeat(64))).not.toBe(id);
    expect(
      webhookOperationId(
        '22345678-1234-4234-8234-123456789abc',
        'a'.repeat(64),
      ),
    ).not.toBe(id);
    expect(() => webhookOperationId(clinic, '../event')).toThrow();
  });
  it('keeps the retained default and validates bounded query inputs', () => {
    expect(operationalFailureQuerySchema.parse({})).toEqual({ limit: 25 });
    expect(operationalFailureQuerySchema.parse({ limit: '100' })).toEqual({
      limit: 100,
    });
    for (const raw of [{ limit: 0 }, { limit: 101 }, { clinicId: 'untrusted' }])
      expect(operationalFailureQuerySchema.safeParse(raw).success).toBe(false);
  });
});
