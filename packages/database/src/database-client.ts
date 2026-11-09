import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/client.js';

export interface DatabaseClientOptions {
  connectionString: string;
  connectionTimeoutMillis?: number;
  maxConnections?: number;
}

export function createDatabaseClient({
  connectionString,
  connectionTimeoutMillis = 5_000,
  maxConnections = 10,
}: DatabaseClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString,
    connectionTimeoutMillis,
    max: maxConnections,
  });
  return new PrismaClient({ adapter });
}
