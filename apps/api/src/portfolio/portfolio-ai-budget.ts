import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@clinic/database';

function positiveLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const limit = Number(raw);
  return Number.isSafeInteger(limit) && limit >= 0 ? limit : 0;
}

/** Count attempts before calling the provider, including failed and retried calls. */
export async function reservePortfolioAiAttempt(
  client: PrismaClient,
  clinicId: string,
  conversationId: string,
): Promise<string | null> {
  const daily = positiveLimit(process.env.PORTFOLIO_AI_DAILY_ATTEMPTS, 100);
  const burst = positiveLimit(
    process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE,
    3,
  );
  const concurrent = positiveLimit(
    process.env.PORTFOLIO_AI_CONCURRENT_ATTEMPTS,
    3,
  );
  if (daily === 0 || burst === 0 || concurrent === 0) return null;
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    await tx.$executeRaw`
      DELETE FROM portfolio_ai_reply_attempts
      WHERE clinic_id = ${clinicId}::uuid AND created_at < clock_timestamp() - interval '1 day'
    `;
    const [counts] = await tx.$queryRaw<
      { daily: number; burst: number; active: number }[]
    >`
      SELECT count(*)::int AS daily,
             count(*) FILTER (
               WHERE conversation_id = ${conversationId}::uuid
               AND created_at >= clock_timestamp() - interval '1 minute'
             )::int AS burst,
             count(*) FILTER (
               WHERE finished_at IS NULL AND created_at >= clock_timestamp() - interval '30 seconds'
             )::int AS active
      FROM portfolio_ai_reply_attempts
      WHERE clinic_id = ${clinicId}::uuid
    `;
    if (
      !counts ||
      counts.daily >= daily ||
      counts.burst >= burst ||
      counts.active >= concurrent
    ) {
      return null;
    }
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO portfolio_ai_reply_attempts (id, clinic_id, conversation_id, created_at)
      VALUES (${id}::uuid, ${clinicId}::uuid, ${conversationId}::uuid, clock_timestamp())
    `;
    return id;
  });
}

export async function finishPortfolioAiAttempt(
  client: PrismaClient,
  clinicId: string,
  id: string,
): Promise<void> {
  await client.$executeRaw`
    UPDATE portfolio_ai_reply_attempts SET finished_at = clock_timestamp()
    WHERE id = ${id}::uuid AND clinic_id = ${clinicId}::uuid
  `;
}
