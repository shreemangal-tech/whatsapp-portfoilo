import { describe, expect, it } from 'vitest';

import { currentRequestId, runWithRequestContext } from './request-context.js';

describe('request context', () => {
  it('keeps one request id across asynchronous work', async () => {
    await new Promise<void>((resolve) => {
      runWithRequestContext('request-test-123', () => {
        setTimeout(() => {
          expect(currentRequestId()).toBe('request-test-123');
          resolve();
        }, 0);
      });
    });
  });
});
