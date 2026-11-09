import { describe, expect, it } from 'vitest';

import {
  operationalFailuresSchema,
  operationalReplayResultSchema,
} from './operations.js';

describe('operations contracts', () => {
  it('keeps failure summaries free of raw payloads and phone numbers', () => {
    const result = operationalFailuresSchema.parse({
      messages: [],
      reminders: [],
      webhooks: [
        {
          code: 'WEBHOOK_PROCESSING_FAILED',
          id: crypto.randomUUID(),
          receivedAt: new Date().toISOString(),
          retryCount: 8,
          payload: { secret: 'must-not-survive' },
        },
      ],
    });
    expect(result.webhooks[0]).not.toHaveProperty('payload');
  });

  it('accepts only queued replay results', () => {
    expect(
      operationalReplayResultSchema.safeParse({
        id: crypto.randomUUID(),
        status: 'FAILED',
      }).success,
    ).toBe(false);
  });
});
