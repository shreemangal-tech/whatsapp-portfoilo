import { describe, expect, it } from 'vitest';
import {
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
      validateLeadExtraction({ ...proposal, extraOwnerInstruction: 'Send spam' }, messages),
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
