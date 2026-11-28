import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortfolioTurnPlannerService } from './portfolio-turn-planner.service.js';
import {
  finishPortfolioAiAttempt,
  reservePortfolioAiAttempt,
} from './portfolio-ai-budget.js';
import {
  requestStructuredAnswer,
  isOpenRouterConfigured,
} from './portfolio-openrouter.service.js';

vi.mock('./portfolio-ai-budget.js', () => ({
  reservePortfolioAiAttempt: vi.fn(),
  finishPortfolioAiAttempt: vi.fn(),
}));
vi.mock('./portfolio-openrouter.service.js', () => ({
  isOpenRouterConfigured: vi.fn(() => true),
  requestStructuredAnswer: vi.fn(),
}));

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const conversationId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
const occurredAt = new Date('2026-11-19T10:00:00.000Z');

function setup() {
  const client = {
    clinic: {
      findUnique: vi.fn().mockResolvedValue({
        portfolioActivatedAt: occurredAt,
        status: 'ACTIVE',
        deletedAt: null,
      }),
    },
    portfolioAssistant: {
      findUnique: vi.fn().mockResolvedValue({ aiEnabled: true }),
    },
    patient: {
      findUnique: vi.fn().mockResolvedValue({ id: 'patient-id' }),
    },
    conversation: {
      findFirst: vi.fn().mockResolvedValue({
        id: conversationId,
        mode: 'BOT',
        automationRevision: 0,
        lastInboundAt: occurredAt,
        botContextJson: {
          stage: 'MENU',
          customerMemory: {
            businessName: { value: 'ZBW', source: 'wamid.old' },
            requirement: {
              value: 'Call (415) 555-0123 or ९८७६५४३२१०',
              source: 'wamid.old',
            },
          },
        },
      }),
    },
    message: {
      findMany: vi.fn().mockResolvedValue([
        {
          direction: 'OUTBOUND',
          textBody: 'What kind of website do you need?',
        },
        { direction: 'INBOUND', textBody: 'Contact me at buyer@example.com' },
      ]),
    },
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        {
          providerMessageId: 'wamid.prior',
          verified: true,
          createdAt: occurredAt,
        },
      ]),
  };
  return {
    service: new PortfolioTurnPlannerService({ client } as never),
    client,
  };
}

describe('AI contextual understanding outside webhook transactions', () => {
  beforeEach(() => {
    vi.mocked(isOpenRouterConfigured).mockReturnValue(true);
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'true');
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-model');
    vi.mocked(reservePortfolioAiAttempt).mockResolvedValue('attempt-id');
    vi.mocked(finishPortfolioAiAttempt).mockResolvedValue(undefined);
    vi.mocked(requestStructuredAnswer).mockResolvedValue({
      intent: 'PROVIDE_DETAILS',
      businessName: null,
      customerName: null,
      serviceInterest: { value: 'ecommerce', evidence: 'ecommerce type' },
      requirement: null,
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  const input = {
    clinicId,
    phoneNumberId: '800000000001',
    fromE164: '+919876543210',
    sourceMessageId: 'wamid.ecommerce',
    message: 'ecommerce type',
  };

  it('sends both bot and customer context, redacts contact identifiers, persists only sourced facts', async () => {
    const { service, client } = setup();
    const plan = await service.prepare(input);
    expect(plan).toMatchObject({
      intent: 'PROVIDE_DETAILS',
      conversationId,
      observedLastInboundAt: occurredAt.toISOString(),
      facts: {
        serviceInterest: { value: 'ecommerce', source: input.sourceMessageId },
      },
    });
    expect(client.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 8 }),
    );
    const args = vi.mocked(requestStructuredAnswer).mock.calls[0];
    const prompt = args?.[5] as {
      currentMessage: string;
      priorContext: { role: string; content: string }[];
    };
    expect(prompt.currentMessage).toBe('ecommerce type');
    expect(prompt.priorContext[0]?.role).toBe('customer');
    expect(prompt.priorContext[1]?.role).toBe('assistant');
    expect(JSON.stringify(prompt)).not.toContain('buyer@example.com');
    expect(JSON.stringify(prompt)).toContain('[email]');
    expect(JSON.stringify(prompt)).not.toContain('555-0123');
    expect(JSON.stringify(prompt)).not.toContain('९८७६५४३२१०');
    expect(finishPortfolioAiAttempt).toHaveBeenCalledTimes(1);
  });

  it('returns no plan when disabled, before touching database or incurring charges', async () => {
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
    const { service, client } = setup();
    expect(await service.prepare(input)).toBeNull();
    expect(client.clinic.findUnique).not.toHaveBeenCalled();
    expect(reservePortfolioAiAttempt).not.toHaveBeenCalled();
  });

  it('understands a first-ever customer message before any patient or conversation exists', async () => {
    const { service, client } = setup();
    client.patient.findUnique.mockResolvedValueOnce(null);
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'BOOK',
      businessName: null,
      customerName: null,
      serviceInterest: null,
      requirement: null,
    });
    const plan = await service.prepare({
      ...input,
      sourceMessageId: 'wamid.first',
      message: 'Yes, could you make my appointment tomorrow?',
    });
    expect(plan).toMatchObject({
      sourceMessageId: 'wamid.first',
      conversationId: null,
      observedLastInboundAt: null,
      intent: 'BOOK',
    });
    expect(client.message.findMany).not.toHaveBeenCalled();
    expect(reservePortfolioAiAttempt).toHaveBeenCalledWith(
      client,
      clinicId,
      expect.stringMatching(
        /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/,
      ) as unknown,
      'CONTEXT_PLANNING',
      768,
    );
  });

  it('preserves meeting dates while redacting phone numbers from model input', async () => {
    const { service } = setup();
    await service.prepare({
      ...input,
      message: 'Please book 2026-12-01 3 PM. My phone is +919876543210.',
    });
    const args = vi.mocked(requestStructuredAnswer).mock.calls[0];
    const data = args?.[5] as { currentMessage: string };
    expect(data.currentMessage).toContain('2026-12-01');
    expect(data.currentMessage).toContain('[number]');
    expect(data.currentMessage).not.toContain('+919876543210');
  });

  it('never plans a HUMAN-owned conversation', async () => {
    const { service, client } = setup();
    client.conversation.findFirst.mockResolvedValueOnce({
      mode: 'HUMAN',
      id: conversationId,
    });
    expect(await service.prepare(input)).toBeNull();
    expect(requestStructuredAnswer).not.toHaveBeenCalled();
  });

  it('fails closed when model returns invalid facts but closes its metered reservation', async () => {
    const { service } = setup();
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'BOOK',
      businessName: { value: 'Invented', evidence: 'Invented' },
    });
    expect(await service.prepare(input)).toBeNull();
    expect(finishPortfolioAiAttempt).toHaveBeenCalledTimes(1);
  });

  it('extracts a meeting intent and a simultaneous location question in one turn', async () => {
    const { service } = setup();
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'BOOK',
      asksBusinessLocation: true,
      businessName: null,
      customerName: null,
      serviceInterest: null,
      requirement: null,
    });
    const plan = await service.prepare({
      ...input,
      message: 'I need appointment, where you are today?',
    });
    expect(plan).toMatchObject({
      intent: 'BOOK',
      asksBusinessLocation: true,
      clinicId,
      sourceMessageId: 'wamid.ecommerce',
    });
  });

  it('recognizes a brief customer acknowledgement as a new no-action intent', async () => {
    const { service } = setup();
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'ACKNOWLEDGE',
      asksBusinessLocation: false,
      businessName: null,
      customerName: null,
      serviceInterest: null,
      requirement: null,
    });
    await expect(
      service.prepare({ ...input, message: 'Ok thanks' }),
    ).resolves.toMatchObject({ intent: 'ACKNOWLEDGE' });
  });

  it('does not hallucinate a booking from an unrelated greeting', async () => {
    const { service } = setup();
    expect(await service.prepare({ ...input, message: 'Hu' })).toBeNull();
    expect(requestStructuredAnswer).not.toHaveBeenCalled();
  });
  it('does not read dialogue or call the model when planning quota is denied', async () => {
    const { service, client } = setup();
    vi.mocked(reservePortfolioAiAttempt).mockResolvedValueOnce(null);
    expect(await service.prepare(input)).toBeNull();
    expect(client.message.findMany).not.toHaveBeenCalled();
    expect(requestStructuredAnswer).not.toHaveBeenCalled();
    expect(finishPortfolioAiAttempt).not.toHaveBeenCalled();
  });

  it('skips a previously persisted inbound source before spending AI quota', async () => {
    const { service, client } = setup();
    client.$queryRaw.mockResolvedValueOnce([
      {
        providerMessageId: input.sourceMessageId,
        verified: true,
        createdAt: occurredAt,
      },
    ]);
    expect(await service.prepare(input)).toBeNull();
    expect(reservePortfolioAiAttempt).not.toHaveBeenCalled();
    expect(client.message.findMany).not.toHaveBeenCalled();
  });

  it('does not plan a strictly older inbound message', async () => {
    const { service, client } = setup();
    expect(
      await service.prepare({
        ...input,
        occurredAt: new Date(occurredAt.getTime() - 1000).toISOString(),
      }),
    ).toBeNull();
    expect(reservePortfolioAiAttempt).not.toHaveBeenCalled();
    expect(client.message.findMany).not.toHaveBeenCalled();
  });

  it('still plans timestamp ties because signed arrival order can differ', async () => {
    const { service } = setup();
    await expect(
      service.prepare({ ...input, occurredAt: occurredAt.toISOString() }),
    ).resolves.toMatchObject({ intent: 'PROVIDE_DETAILS' });
    expect(requestStructuredAnswer).toHaveBeenCalledTimes(1);
  });

  it('plans free text by default for businesses with AI enabled', async () => {
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', undefined);
    const { service } = setup();
    await expect(service.prepare(input)).resolves.toMatchObject({
      intent: 'PROVIDE_DETAILS',
    });
    expect(requestStructuredAnswer).toHaveBeenCalledTimes(1);
  });

  it('passes an unexpired meeting offer to the AI and keeps actions structured', async () => {
    const { service, client } = setup();
    client.conversation.findFirst.mockResolvedValueOnce({
      id: conversationId,
      mode: 'BOT',
      automationRevision: 0,
      lastInboundAt: occurredAt,
      botContextJson: {
        stage: 'MENU',
        pendingOffer: {
          kind: 'MEETING_REQUEST',
          sourceMessageId: 'wamid.offer',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    });
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'BOOK',
      actions: ['BOOK', 'OWNER'],
      asksBusinessLocation: false,
      businessName: null,
      customerName: null,
      serviceInterest: null,
      requirement: null,
    });
    const plan = await service.prepare({ ...input, message: 'Yes' });
    expect(plan).toMatchObject({
      intent: 'BOOK',
      actions: ['BOOK', 'OWNER'],
    });
    const prompt = vi.mocked(requestStructuredAnswer).mock.calls[0]?.[5] as {
      pendingOffer: string | null;
    };
    expect(prompt.pendingOffer).toBe('MEETING_REQUEST');
  });

  it('sanitizes a model requirement that overlaps a separate business name', async () => {
    const { service } = setup();
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'PROVIDE_DETAILS',
      actions: [],
      asksBusinessLocation: false,
      businessName: {
        value: 'typological',
        evidence: 'my business is typological',
      },
      customerName: null,
      serviceInterest: null,
      requirement: {
        value: 'fintech website my business is typological',
        evidence: 'fintech website my business is typological',
      },
    });
    const plan = await service.prepare({
      ...input,
      message: 'I want fintech website my business is typological',
    });
    expect(plan?.facts).toMatchObject({
      businessName: { value: 'typological' },
      requirement: { value: 'fintech website' },
    });
  });

  it('rejects provider-name self-attribution and question/negation clauses into customer businessName, while detecting asksOwnerName', async () => {
    const { service, client } = setup();
    client.clinic.findUnique.mockResolvedValue({
      name: 'Studio Alpha',
      portfolioActivatedAt: occurredAt,
      status: 'ACTIVE',
      deletedAt: null,
    });
    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'QUESTION',
      actions: [],
      asksBusinessLocation: false,
      asksOwnerName: false,
      businessName: {
        value: 'Studio Alpha',
        evidence: 'mere business ka name Studio Alpha kaise hai ?',
      },
      customerName: null,
      serviceInterest: null,
      requirement: null,
    });
    const questioned = await service.prepare({
      ...input,
      message: 'To mere business ka name Studio Alpha kaise hai ?',
    });
    expect(questioned?.facts.businessName).toBeUndefined();

    const promptPayload = vi.mocked(requestStructuredAnswer).mock
      .calls[0]?.[5] as {
      providerBusinessName?: string;
    };
    expect(promptPayload.providerBusinessName).toBe('Studio Alpha');

    vi.mocked(requestStructuredAnswer).mockResolvedValueOnce({
      intent: 'BOOK',
      actions: ['BOOK'],
      asksBusinessLocation: false,
      asksOwnerName: true,
      businessName: null,
      customerName: null,
      serviceInterest: null,
      requirement: null,
    });
    const combined = await service.prepare({
      ...input,
      message:
        'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
    });
    expect(combined).toMatchObject({
      intent: 'BOOK',
      actions: ['BOOK'],
      asksOwnerName: true,
    });
  });
});
