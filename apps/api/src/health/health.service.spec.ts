import { describe, expect, it } from 'vitest';

import { HealthService } from './health.service.js';

describe('HealthService', () => {
  it('returns a valid liveness response', () => {
    const database = { ping: () => Promise.resolve() };
    const result = new HealthService(database).liveness();

    expect(result.service).toBe('api');
    expect(result.status).toBe('ok');
    expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
  });

  it('returns a stable readiness error without exposing the database failure', async () => {
    const database = {
      ping: () => Promise.reject(new Error('credential detail')),
    };
    const service = new HealthService(database);

    await expect(service.readiness()).rejects.toMatchObject({
      response: {
        code: 'DEPENDENCY_NOT_READY',
        message: 'A required service dependency is unavailable.',
        statusCode: 503,
      },
    });
  });
});
