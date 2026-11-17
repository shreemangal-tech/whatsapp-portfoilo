import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@clinic/database';

export type PortfolioAiCallOutcome =
  | 'transport_error'
  | 'timeout'
  | 'rate_limited'
  | 'provider_rejected'
  | 'invalid_response'
  | 'response_received';

export type PortfolioAiReplyOutcome =
  | 'verified'
  | 'insufficient_evidence'
  | 'generation_unusable'
  | 'invalid_evidence'
  | 'verification_unusable'
  | 'verification_rejected'
  | 'deadline'
  | 'provider_error';

export interface PortfolioAiUsage {
  providerCalls: number;
  meteredCalls: number;
  promptTokens: number;
  completionTokens: number;
  costReportedCalls: number;
  providerCostCredits: number;
  generationDurationMs?: number;
  verificationDurationMs?: number;
  generationOutcome?: PortfolioAiCallOutcome;
  verificationOutcome?: PortfolioAiCallOutcome;
  replyOutcome?: PortfolioAiReplyOutcome;
}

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
    const subscription = await tx.businessSubscription.findUnique({
      where: { businessId: clinicId },
      select: {
        startsAt: true,
        endsAt: true,
        status: true,
        plan: { select: { aiDailyReplyLimit: true } },
      },
    });
    const now = new Date();
    if (
      subscription &&
      (subscription.startsAt > now ||
        subscription.endsAt <= now ||
        !['ACTIVE', 'PAYMENT_DUE', 'GRACE_PERIOD'].includes(
          subscription.status,
        ))
    ) {
      return null;
    }
    const limit = Math.min(
      daily,
      subscription?.plan.aiDailyReplyLimit ?? daily,
    );
    if (limit === 0) return null;
    await tx.$executeRaw`
      DELETE FROM portfolio_ai_reply_attempts
      WHERE clinic_id = ${clinicId}::uuid AND created_at < clock_timestamp() - interval '30 days'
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
        AND created_at >= clock_timestamp() - interval '1 day'
    `;
    if (
      !counts ||
      counts.daily >= limit ||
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
  usage?: PortfolioAiUsage,
): Promise<void> {
  await client.portfolioAiReplyAttempt.updateMany({
    where: { clinicId, id, finishedAt: null },
    data: {
      ...usage,
      ...(usage
        ? { providerCostCredits: usage.providerCostCredits.toFixed(9) }
        : {}),
      finishedAt: new Date(),
    },
  });
}
