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

function assertRedisUrl(value: string): void {
  const parsed = new URL(value);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use the redis or rediss protocol.');
  }
}
