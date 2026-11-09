import { afterEach, describe, expect, it } from 'vitest';

import { bootstrapWorker } from './worker.js';

describe('worker bootstrap', () => {
  const original = process.env.QUEUE_WORKERS_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.QUEUE_WORKERS_ENABLED;
    else process.env.QUEUE_WORKERS_ENABLED = original;
  });

  it('refuses to start without explicit worker enablement', async () => {
    process.env.QUEUE_WORKERS_ENABLED = 'false';
    await expect(bootstrapWorker()).rejects.toThrow(
      'Worker process requires QUEUE_WORKERS_ENABLED=true.',
    );
  });
});
