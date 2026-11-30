import { describe, expect, it } from 'vitest';
import { defaultBusinessAssistantText } from '@clinic/contracts';

import {
  canSendDirectPortfolioBotText,
  isPortfolioDirectReplyRevisionCurrent,
} from './portfolio-direct-reply-policy.js';
import {
  assistantIntroduction,
  assistantWelcome,
} from '../../portfolio/portfolio-contact-introduction.js';

const context = {
  verifiedGreeting: false,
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
  it('rejects arbitrary text even if a compromised caller tags it as a greeting', () => {
    for (const text of [
      'Welcome to this business',
      '1. Book a meeting\n2. Send an inquiry',
      'Your appointment has been confirmed for ₹9999.',
    ]) {
      expect(
        canSendDirectPortfolioBotText({
          ...context,
          verifiedGreeting: true,
          introductionText: assistantIntroduction('Studio One'),
          welcomeText: assistantWelcome('Studio One'),
          ownerWelcomeText: 'Hi from Studio One.',
          text,
        }),
      ).toBe(false);
    }
  });

  it('allows the exact owner-configured welcome, never a different tenant greeting', () => {
    const contextForGreeting = {
      ...context,
      verifiedGreeting: true,
      introductionText: assistantIntroduction('Studio One'),
      welcomeText: assistantWelcome('Studio One'),
      ownerWelcomeText: 'Hi from Studio One.',
    };
    expect(
      canSendDirectPortfolioBotText({
        ...contextForGreeting,
        text: 'Hi from Studio One.',
      }),
    ).toBe(true);
    expect(
      canSendDirectPortfolioBotText({
        ...contextForGreeting,
        verifiedGreeting: false,
        text: 'Hi from Studio One.',
      }),
    ).toBe(false);
    expect(
      canSendDirectPortfolioBotText({
        ...contextForGreeting,
        text: 'Hi from Other Studio.',
      }),
    ).toBe(false);
  });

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

  it('requires verified handoff for an owner-authored fallback and rejects the shipped fallback', () => {
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: 'Our owner will respond when available.',
        ownerFallbackText: 'Our owner will respond when available.',
      }),
    ).toBe(false);
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        text: defaultBusinessAssistantText.fallbackText,
        ownerFallbackText: defaultBusinessAssistantText.fallbackText,
      }),
    ).toBe(false);
  });

  it('rejects whitespace-wrapped shipped recovery from legacy configurations', () => {
    const text = defaultBusinessAssistantText.fallbackText;
    for (const fallback of [text, ` ${text} `, `\n${text}\n`]) {
      expect(
        canSendDirectPortfolioBotText({
          ...context,
          text,
          ownerFallbackText: fallback,
        }),
      ).toBe(false);
    }
  });

  it('rejects the shipped default even after a valid owner handoff', () => {
    const input = {
      ...context,
      text: defaultBusinessAssistantText.fallbackText,
      ownerFallbackText: defaultBusinessAssistantText.fallbackText,
    };
    for (const reason of [
      'OWNER_REQUESTED',
      'AI_FALLBACK',
      'INQUIRY_SUBMITTED',
    ]) {
      expect(
        canSendDirectPortfolioBotText({
          ...input,
          verifiedOwnerHandoff: true,
          handoffReason: reason,
        }),
      ).toBe(false);
    }
  });

  it('authorizes only this business owner-authored acknowledgement', () => {
    const input = {
      ...context,
      text: 'Our team will review the message.',
      ownerFallbackText: 'Our team will review the message.',
    };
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
        handoffReason: 'OWNER_REQUESTED',
        text: 'Your booking was confirmed.',
      }),
    ).toBe(false);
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
        verifiedGreeting: false,
        text: 'Your booking has been confirmed.',
      }),
    ).toBe(false);
  });

  it('never treats a greeting from a different conversation as permission', () => {
    expect(
      canSendDirectPortfolioBotText({
        ...context,
        verifiedGreeting: true,
        text: 'Welcome to this business',
      }),
    ).toBe(false);
  });
});

describe('Direct BOT replies are revision-bound and never sent stale', () => {
  const queued = {
    configUpdatedAt: '2026-11-22T06:00:00.000Z',
    businessName: 'Studio One',
    conversationRevision: 2,
  };
  const current = {
    ...queued,
    mode: 'BOT' as const,
    validOwnerHandoff: false,
  };

  it('accepts exactly the same owner revision and active BOT conversation', () => {
    expect(isPortfolioDirectReplyRevisionCurrent(queued, current)).toBe(true);
  });

  it('rejects a queued FAQ answer after owner edits prices or customer policies', () => {
    expect(
      isPortfolioDirectReplyRevisionCurrent(queued, {
        ...current,
        configUpdatedAt: '2026-11-22T06:05:00.000Z',
      }),
    ).toBe(false);
  });

  it('rejects greeting content after a business rename', () => {
    expect(
      isPortfolioDirectReplyRevisionCurrent(queued, {
        ...current,
        businessName: 'Studio Two',
      }),
    ).toBe(false);
  });

  it('rejects a queued greeting after manual takeover or workflow revision', () => {
    expect(
      isPortfolioDirectReplyRevisionCurrent(queued, {
        ...current,
        mode: 'HUMAN',
      }),
    ).toBe(false);
    expect(
      isPortfolioDirectReplyRevisionCurrent(queued, {
        ...current,
        conversationRevision: 3,
      }),
    ).toBe(false);
  });

  it('permits a signed owner handoff in HUMAN mode only with the handoff permission', () => {
    expect(
      isPortfolioDirectReplyRevisionCurrent(queued, {
        ...current,
        mode: 'HUMAN',
        validOwnerHandoff: true,
      }),
    ).toBe(true);
  });

  it('blocks legacy direct replies with no revision stamps', () => {
    expect(
      isPortfolioDirectReplyRevisionCurrent(
        {
          configUpdatedAt: undefined,
          businessName: undefined,
          conversationRevision: undefined,
        },
        current,
      ),
    ).toBe(false);
  });
});
