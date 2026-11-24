import type { Prisma, PrismaClient } from '@clinic/database';
import { z } from 'zod';

/**
 * Pilot for transaction-local RLS context. Call only after authenticating the
 * tenant or resolving it from durable, verified gateway work. This setting
 * alone does not enforce RLS; retain explicit tenant predicates everywhere.
 */
export async function withTenantTransaction<T>(
  client: PrismaClient,
  clinicId: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const tenantId = z.uuid().parse(clinicId);
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.clinic_id', ${tenantId}, true)`;
    return run(tx);
  });
}
