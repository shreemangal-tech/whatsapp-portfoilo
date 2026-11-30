import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';

import { createDatabaseClient } from './database-client.js';

vi.mock('@prisma/adapter-pg', () => ({
  PrismaPg: vi.fn(function () {
    return {};
  }),
}));
vi.mock('./generated/client.js', () => ({
  PrismaClient: vi.fn(function () {
    return {};
  }),
}));

const connectionString = 'postgresql://test:test@localhost:5432/test';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('database connection pool configuration', () => {
  it.each(['', '   '])('uses 20 for blank pool max %j', (value) => {
    vi.stubEnv('DATABASE_POOL_MAX', value);
    createDatabaseClient({ connectionString });
    expect(PrismaPg).toHaveBeenCalledWith({
      connectionString,
      connectionTimeoutMillis: 15_000,
      max: 20,
    });
  });

  it('honors a valid configured pool max', () => {
    vi.stubEnv('DATABASE_POOL_MAX', ' 8 ');
    createDatabaseClient({ connectionString });
    expect(PrismaPg).toHaveBeenCalledWith({
      connectionString,
      connectionTimeoutMillis: 15_000,
      max: 8,
    });
  });

  it.each(['0', '-1', '2.5', 'invalid'])(
    'rejects invalid nonblank pool max %j',
    (value) => {
      vi.stubEnv('DATABASE_POOL_MAX', value);
      expect(() => createDatabaseClient({ connectionString })).toThrow(
        'DATABASE_POOL_MAX_INVALID',
      );
      expect(PrismaPg).not.toHaveBeenCalled();
    },
  );
});
