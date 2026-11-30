import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@clinic/database';
import {
  groqPrivacyApproved,
  selectedPortfolioAiProvider,
} from './portfolio-ai-provider.js';

// Leave room for a single reply covering several independently verified topics.
export const generationCompletionLimit = 720;
export const verificationCompletionLimit = 40;
/** Groq reasoning tokens count against completion limits too. Reserve the
 * additional verification capacity before any request, never after execution. */
export function activeVerificationCompletionLimit(): number {
  return ['groq', 'rapidrouter'].includes(selectedPortfolioAiProvider() ?? '')
    ? 512
    : verificationCompletionLimit;
}

function defaultReservedCompletionTokens(): number {
  return generationCompletionLimit + activeVerificationCompletionLimit();
}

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

const budgetLogger = new Logger('PortfolioAiBudget');

function positiveLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const limit = Number(raw);
  return Number.isSafeInteger(limit) && limit >= 0 ? limit : 0;
}

/**
 * Keep interactive WhatsApp replies ahead of optional background lead analysis.
 * The headroom percentage is an operational default, not business content.
 */
export function shouldDeferLeadAnalysis(
  dailyCount: number,
  dailyLimit: number,
  activeCount: number,
  concurrentLimit: number,
  reservedReplyPercent = 25,
): boolean {
  const percent = Math.max(0, Math.min(100, reservedReplyPercent));
  const reservedDaily = Math.min(
    dailyLimit,
    Math.max(1, Math.ceil((dailyLimit * percent) / 100)),
  );
  return (
    dailyCount >= dailyLimit - reservedDaily ||
    activeCount >= Math.max(0, concurrentLimit - 1)
  );
}

/** Finite estimates for missing usage, not measured charges. Persist the
 * estimate with the attempt so changing providers cannot reprice history. */
export function estimatePortfolioAiReservation(completionTokens: number) {
  const provider = selectedPortfolioAiProvider();
  const promptTokens =
    positiveLimit(
      process.env.PORTFOLIO_AI_RESERVED_PROMPT_TOKENS,
      completionTokens >= 6500 ? 32_000 : 12_000,
    ) || 32_000;
  const inputMicrosPerToken = provider === 'rapidrouter' ? 0.15 : 10;
  const outputMicrosPerToken = provider === 'rapidrouter' ? 0.6 : 30;
  const costMicros =
    provider === 'groq' && groqPrivacyApproved()
      ? 0
      : Math.ceil(
          promptTokens * inputMicrosPerToken +
            completionTokens * outputMicrosPerToken,
        );
  return { promptTokens, costMicros };
}

/** Count attempts before calling the provider, including failed and retried calls. */
export async function reservePortfolioAiAttempt(
  client: PrismaClient,
  clinicId: string,
  conversationId: string,
  purpose:
    | 'CONTEXT_PLANNING'
    | 'CUSTOMER_REPLY'
    | 'LEAD_ANALYSIS'
    | 'INTENT_COMPILATION'
    | 'OWNER_PREVIEW' = 'CUSTOMER_REPLY',
  callCompletionTokens = defaultReservedCompletionTokens(),
  turnId?: string,
): Promise<string | null> {
  const deny = (reason: string): null => {
    const diagnostic = {
      event: 'PORTFOLIO_AI_RESERVATION_DENIED',
      clinicId,
      conversationId,
      purpose,
      reason,
    };
    if (purpose === 'CUSTOMER_REPLY') budgetLogger.warn(diagnostic);
    else budgetLogger.debug(diagnostic);
    return null;
  };
  // Every catalog batch reserves its own provider call and output capacity.
  if (
    !Number.isSafeInteger(callCompletionTokens) ||
    callCompletionTokens < 1 ||
    callCompletionTokens > 8000
  )
    return deny('invalid_token_reservation');
  // Planning shares the exact same customer-reply allowance as generation.
  // A feature flag must never silently increase the business's spend ceiling.
  const estimate = estimatePortfolioAiReservation(callCompletionTokens);
  const daily = positiveLimit(process.env.PORTFOLIO_AI_DAILY_ATTEMPTS, 100);
  const burst = positiveLimit(
    process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE,
    12,
  );
  const concurrent = positiveLimit(
    process.env.PORTFOLIO_AI_CONCURRENT_ATTEMPTS,
    3,
  );
  if (daily === 0 || burst === 0 || concurrent === 0)
    return deny('environment_limit_disabled');
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const subscription = await tx.businessSubscription.findUnique({
      where: { businessId: clinicId },
      select: {
        startsAt: true,
        endsAt: true,
        status: true,
        plan: {
          select: {
            aiDailyReplyLimit: true,
            aiDailyCompletionTokenLimit: true,
            aiDailyPromptTokenThreshold: true,
            aiDailyCostThresholdMicros: true,
          },
        },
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
      return deny('subscription_inactive');
    }
    const limit = Math.min(
      daily,
      subscription?.plan.aiDailyReplyLimit ?? daily,
    );
    const completionLimit = subscription?.plan.aiDailyCompletionTokenLimit;
    const promptThreshold =
      subscription?.plan.aiDailyPromptTokenThreshold ?? null;
    const costThreshold = subscription?.plan.aiDailyCostThresholdMicros ?? null;
    if (
      limit === 0 ||
      promptThreshold === 0 ||
      costThreshold === 0 ||
      (completionLimit != null && completionLimit < callCompletionTokens)
    ) {
      return deny('plan_limit_unavailable');
    }
    await tx.$executeRaw`
      DELETE FROM portfolio_ai_reply_attempts
      WHERE clinic_id = ${clinicId}::uuid AND created_at < clock_timestamp() - interval '30 days'
    `;
    // Only a durable retry of a previously reserved V2 turn is exempt from burst accounting.
    // All retries still reserve daily, concurrent, token and cost capacity.
    const retry =
      purpose === 'CUSTOMER_REPLY' && turnId !== undefined
        ? (
            await tx.$queryRaw<{ retry: boolean }[]>`
          SELECT EXISTS (
            SELECT 1 FROM conversation_turns t
            JOIN portfolio_ai_reply_attempts a ON a.turn_id = t.id
              AND a.clinic_id = t.clinic_id AND a.conversation_id = t.conversation_id
            WHERE t.id = ${turnId}::uuid AND t.clinic_id = ${clinicId}::uuid
              AND t.conversation_id = ${conversationId}::uuid
              AND t.status = 'CLAIMED' AND t.replan_count > 0
          ) AS retry
        `
          )[0]?.retry === true
        : false;
    const [counts] = await tx.$queryRaw<
      {
        daily: number;
        burst: number;
        active: number;
        completion: bigint;
        promptThresholdReached: boolean;
        costThresholdReached: boolean;
      }[]
    >`
      -- Treat missing usage as a full reservation even after an attempt finishes.
      SELECT count(*)::int AS daily,
             count(*) FILTER (
               WHERE conversation_id = ${conversationId}::uuid
               AND NOT burst_exempt
               AND created_at >= clock_timestamp() - interval '1 minute'
             )::int AS burst,
             count(*) FILTER (
               WHERE finished_at IS NULL AND created_at >= clock_timestamp() - interval '60 seconds'
             )::int AS active,
             COALESCE(sum(CASE
               WHEN finished_at IS NOT NULL AND provider_calls > 0
                    AND provider_calls = metered_calls
               THEN completion_tokens
               ELSE GREATEST(completion_tokens, reserved_completion_tokens)
             END), 0) AS completion,
             CASE WHEN ${promptThreshold}::int IS NULL THEN false
               ELSE COALESCE(sum(CASE
                 WHEN finished_at IS NOT NULL AND metered_calls = provider_calls
                   THEN prompt_tokens
                 ELSE GREATEST(prompt_tokens, reserved_prompt_tokens)
               END), 0) >= ${promptThreshold}::int
             END AS "promptThresholdReached",
             CASE WHEN ${costThreshold}::int IS NULL THEN false
               ELSE COALESCE(sum(CASE
                 WHEN finished_at IS NOT NULL AND cost_reported_calls = provider_calls
                   THEN provider_cost_credits
                 ELSE GREATEST(provider_cost_credits, reserved_cost_micros::numeric / 1000000)
               END), 0) >= ${costThreshold}::numeric / 1000000
             END AS "costThresholdReached"
      FROM portfolio_ai_reply_attempts
      WHERE clinic_id = ${clinicId}::uuid
        AND created_at >= clock_timestamp() - interval '1 day'
    `;
    const reservePercent = positiveLimit(
      process.env.PORTFOLIO_LEADS_REPLY_CAPACITY_PERCENT,
      25,
    );
    // Planning consumes the same allowance and should leave an attempt for the reply.
    const isPlanning = purpose === 'CONTEXT_PLANNING';
    if (!counts) return deny('usage_snapshot_unavailable');
    if (counts.daily >= limit) return deny('daily_attempt_limit');
    if (!retry && counts.burst >= burst)
      return deny('conversation_burst_limit');
    if (counts.active >= concurrent) return deny('concurrent_attempt_limit');
    if (counts.promptThresholdReached) return deny('prompt_threshold');
    if (counts.costThresholdReached) return deny('cost_threshold');
    if (
      completionLimit != null &&
      counts.completion + BigInt(callCompletionTokens) > BigInt(completionLimit)
    ) {
      return deny('completion_token_limit');
    }
    if (
      isPlanning &&
      (counts.daily >= limit - 1 ||
        counts.burst >= burst - 1 ||
        counts.active >= concurrent - 1)
    ) {
      return deny('reserve_customer_reply_capacity');
    }
    if (
      purpose !== 'CUSTOMER_REPLY' &&
      !isPlanning &&
      shouldDeferLeadAnalysis(
        counts.daily,
        limit,
        counts.active,
        concurrent,
        reservePercent,
      )
    ) {
      return deny('reserve_interactive_capacity');
    }
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO portfolio_ai_reply_attempts (id, clinic_id, conversation_id, created_at, reserved_completion_tokens, reserved_prompt_tokens, reserved_cost_micros, turn_id, burst_exempt)
      VALUES (${id}::uuid, ${clinicId}::uuid, ${conversationId}::uuid, clock_timestamp(), ${callCompletionTokens}, ${estimate.promptTokens}, ${estimate.costMicros}, ${turnId ?? null}::uuid, ${retry})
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
