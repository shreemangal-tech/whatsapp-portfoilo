import { describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import {
  estimatePortfolioAiReservation,
  reservePortfolioAiAttempt,
  shouldDeferLeadAnalysis,
} from './portfolio-ai-budget.js';

describe('Customer reply quota protection for opt-in background lead analysis', () => {
  it('reserves plan-aware daily attempt headroom for live WhatsApp replies', () => {
    expect(shouldDeferLeadAnalysis(6, 10, 0, 3, 25)).toBe(false);
    expect(shouldDeferLeadAnalysis(8, 10, 0, 3, 25)).toBe(true);
    expect(shouldDeferLeadAnalysis(75, 100, 0, 3, 25)).toBe(true);
  });

  it('reserves at least one reply attempt on very small plans', () => {
    expect(shouldDeferLeadAnalysis(0, 1, 0, 3, 25)).toBe(true);
    expect(shouldDeferLeadAnalysis(0, 2, 0, 3, 25)).toBe(false);
    expect(shouldDeferLeadAnalysis(1, 2, 0, 3, 25)).toBe(true);
  });

  it('leaves one concurrent slot free for interactive replies', () => {
    expect(shouldDeferLeadAnalysis(0, 100, 1, 3, 25)).toBe(false);
    expect(shouldDeferLeadAnalysis(0, 100, 2, 3, 25)).toBe(true);
    expect(shouldDeferLeadAnalysis(0, 100, 0, 1, 25)).toBe(true);
  });

  it('clamps invalid percent boundaries rather than exceeding the plan limit', () => {
    expect(shouldDeferLeadAnalysis(0, 10, 0, 3, 1000)).toBe(true);
    expect(shouldDeferLeadAnalysis(9, 10, 0, 3, -100)).toBe(true);
  });
});

describe('Every model call receives its own accurate reservation', () => {
  const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
  const setup = (completionLimit = 5000) => {
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            daily: 0,
            burst: 0,
            active: 0,
            completion: 0n,
            promptThresholdReached: false,
            costThresholdReached: false,
          },
        ]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      businessSubscription: {
        findUnique: vi.fn().mockResolvedValue({
          startsAt: new Date('2025-01-01'),
          endsAt: new Date('2035-01-01'),
          status: 'ACTIVE',
          plan: {
            aiDailyReplyLimit: 100,
            aiDailyCompletionTokenLimit: completionLimit,
            aiDailyPromptTokenThreshold: null,
            aiDailyCostThresholdMicros: null,
          },
        }),
      },
    };
    const client = {
      $transaction: vi.fn(
        async (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    };
    return { tx, client };
  };

  it('reserves finite cost estimates for missing usage and zero for attested free Groq', () => {
    try {
      vi.stubEnv('AI_PROVIDER', 'rapidrouter');
      vi.stubEnv('PORTFOLIO_AI_RESERVED_PROMPT_TOKENS', '32000');
      expect(estimatePortfolioAiReservation(6500)).toEqual({
        promptTokens: 32000,
        costMicros: 8700,
      });
      vi.stubEnv('AI_PROVIDER', 'groq');
      vi.stubEnv('GROQ_ZDR_CONFIRMED', 'true');
      vi.stubEnv('GROQ_FREE_TIER_CONFIRMED', 'true');
      expect(estimatePortfolioAiReservation(6500).costMicros).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reserves the actual 2400 tokens for each individual compilation batch', async () => {
    const { client, tx } = setup();
    const reserved = await reservePortfolioAiAttempt(
      client as never,
      clinicId,
      clinicId,
      'INTENT_COMPILATION',
      2400,
    );
    expect(reserved).toBeTypeOf('string');
    const insert = tx.$executeRaw.mock.calls[1] as unknown[];
    expect(insert).toContain(2400);
  });

  it('blocks index compilation when a tenant has insufficient plan headroom', async () => {
    const { client, tx } = setup(1500);
    await expect(
      reservePortfolioAiAttempt(
        client as never,
        clinicId,
        clinicId,
        'INTENT_COMPILATION',
        2400,
      ),
    ).resolves.toBeNull();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it.each(['CONTEXT_PLANNING', 'CUSTOMER_REPLY'] as const)(
    'leaves the final burst attempt for a reply when reserving %s',
    async (purpose) => {
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '3');
      try {
        const { client, tx } = setup();
        tx.$queryRaw
          .mockReset()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              daily: 2,
              burst: 2,
              active: 0,
              completion: 0n,
              promptThresholdReached: false,
              costThresholdReached: false,
            },
          ]);
        const attempt = await reservePortfolioAiAttempt(
          client as never,
          clinicId,
          clinicId,
          purpose,
        );
        if (purpose === 'CONTEXT_PLANNING') expect(attempt).toBeNull();
        else expect(attempt).toBeTypeOf('string');
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it.each([
    ['daily_attempt_limit', { daily: 100 }],
    ['conversation_burst_limit', { burst: 3 }],
    ['concurrent_attempt_limit', { active: 3 }],
    ['prompt_threshold', { promptThresholdReached: true }],
    ['cost_threshold', { costThresholdReached: true }],
    ['completion_token_limit', { completion: 4900n }],
  ] as const)(
    'logs %s without changing quota authorization',
    async (reason, overrides) => {
      vi.stubEnv('PORTFOLIO_AI_DAILY_ATTEMPTS', '100');
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '3');
      vi.stubEnv('PORTFOLIO_AI_CONCURRENT_ATTEMPTS', '3');
      const logger = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      try {
        const { client, tx } = setup();
        tx.$queryRaw
          .mockReset()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              daily: 0,
              burst: 0,
              active: 0,
              completion: 0n,
              promptThresholdReached: false,
              costThresholdReached: false,
              ...overrides,
            },
          ]);
        await expect(
          reservePortfolioAiAttempt(
            client as never,
            clinicId,
            clinicId,
            'CUSTOMER_REPLY',
          ),
        ).resolves.toBeNull();
        expect(logger).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'PORTFOLIO_AI_RESERVATION_DENIED',
            reason,
          }),
        );
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      } finally {
        logger.mockRestore();
        vi.unstubAllEnvs();
      }
    },
  );

  it('admits ten rapid customer reservations under the default burst cap', async () => {
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', undefined);
    try {
      for (let burst = 0; burst < 10; burst++) {
        const { client, tx } = setup();
        tx.$queryRaw
          .mockReset()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              daily: burst,
              burst,
              active: 0,
              completion: 0n,
              promptThresholdReached: false,
              costThresholdReached: false,
            },
          ]);
        await expect(
          reservePortfolioAiAttempt(client as never, clinicId, clinicId),
        ).resolves.toBeTypeOf('string');
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('exempts previously reserved durable retries from burst but not daily quota', async () => {
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '3');
    try {
      const { client, tx } = setup();
      tx.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ retry: true }])
        .mockResolvedValueOnce([
          {
            daily: 3,
            burst: 3,
            active: 0,
            completion: 0n,
            promptThresholdReached: false,
            costThresholdReached: false,
          },
        ]);
      await expect(
        reservePortfolioAiAttempt(
          client as never,
          clinicId,
          clinicId,
          'CUSTOMER_REPLY',
          1000,
          clinicId,
        ),
      ).resolves.toBeTypeOf('string');
      expect(tx.$executeRaw.mock.calls[1]).toContain(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects invalid per-call reservations instead of silently undercounting', async () => {
    const { client } = setup();
    await expect(
      reservePortfolioAiAttempt(
        client as never,
        clinicId,
        clinicId,
        'INTENT_COMPILATION',
        20000,
      ),
    ).resolves.toBeNull();
    expect(client.$transaction).not.toHaveBeenCalled();
  });
});
