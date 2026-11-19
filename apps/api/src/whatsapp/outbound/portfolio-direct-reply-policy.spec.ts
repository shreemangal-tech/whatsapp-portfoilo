import { describe, expect, it } from 'vitest';
import { defaultBusinessAssistantText } from '@clinic/contracts';

import { canSendDirectPortfolioBotText } from './portfolio-direct-reply-policy.js';
import {
  assistantIntroduction,
  assistantWelcome,
} from '../../portfolio/portfolio-contact-introduction.js';

const context = {
  verifiedGreeting: false,
  latestInboundText: 'What is your price?',
  ownerFallbackText: null,
  publishedAnswers: [
    { enabled: true, answer: 'Pricing starts at ₹2500.' },
    { enabled: false, answer: 'Old price ₹100.' },
  ],
};

describe('Portfolio customer replies are never canned outside greetings', () => {
  it('allows only exact tenant-specific introduction and welcome text for a verified first-contact turn', () => {
    for (const text of [
      assistantIntroduction('Studio One'),
      assistantWelcome('Studio One'),
    ]) {
      const input = {
        ...context,
        text,
        introductionText: assistantIntroduction('Studio One'),
        welcomeText: assistantWelcome('Studio One'),
      };
      expect(
        canSendDirectPortfolioBotText({ ...input, verifiedGreeting: true }),
      ).toBe(true);
      expect(canSendDirectPortfolioBotText(input)).toBe(false);
      expect(
        canSendDirectPortfolioBotText({
          ...input,
          verifiedGreeting: true,
          text: assistantIntroduction('Other tenant'),
        }),
      ).toBe(false);
    }
  });
  it.each(['Hi', 'hello', 'MENU', 'portfolio:menu'])(
    'allows greeting text only when the customer greeted with %s',
    (latestInboundText) => {
      expect(
        canSendDirectPortfolioBotText({
          ...context,
          latestInboundText,
          verifiedGreeting: true,
          text: 'Welcome to this business',
        }),
      ).toBe(true);
    },
  );

  it('allows only published answers belonging to the current business', () => {
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: 'Pricing starts at ₹2500.',
      }),
    ).toBe(true);
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: 'Old price ₹100.',
      }),
    ).toBe(false);
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: 'Pricing starts at ₹9999.',
      }),
    ).toBe(false);
  });

  it('allows an owner-authored fallback but not the shipped fallback', () => {
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: 'Our owner will respond when available.',
        ownerFallbackText: 'Our owner will respond when available.',
      }),
    ).toBe(true);
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: defaultBusinessAssistantText.fallbackText,
        ownerFallbackText: defaultBusinessAssistantText.fallbackText,
      }),
    ).toBe(false);
  });

  it('authorizes only the persisted default acknowledgement for a valid owner handoff', () => {
    const input = {
      ...context,
      text: defaultBusinessAssistantText.fallbackText,
      ownerFallbackText: defaultBusinessAssistantText.fallbackText,
    };
    expect(canSendDirectPortfolioBotText(input)).toBe(false);
    expect(
      canSendDirectPortfolioBotText({
        ...input,
        verifiedOwnerHandoff: true,
        handoffReason: 'OWNER_REQUESTED',
      }),
    ).toBe(true);
    expect(
      canSendDirectPortfolioBotText({
        ...input,
        verifiedOwnerHandoff: true,
        handoffReason: 'AI_FALLBACK',
      }),
    ).toBe(true);
    expect(
      canSendDirectPortfolioBotText({
        ...input,
        verifiedOwnerHandoff: true,
        handoffReason: 'INQUIRY_SUBMITTED',
      }),
    ).toBe(true);
    for (const [reason, text] of [
      ['UNKNOWN', defaultBusinessAssistantText.fallbackText],
      ['OWNER_REQUESTED', 'Your meeting has been confirmed.'],
      ['OWNER_REQUESTED', 'We guarantee a reply within 5 minutes.'],
    ] as const) {
      expect(
        canSendDirectPortfolioBotText({
          ...input,
          verifiedOwnerHandoff: true,
          handoffReason: reason,
          text,
        }),
      ).toBe(false);
    }
  });

  it('rejects fixed booking prompts and invented confirmations', () => {
    for (const text of [
      'Reply MENU to see options.',
      'Please enter a valid email address.',
      'Your booking has been confirmed.',
      'The business owner can reply here.',
    ]) {
      expect(canSendDirectPortfolioBotText({ ...context, text })).toBe(false);
    }
  });

  it('blocks arbitrary text even when latest customer message was a greeting', () => {
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        latestInboundText: 'Hi',
        verifiedGreeting: false,
        text: 'Your booking has been confirmed.',
      }),
    ).toBe(false);
  });

  it('never treats a greeting from a different conversation as permission', () => {
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        latestInboundText: 'Book a meeting',
        verifiedGreeting: true,
        text: 'Welcome to this business',
      }),
    ).toBe(false);
  });
});
