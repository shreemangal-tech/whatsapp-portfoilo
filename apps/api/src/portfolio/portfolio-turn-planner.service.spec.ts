import { describe, expect, it } from 'vitest';
import {
  isStaleContextualTurnPlan,
  mergeCustomerMemory,
  verifiedTurnFacts,
} from './portfolio-turn-planner.service.js';

const noFacts = {
  customerName: null,
  businessName: null,
  serviceInterest: null,
  requirement: null,
};

describe('Customer-source-verified AI conversation memory', () => {
  it('rejects stale messages, wrong tenants, and recycled source IDs before actions', () => {
    const plan = {
      clinicId: 'business-1',
      sourceMessageId: 'wamid.1',
      conversationId: 'conversation-1',
      observedLastInboundAt: '2026-11-19T10:00:00.000Z',
      observedLastInboundSource: 'wamid.prior',
      observedAutomationRevision: 0,
      intent: 'BOOK' as const,
      facts: {},
    };
    const current = {
      clinicId: 'business-1',
      sourceMessageId: 'wamid.1',
      conversationId: 'conversation-1',
      lastInboundAt: '2026-11-19T10:00:00.000Z',
      lastInboundSource: 'wamid.prior',
      automationRevision: 0,
      hadPriorInbound: true,
    };
    expect(isStaleContextualTurnPlan(plan, current)).toBe(false);
    expect(
      isStaleContextualTurnPlan(plan, {
        ...current,
        lastInboundSource: 'wamid.same-time-newer',
      }),
    ).toBe(true);
    expect(
      isStaleContextualTurnPlan(plan, { ...current, automationRevision: 2 }),
    ).toBe(true);
    expect(
      isStaleContextualTurnPlan(plan, {
        ...current,
        clinicId: 'business-2',
      }),
    ).toBe(true);
    expect(
      isStaleContextualTurnPlan(plan, {
        ...current,
        sourceMessageId: 'wamid.2',
      }),
    ).toBe(true);
    expect(
      isStaleContextualTurnPlan(plan, {
        ...current,
        lastInboundAt: '2026-11-19T10:00:01.000Z',
      }),
    ).toBe(true);
    expect(
      isStaleContextualTurnPlan(
        {
          ...plan,
          conversationId: null,
          observedLastInboundAt: null,
        },
        {
          ...current,
          hadPriorInbound: false,
        },
      ),
    ).toBe(false);
    expect(
      isStaleContextualTurnPlan(
        {
          ...plan,
          conversationId: null,
          observedLastInboundAt: null,
        },
        {
          ...current,
          hadPriorInbound: true,
        },
      ),
    ).toBe(true);
  });

  it('accepts only customer-supplied details present in exact quoted evidence', () => {
    const input = 'My business name is ZBW and I want an Amazon type website.';
    const facts = verifiedTurnFacts(input, 'wamid.source.1', {
      ...noFacts,
      intent: 'PROVIDE_DETAILS',
      businessName: {
        value: 'ZBW',
        evidence: 'My business name is ZBW',
      },
      serviceInterest: {
        value: 'Amazon type website',
        evidence: 'I want an Amazon type website',
      },
    });
    expect(facts).toEqual({
      businessName: { value: 'ZBW', source: 'wamid.source.1' },
      serviceInterest: {
        value: 'Amazon type website',
        source: 'wamid.source.1',
      },
    });
  });

  it('rejects model-invented names, prices and contact details', () => {
    const facts = verifiedTurnFacts('I want a website.', 'wamid.unknown', {
      ...noFacts,
      intent: 'PROVIDE_DETAILS',
      businessName: {
        value: 'ZBW',
        evidence: 'My business is ZBW',
      },
      customerName: {
        value: 'Abhishek',
        evidence: 'I want a website.',
      },
      requirement: {
        value: 'owner@example.com',
        evidence: 'owner@example.com',
      },
      serviceInterest: {
        value: 'website',
        evidence: 'I want a website.',
      },
    });
    expect(facts).toEqual({
      serviceInterest: { value: 'website', source: 'wamid.unknown' },
    });
  });

  it('merges a corrected customer fact without erasing unrelated prior fields', () => {
    const previous = {
      businessName: { value: 'ZBW', source: 'wamid.1' },
      serviceInterest: { value: 'E-commerce', source: 'wamid.2' },
    };
    expect(
      mergeCustomerMemory(previous, {
        businessName: { value: 'ZBW Retail', source: 'wamid.3' },
      }),
    ).toEqual({
      businessName: { value: 'ZBW Retail', source: 'wamid.3' },
      serviceInterest: { value: 'E-commerce', source: 'wamid.2' },
    });
  });

  it('never persists an unsupported extracted fact as business knowledge', () => {
    const longName = 'A'.repeat(121);
    expect(
      verifiedTurnFacts(`My name is ${longName}`, 'wamid.long', {
        ...noFacts,
        intent: 'PROVIDE_DETAILS',
        customerName: { value: longName, evidence: `My name is ${longName}` },
      }),
    ).toEqual({});
    const result = verifiedTurnFacts(
      'Give me an appointment tomorrow.',
      'wamid.4',
      {
        ...noFacts,
        intent: 'BOOK',
        requirement: { value: '₹5000 guaranteed price', evidence: 'tomorrow' },
      },
    );
    expect(result).toEqual({});
  });
});
