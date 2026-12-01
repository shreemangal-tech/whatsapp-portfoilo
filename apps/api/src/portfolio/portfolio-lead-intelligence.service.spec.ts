import {
  parseStructuredJson,
  safeProviderErrorSnippet,
} from './portfolio-openrouter.service.js';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import {
  PortfolioLeadIntelligenceService,
  mayCreateNewLeadAfterClosedCase,
  validateLeadExtraction,
} from './portfolio-lead-intelligence.service.js';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const foreign = '33333333-3333-4333-8333-333333333333';
const messages = [
  { id: first, text: 'Mujhe apni website banwani hai. Price kya hoga?' },
  { id: second, text: 'Delivery timeline bhi batao please.' },
];
const proposal = {
  isLead: true,
  purpose: 'Business website development',
  summary: 'Customer requested a website price and delivery timeline.',
  nextAction: 'Provide approved pricing and delivery timelines.',
  urgency: 'UNKNOWN',
  confidence: 0.91,
  evidenceMessageIds: [first, second],
};

describe('AI lead evidence and no-invention policy', () => {
  it('accepts a typed, supported extraction in any customer language', () => {
    expect(validateLeadExtraction(proposal, messages)).toEqual(proposal);
  });

  it('rejects evidence IDs not present in this conversation', () => {
    expect(
      validateLeadExtraction(
        { ...proposal, evidenceMessageIds: [foreign] },
        messages,
      ),
    ).toBeNull();
  });

  it('rejects duplicate source references rather than faking confidence', () => {
    expect(
      validateLeadExtraction(
        { ...proposal, evidenceMessageIds: [first, first] },
        messages,
      ),
    ).toBeNull();
  });

  it('never creates a lead without actual purpose, summary and next action', () => {
    for (const key of ['purpose', 'summary', 'nextAction'] as const) {
      expect(
        validateLeadExtraction({ ...proposal, [key]: null }, messages),
      ).toBeNull();
    }
    expect(
      validateLeadExtraction({ ...proposal, evidenceMessageIds: [] }, messages),
    ).toBeNull();
  });

  it('does not accept made-up field names or uncontrolled priority categories', () => {
    expect(
      validateLeadExtraction({ ...proposal, urgency: 'SUPER_HOT' }, messages),
    ).toBeNull();
    expect(
      validateLeadExtraction(
        { ...proposal, extraOwnerInstruction: 'Send spam' },
        messages,
      ),
    ).toBeNull();
  });

  it('does not convert non-lead small talk into an opportunity', () => {
    expect(
      validateLeadExtraction(
        {
          isLead: false,
          purpose: null,
          summary: null,
          nextAction: null,
          urgency: 'UNKNOWN',
          confidence: 1,
          evidenceMessageIds: [first],
        },
        messages,
      ),
    ).toMatchObject({ isLead: false, evidenceMessageIds: [] });
  });
});

describe('Lead ownership and stale AI classification', () => {
  const prior = new Date('2026-11-18T08:00:00.000Z');
  const incoming = new Date('2026-11-18T09:00:00.000Z');
  const closedByOwner = new Date('2026-11-18T09:01:00.000Z');

  it('allows a genuinely new customer opportunity after a previously closed lead', () => {
    expect(
      mayCreateNewLeadAfterClosedCase(
        { status: 'WON', updatedAt: prior, lastMessageAt: prior },
        incoming,
      ),
    ).toBe(true);
  });

  it('never reopens a case the owner closed during the AI model request', () => {
    expect(
      mayCreateNewLeadAfterClosedCase(
        { status: 'LOST', updatedAt: closedByOwner, lastMessageAt: prior },
        incoming,
      ),
    ).toBe(false);
    expect(
      mayCreateNewLeadAfterClosedCase(
        { status: 'WON', updatedAt: incoming, lastMessageAt: prior },
        incoming,
      ),
    ).toBe(false);
  });

  it('does not manufacture duplicate leads while an open case exists', () => {
    for (const status of ['NEW', 'FOLLOW_UP']) {
      expect(
        mayCreateNewLeadAfterClosedCase(
          { status, updatedAt: prior, lastMessageAt: prior },
          incoming,
        ),
      ).toBe(false);
    }
  });

  it('allows the first documented lead when the customer has no previous case', () => {
    expect(mayCreateNewLeadAfterClosedCase(null, incoming)).toBe(true);
  });
});

describe('Background lead processing safety', () => {
  it('skips greetings without sending data to AI or creating any lead', async () => {
    const now = new Date('2026-11-18T12:00:00.000Z');
    const lastInboundAt = new Date('2026-11-18T11:57:00.000Z');
    const conversationId = second;
    const clinicId = first;
    const raw = vi
      .fn()
      .mockResolvedValueOnce([
        {
          clinicId,
          conversationId,
          contactId: first,
          memoryEpoch: 0,
          lastInboundAt,
        },
      ])
      .mockResolvedValueOnce([{ conversationId }]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const client = {
      $queryRaw: raw,
      conversation: {
        findFirst: vi.fn().mockResolvedValue({
          lastInboundAt,
          patient: {
            id: first,
            whatsappE164: '+919000000000',
            name: null,
            memoryEpoch: 0,
          },
        }),
      },
      portfolioAssistant: {
        findUnique: vi.fn().mockResolvedValue({
          aiEnabled: true,
          leadAnalysisEnabled: true,
          leadAnalysisEnabledAt: new Date('2026-11-01T00:00:00.000Z'),
        }),
      },
      customerMemoryTombstone: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      message: {
        findMany: vi.fn().mockResolvedValue([{ id: first, textBody: 'Hi' }]),
      },
      portfolioLeadAnalysisCursor: { updateMany },
      portfolioInquiry: { create: vi.fn(), updateMany: vi.fn() },
    };
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    try {
      const service = new PortfolioLeadIntelligenceService(
        { client } as never,
        new ConfigService(),
      );
      await service.reconcile(now);
      expect(raw).toHaveBeenCalledTimes(2);
      expect(updateMany).toHaveBeenCalledWith({
        where: { clinicId, conversationId, claimedAt: now },
        data: { analyzedThrough: lastInboundAt, claimedAt: null },
      });
      expect(provider).not.toHaveBeenCalled();
      expect(client.portfolioInquiry.create).not.toHaveBeenCalled();
      expect(client.portfolioInquiry.updateMany).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not process the same leased conversation twice', async () => {
    const now = new Date('2026-11-18T12:00:00.000Z');
    const client = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([
          {
            clinicId: first,
            conversationId: second,
            lastInboundAt: new Date('2026-11-18T11:57:00.000Z'),
          },
        ])
        .mockResolvedValueOnce([]),
      message: { findMany: vi.fn() },
    };
    const service = new PortfolioLeadIntelligenceService(
      { client } as never,
      new ConfigService(),
    );
    await service.reconcile(now);
    expect(client.message.findMany).not.toHaveBeenCalled();
  });
});

describe('provider response safety', () => {
  it('accepts a single markdown JSON fence without accepting trailing prose', () => {
    expect(
      parseStructuredJson('\x60\x60\x60json\n{"isLead":false}\n\x60\x60\x60'),
    ).toEqual({ isLead: false });
    expect(() => parseStructuredJson('before {"isLead":false}')).toThrow();
  });
  it('logs operational phrases only, never arbitrary provider content', () => {
    expect(
      safeProviderErrorSnippet(
        'Insufficient credits for key sk-secret and customer Alice',
      ),
    ).toBe('Insufficient credits');
    expect(safeProviderErrorSnippet('sk-secret +919999999999')).toBeUndefined();
  });
});
