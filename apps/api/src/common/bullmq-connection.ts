import type { ConfigService } from '@nestjs/config';
import type { ConnectionOptions } from 'bullmq';

export const BULLMQ_PREFIX = 'clinic';

export function bullMqProducerConnection(
  config: ConfigService,
): ConnectionOptions {
  const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
  assertRedisUrl(url);
  return { connectTimeout: 2_000, maxRetriesPerRequest: 1, url };
}

export function bullMqWorkerConnection(
  config: ConfigService,
): ConnectionOptions {
  const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
  assertRedisUrl(url);
  return { connectTimeout: 2_000, maxRetriesPerRequest: null, url };
}

/** Bounded parallelism; lane and message mutations retain their database locks. */
export function bullMqWorkerConcurrency(config: ConfigService): number {
  const raw = config.get<string>('WORKER_CONCURRENCY')?.trim();
  const value = raw === undefined || raw === '' ? 5 : Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 32)
    throw new Error('WORKER_CONCURRENCY must be an integer from 1 to 32.');
  return value;
}

export function isFinalAttempt(
  attemptsMade: number,
  configuredAttempts: number | undefined,
): boolean {
  return attemptsMade + 1 >= (configuredAttempts ?? 1);
}

function assertRedisUrl(value: string): void {
  const parsed = new URL(value);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use the redis or rediss protocol.');
  }
}
