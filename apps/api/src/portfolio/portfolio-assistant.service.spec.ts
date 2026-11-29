import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { defaultBusinessAssistantText } from '@clinic/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortfolioAssistantService } from './portfolio-assistant.service.js';
import type * as AiBudget from './portfolio-ai-budget.js';
import {
  reservePortfolioAiAttempt,
  finishPortfolioAiAttempt,
} from './portfolio-ai-budget.js';

vi.mock('./portfolio-ai-budget.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AiBudget>()),
  reservePortfolioAiAttempt: vi.fn().mockResolvedValue('preview-ai-attempt'),
  finishPortfolioAiAttempt: vi.fn().mockResolvedValue(undefined),
}));

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const config = {
  welcomeText: 'Welcome to our shop!',
  fallbackText: 'The owner can answer that in this chat.',
  items: [
    {
      id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
      question: 'How much is delivery?',
      answer: 'Delivery is free over ₹500.',
      keywords: ['delivery cost'],
      enabled: true,
      showInMenu: true,
    },
  ],
};

function setup() {
  const saved = {
    clinicId,
    ...config,
    itemsJson: config.items,
    updatedAt: new Date('2026-11-10T10:00:00.000Z'),
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    clinic: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'Acme Business' }),
    },
    portfolioProfile: { upsert: vi.fn().mockResolvedValue({}) },
    portfolioAssistant: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(saved),
    },
  };
  const client = {
    portfolioAssistant: { findUnique: vi.fn().mockResolvedValue(null) },
    clinic: {
      findUnique: vi.fn().mockResolvedValue({
        name: 'Acme Business',
        phone: null,
        timezone: 'Asia/Kolkata',
        email: null,
        portfolioProfile: {
          description: 'Owner-approved business information.',
        },
        portfolioCalendar: null,
      }),
    },
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  return {
    service: new PortfolioAssistantService({ client } as never, audit, {
      slots: vi.fn(),
    } as never),
    client,
    tx,
    audit,
  };
}

describe('Business assistant owner isolation (code-only tests)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.mocked(reservePortfolioAiAttempt).mockResolvedValue(
      'preview-ai-attempt',
    );
  });

  it('denies non-owner reads and updates without querying', async () => {
    const { service, client } = setup();
    await expect(service.get(clinicId, 'STAFF')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.put(clinicId, 'STAFF', config, 'actor'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.portfolioAssistant.findUnique).not.toHaveBeenCalled();
    expect(client.$transaction).not.toHaveBeenCalled();
  });
  it('loads an empty default configuration scoped to the authenticated business', async () => {
    const { service, client } = setup();
    const result = await service.get(clinicId, 'OWNER');
    expect(result.businessId).toBe(clinicId);
    expect(result.items).toEqual([]);
    expect(client.portfolioAssistant.findUnique).toHaveBeenCalledWith({
      where: { clinicId },
    });
  });
  it('never claims AI indexing is ready for an invalid/stale source hash', async () => {
    const { service, client } = setup();
    client.portfolioAssistant.findUnique.mockResolvedValue({
      ...config,
      clinicId,
      itemsJson: config.items,
      aiEnabled: true,
      businessInstructions: '',
      intentCatalogJson: {
        version: 1,
        sourceHash: '0'.repeat(64),
        intents: [],
      },
      updatedAt: new Date('2026-11-20T10:00:00.000Z'),
      intentIndexRequestedAt: null,
    });
    await expect(service.get(clinicId, 'OWNER')).resolves.toMatchObject({
      intentLearningStatus: 'NOT_COMPILED',
    });
  });

  it('shows a retrying index after provider/quota trouble without losing FAQs', async () => {
    const { service, client } = setup();
    client.portfolioAssistant.findUnique.mockResolvedValue({
      ...config,
      clinicId,
      itemsJson: config.items,
      aiEnabled: true,
      businessInstructions: '',
      updatedAt: new Date('2026-11-20T10:00:00.000Z'),
      intentIndexRequestedAt: new Date('2026-11-20T10:00:00.000Z'),
      intentIndexLastError: 'MODEL_OR_BUDGET_UNAVAILABLE',
    });
    await expect(service.get(clinicId, 'OWNER')).resolves.toMatchObject({
      intentLearningStatus: 'RETRYING',
      items: config.items,
    });
  });

  it('never enables background lead extraction without an explicit owner opt-in and working AI', async () => {
    const { service, tx } = setup();
    await expect(
      service.put(
        clinicId,
        'OWNER',
        {
          ...config,
          aiEnabled: false,
          leadAnalysisEnabled: true,
        },
        'owner-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.portfolioAssistant.upsert).not.toHaveBeenCalled();
  });

  it('blocks new AI activation with the shipped recovery example', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-model');
    const { service, tx } = setup();
    await expect(
      service.put(
        clinicId,
        'OWNER',
        {
          ...config,
          aiEnabled: true,
          fallbackText: ` ${defaultBusinessAssistantText.fallbackText} `,
        },
        'actor',
      ),
    ).rejects.toThrow('Publish your own recovery message');
    expect(tx.portfolioAssistant.upsert).not.toHaveBeenCalled();
  });

  it('does not allow an active ready tenant to replace recovery with the shipped example', async () => {
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      ...config,
      aiEnabled: true,
    });
    await expect(
      service.put(
        clinicId,
        'OWNER',
        { ...config, fallbackText: defaultBusinessAssistantText.fallbackText },
        'actor',
      ),
    ).rejects.toThrow('Publish your own recovery message');
    expect(tx.portfolioAssistant.upsert).not.toHaveBeenCalled();
  });

  it('saves the per-business lead-analysis choice independently of AI replies', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-model');
    const { service, tx } = setup();
    tx.portfolioAssistant.upsert.mockResolvedValueOnce({
      clinicId,
      ...config,
      aiEnabled: true,
      leadAnalysisEnabled: true,
      responseTargetMinutes: null,
      handoffEmailEnabled: false,
      itemsJson: config.items,
      updatedAt: new Date('2026-11-18T00:00:00.000Z'),
    });
    const result = await service.put(
      clinicId,
      'OWNER',
      {
        ...config,
        aiEnabled: true,
        leadAnalysisEnabled: true,
      },
      'owner-id',
    );
    expect(result.leadAnalysisEnabled).toBe(true);
    expect(tx.portfolioAssistant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId },
        create: expect.objectContaining({
          clinicId,
          aiEnabled: true,
          leadAnalysisEnabled: true,
        }) as unknown,
      }) as unknown,
    );
  });

  it('rejects invalid or tenant-injected updates before a transaction', async () => {
    const { service, client } = setup();
    await expect(
      service.put(
        clinicId,
        'OWNER',
        { ...config, businessId: 'other' },
        'actor',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });
  it('previews meeting timings as an inquiry when no bookable calendar exists', async () => {
    const { service } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'Meeting timings',
      draft: config,
    });
    expect(result).toMatchObject({
      intent: 'BOOK',
      handoff: true,
      inquiryStage: 'INQUIRY_NAME',
    });
    expect(result.reply).toBe(config.fallbackText);
  });

  it('previews draft answers without publishing or modifying conversations', async () => {
    const { service, client } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'portfolio:answer:b4673da9-a756-428d-b385-5bfa36b33a90',
      draft: config,
    });
    expect(result).toEqual({
      source: 'SAVED_ANSWER',
      reply: 'Delivery is free over ₹500.',
      intent: 'CUSTOM',
      handoff: false,
      evidence: [
        {
          question: config.items[0]?.question,
          answer: config.items[0]?.answer,
        },
      ],
    });
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('blocks unauthorized and tenant-injected previews', async () => {
    const { service, client } = setup();
    await expect(
      service.preview(clinicId, 'STAFF', {
        question: 'How much is delivery?',
        draft: config,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.preview(clinicId, 'OWNER', {
        question: 'How much is delivery?',
        draft: { ...config, businessId: 'foreign' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('enforces a budget before contacting OpenRouter for AI previews', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-model');
    vi.mocked(reservePortfolioAiAttempt).mockResolvedValueOnce(null);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { service } = setup();
    const preview = await service.preview(clinicId, 'OWNER', {
      question: 'Can you book a meeting?',
      draft: { ...config, aiEnabled: true },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(finishPortfolioAiAttempt).not.toHaveBeenCalled();
    expect(preview).toMatchObject({ source: 'FALLBACK', handoff: true });
  });

  it('previews configured fallback without a provider call when AI is disabled', async () => {
    const { service, client } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'Do you rent private jets?',
      draft: config,
    });
    expect(result).toEqual({
      source: 'FALLBACK',
      intent: 'UNKNOWN',
      handoff: true,
      reply: config.fallbackText,
    });
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('does not simulate booking commands as knowledge answers', async () => {
    const { service } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'book a meeting',
      draft: config,
    });
    expect(result.source).toBe('FALLBACK');
    expect(result.handoff).toBe(true);
    expect(result.reply).toBe(config.fallbackText);
    expect(result.inquiryStage).toBe('INQUIRY_NAME');
  });

  it('uses configured OpenRouter to compose a grounded answer for an unmatched preview', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'testing-key');
    vi.stubEnv('OPENROUTER_MODEL', 'testing-model');
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                factIds: [1],
                reply: 'Delivery is free over ₹500.',
                complete: true,
              }),
            },
          },
        ],
      }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        choices: [
          { finish_reason: 'stop', message: { content: '{"supported":true}' } },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { service, client } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'Is there a shipping charge for big orders?',
      draft: { ...config, aiEnabled: true },
    });
    expect(result).toMatchObject({
      source: 'AI_MATCH',
      reply: 'Delivery is free over ₹500.',
      intent: 'UNKNOWN',
      handoff: false,
      evidence: [{ answer: 'Delivery is free over ₹500.' }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('keeps a verified multi-intent answer visible in preview even when owner follow-up is required', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'testing-key');
    vi.stubEnv('OPENROUTER_MODEL', 'testing-model');
    const question =
      'Is delivery free for orders over ₹500? Can I get a discount?';
    const reply =
      'Delivery is free over ₹500. Discount ke liye owner confirm karenge.';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  factIds: [1],
                  reply,
                  complete: false,
                  missingTopics: ['Can I get a discount?'],
                  matchedIntentIds: [],
                  ownerFollowUpRequired: true,
                  customerFactQuotes: [],
                  requestCoverage: [
                    {
                      excerpt: 'Is delivery free for orders over ₹500?',
                      disposition: 'ANSWERED',
                      factIds: [1],
                    },
                    {
                      excerpt: 'Can I get a discount?',
                      disposition: 'OWNER_REQUIRED',
                      factIds: [],
                    },
                  ],
                }),
              },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify({ supported: true }) },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);
    const { service } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question,
      draft: { ...config, aiEnabled: true },
    });
    expect(result).toMatchObject({
      source: 'AI_MATCH',
      reply,
      handoff: true,
      ownerFollowUpRequired: true,
      missingTopics: ['Can I get a discount?'],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the owner fallback when the AI provider is unavailable', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'testing-key');
    vi.stubEnv('OPENROUTER_MODEL', 'testing-model');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    const { service } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'Can I get a special shipping arrangement?',
      draft: { ...config, aiEnabled: true },
    });
    expect(result).toEqual({
      source: 'FALLBACK',
      intent: 'UNKNOWN',
      handoff: true,
      reply: expect.stringContaining(config.fallbackText) as unknown,
    });
  });

  it('requires verified AI wording for services even with an overlapping FAQ', async () => {
    const { service } = setup();
    const result = await service.preview(clinicId, 'OWNER', {
      question: 'What services do you offer?',
      draft: {
        ...config,
        items: [
          ...config.items,
          {
            id: 'af7d18dc-2cbb-4ab5-8e46-4f0294e8c065',
            question: 'What services do you offer?',
            answer: 'Our published services are listed on our website.',
            keywords: [],
            enabled: true,
            showInMenu: false,
          },
        ],
      },
    });
    expect(result.source).toBe('FALLBACK');
    expect(result.handoff).toBe(true);
    expect(result.reply).toBe(config.fallbackText);
    expect(result.reply).not.toContain(
      'Our published services are listed on our website.',
    );
  });

  it('saves and audits only the owner’s business configuration', async () => {
    const { service, tx, audit } = setup();
    const updated = {
      ...config,
      responseTargetMinutes: 30,
      handoffEmailEnabled: true,
    };
    tx.portfolioAssistant.upsert.mockResolvedValue({
      ...updated,
      aiEnabled: false,
      itemsJson: updated.items,
      updatedAt: new Date(),
    });
    const result = await service.put(clinicId, 'OWNER', updated, 'user-1');
    expect(result.businessId).toBe(clinicId);
    expect(result.responseTargetMinutes).toBe(30);
    expect(result.handoffEmailEnabled).toBe(true);
    expect(tx.portfolioAssistant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId },
        create: expect.objectContaining({
          clinicId,
          responseTargetMinutes: 30,
          handoffEmailEnabled: true,
        }) as unknown,
        update: expect.objectContaining({
          responseTargetMinutes: 30,
          handoffEmailEnabled: true,
        }) as unknown,
      }) as unknown,
    );
    expect(tx.portfolioProfile.upsert).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        clinicId,
        actorUserId: 'user-1',
        action: 'BUSINESS_ASSISTANT_UPDATED',
      }) as unknown,
    );
  });
});
