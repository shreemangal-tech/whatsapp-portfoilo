import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/client.js';

export interface DatabaseClientOptions {
  connectionString: string;
  connectionTimeoutMillis?: number;
  maxConnections?: number;
}

function defaultPoolMax(): number {
  const configured = process.env.DATABASE_POOL_MAX?.trim();
  const value =
    configured === undefined || configured === '' ? 20 : Number(configured);
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error('DATABASE_POOL_MAX_INVALID');
  return value;
}

export function createDatabaseClient({
  connectionString,
  connectionTimeoutMillis = 15_000,
  maxConnections = defaultPoolMax(),
}: DatabaseClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString,
    connectionTimeoutMillis,
    max: maxConnections,
  });
  return new PrismaClient({ adapter });
}
