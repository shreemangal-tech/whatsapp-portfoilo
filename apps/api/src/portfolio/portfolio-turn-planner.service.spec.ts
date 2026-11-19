import { describe, expect, it } from 'vitest';
import {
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
    expect(mergeCustomerMemory(previous, {
      businessName: { value: 'ZBW Retail', source: 'wamid.3' },
    })).toEqual({
      businessName: { value: 'ZBW Retail', source: 'wamid.3' },
      serviceInterest: { value: 'E-commerce', source: 'wamid.2' },
    });
  });

  it('never persists an unsupported extracted fact as business knowledge', () => {
    const result = verifiedTurnFacts('Give me an appointment tomorrow.', 'wamid.4', {
      ...noFacts,
      intent: 'BOOK',
      requirement: { value: '₹5000 guaranteed price', evidence: 'tomorrow' },
    });
    expect(result).toEqual({});
  });
});
