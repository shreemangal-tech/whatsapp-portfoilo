import { describe, expect, it } from 'vitest';

import { healthResponseSchema } from './health.js';

describe('healthResponseSchema', () => {
  it('rejects a timestamp without an offset', () => {
    const result = healthResponseSchema.safeParse({
      service: 'api',
      status: 'ok',
      timestamp: '2026-08-07T10:00:00',
    });

    expect(result.success).toBe(false);
  });
});
