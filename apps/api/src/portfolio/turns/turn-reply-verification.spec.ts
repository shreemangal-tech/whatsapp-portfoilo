import { describe, expect, it } from 'vitest';
import { isStandalonePortfolioGreeting } from '../portfolio-whatsapp-menu.js';
import {
  exactReplyVerdict,
  replyRisk,
  type ReplyUnit,
} from './turn-reply-verification.js';

const unit = (id: string, evidenceId: string): ReplyUnit => ({
  id,
  spanIds: [id + '-span'],
  evidenceIds: [evidenceId],
  text: 'Fixture response',
});
const identity = unit('identity', 'assistant-identity');
const fact = unit('fact', 'published-fact');
const result = unit('result', 'committed-result');
const verdict = (...ids: string[]) => ({
  replyAccepted: true,
  units: ids.map((id) => ({ id, accepted: true })),
});

describe('V2 reply verification routing', () => {
  it.each([
    'hi',
    'hello',
    'whats your name ?',
    'what’s your name?',
    'who are you?',
    'नमस्ते',
  ])(
    'recognizes only the existing standalone greeting or identity form: %s',
    (message) => {
      expect(isStandalonePortfolioGreeting(message)).toBe(true);
    },
  );

  it.each([
    'menu',
    '0',
    'what is my name?',
    'what is your price?',
    'hi and book a meeting',
    'what is your name and price?',
    'hi@example.test',
  ])(
    'does not route unrelated or compound requests as greetings: %s',
    (message) => {
      expect(isStandalonePortfolioGreeting(message)).toBe(false);
    },
  );

  it('derives risk from server evidence without trusting a generator label', () => {
    expect(replyRisk([identity], new Set())).toBe('CONVERSATIONAL');
    expect(replyRisk([identity, fact], new Set())).toBe('GROUNDED_INFORMATION');
    expect(
      replyRisk([identity, fact, result], new Set(['committed-result'])),
    ).toBe('TOOL_RESULT');
    expect(replyRisk([result], new Set())).toBe('GROUNDED_INFORMATION');
  });

  it('requires one and only one decision per exact candidate unit', () => {
    const units = [identity, fact];
    expect(exactReplyVerdict(units, verdict('fact', 'identity'))).toBe(true);
    expect(exactReplyVerdict(units, verdict('identity'))).toBe(false);
    expect(exactReplyVerdict(units, verdict('identity', 'fact', 'extra'))).toBe(
      false,
    );
    expect(exactReplyVerdict(units, verdict('identity', 'identity'))).toBe(
      false,
    );
    expect(exactReplyVerdict(units, verdict('identity', 'foreign'))).toBe(
      false,
    );
    expect(
      exactReplyVerdict([identity, identity], verdict('identity', 'identity')),
    ).toBe(false);
  });
});
