import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import {
  bullMqProducerConnection,
  bullMqWorkerConcurrency,
  bullMqWorkerConnection,
  isFinalAttempt,
} from './bullmq-connection.js';

describe('BullMQ connection and retry boundaries', () => {
  it.each(['', '   '])(
    'defaults blank optional worker concurrency %j',
    (value) => {
      expect(
        bullMqWorkerConcurrency(
          new ConfigService({ WORKER_CONCURRENCY: value }),
        ),
      ).toBe(5);
    },
  );
  it('uses bounded producer retries and worker-compatible blocking connections', () => {
    const config = new ConfigService({ REDIS_URL: 'redis://localhost:6379' });
    expect(bullMqProducerConnection(config)).toMatchObject({
      maxRetriesPerRequest: 1,
    });
    expect(bullMqWorkerConnection(config)).toMatchObject({
      maxRetriesPerRequest: null,
    });
  });

  it.each(['0', '-1', '33', '1.5', 'NaN'])(
    'rejects invalid worker concurrency %s',
    (value) => {
      expect(() =>
        bullMqWorkerConcurrency(
          new ConfigService({ WORKER_CONCURRENCY: value }),
        ),
      ).toThrow('WORKER_CONCURRENCY');
    },
  );

  it('uses the configured bounded concurrency and recognizes exhaustion', () => {
    expect(
      bullMqWorkerConcurrency(new ConfigService({ WORKER_CONCURRENCY: '5' })),
    ).toBe(5);
    expect(isFinalAttempt(6, 8)).toBe(false);
    expect(isFinalAttempt(7, 8)).toBe(true);
    expect(isFinalAttempt(0, undefined)).toBe(true);
  });
});
