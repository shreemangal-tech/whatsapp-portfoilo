import { describe, expect, it } from 'vitest';
import {
  buildPortfolioMenuReply,
  classifyPortfolioMenuInput,
  findPortfolioAnswer,
} from './portfolio-whatsapp-menu.js';

const profile = {
  name: 'Solo Studio',
  description: 'Professional consultations',
  website: 'https://example.com',
  phone: '+919999999999',
  email: 'owner@example.com',
};
const types = [
  { id: 'type-1', name: 'Consultation', durationMinutes: 30, active: true },
  { id: 'type-2', name: 'Hidden', durationMinutes: 60, active: false },
];

describe('Deterministic WhatsApp menu', () => {
  it('recognizes welcome messages and numbered options', () => {
    expect(classifyPortfolioMenuInput(' HI ')).toBe('WELCOME');
    expect(classifyPortfolioMenuInput('1')).toBe('BOOK');
    expect(classifyPortfolioMenuInput('book a meeting')).toBe('BOOK');
    expect(classifyPortfolioMenuInput('Where are you located?')).toBe(
      'BUSINESS_INFO',
    );
    expect(classifyPortfolioMenuInput('constructor')).toBe('UNKNOWN');
    expect(classifyPortfolioMenuInput('4')).toBe('TALK_TO_OWNER');
  });
  it.each([
    'Can you schedule meeting today',
    'Could I book an appointment for tomorrow?',
    'I would like to arrange a meeting next week.',
    'I need appointment',
    'I want a consultation',
    'Hello, I would like an appointment tomorrow',
    'We need a meeting please',
    'I need a booking with shreemangal',
    'I need a booking with a different business name',
    'Can I make a booking with the owner?',
    'Please reserve a slot tomorrow afternoon',
    'I want to schedule a consultation next Monday',
    'I need a booking for a website consultation',
    'I really need an appointment',
    '  I   need a booking with the owner!! ',
  ])('routes %s to booking', (input) => {
    expect(classifyPortfolioMenuInput(input)).toBe('BOOK');
  });
  it.each([
    'Can you cancel my meeting today?',
    'Can you schedule a meeting today and tell me the price?',
    'Can you not schedule a meeting today?',
    'I do not need an appointment',
    'I need an appointment cancelled',
    'What is an appointment?',
    'I need a booking cancellation',
    'I need a booking confirmation',
    'How much does it cost to book an appointment?',
    'I need a booking with the owner and tell me the price',
  ])('does not start booking for %s', (input) => {
    expect(classifyPortfolioMenuInput(input)).toBe('UNKNOWN');
  });
  it('recognizes interactive reply identifiers', () => {
    expect(classifyPortfolioMenuInput('portfolio:services')).toBe('SERVICES');
    expect(classifyPortfolioMenuInput('portfolio:info')).toBe('BUSINESS_INFO');
  });
  it.each([
    'hi who are you',
    'Who are you?',
    'What is your name?',
    'Are you an AI?',
  ])(
    'identifies the assistant for %s without impersonating the business',
    (input) => {
      const result = buildPortfolioMenuReply(input, profile, types);
      expect(result.intent).toBe('WELCOME');
      expect(result.text).toContain('Mishti');
      expect(result.text).toContain('AI assistant for Solo Studio');
    },
  );
  it('does not interpret arbitrary customer text as a command', () => {
    expect(classifyPortfolioMenuInput('please book me now')).toBe('UNKNOWN');
    expect(classifyPortfolioMenuInput({ text: 'hi' })).toBe('UNKNOWN');
  });
  it('shows only active meeting types', () => {
    const reply = buildPortfolioMenuReply('services', profile, types);
    expect(reply.text).toContain('Consultation');
    expect(reply.text).not.toContain('Hidden');
  });
  it('uses the owner-configured fallback rather than inventing services or staff', () => {
    const reply = buildPortfolioMenuReply(
      'services',
      { name: 'Independent Business' },
      [],
      {
        welcomeText: 'Welcome!',
        fallbackText: 'The owner will reply after reviewing your question.',
        items: [],
      },
    );
    expect(reply.text).toContain(
      'The owner will reply after reviewing your question.',
    );
    expect(reply.text).not.toContain('our team');
  });

  it('uses saved business details without AI', () => {
    const reply = buildPortfolioMenuReply('info', profile, types);
    expect(reply.text).toContain('https://example.com');
    expect(reply.text).toContain('Professional consultations');
  });
  it('includes only configured owner and public address in business information', () => {
    const reply = buildPortfolioMenuReply(
      'info',
      {
        ...profile,
        ownerName: 'Owner Name',
        address: 'Uttam Nagar, Delhi',
      },
      types,
    );
    expect(reply.text).toContain('Owner: Owner Name');
    expect(reply.text).toContain('Address: Uttam Nagar, Delhi');
  });
  it('does not offer booking when inquiry-only mode is selected', () => {
    const reply = buildPortfolioMenuReply(
      'book',
      {
        ...profile,
        bookingMode: 'REQUEST_ONLY',
      },
      types,
    );
    expect(reply.text).toContain('accepts inquiries only');
    expect(reply.choices).toEqual([
      { id: 'portfolio:owner', title: 'Talk to Owner' },
    ]);
  });
  it('requests owner handoff and does not offer automation choices', () => {
    const reply = buildPortfolioMenuReply('portfolio:owner', profile, types);
    expect(reply.handoff).toBe(true);
    expect(reply.choices).toEqual([]);
  });

  it.each([
    ['portfolio:owner', 'TALK_TO_OWNER'],
    ['owner', 'TALK_TO_OWNER'],
    ['talk to owner', 'TALK_TO_OWNER'],
    ['portfolio:book', 'BOOK'],
    ['portfolio:services', 'SERVICES'],
    ['portfolio:info', 'BUSINESS_INFO'],
  ] as const)('keeps %s outside the owner FAQ namespace', (input, intent) => {
    const assistant = {
      welcomeText: 'Welcome',
      fallbackText: 'Ask the business',
      items: [
        'Portfolio owner',
        'Portfolio book',
        'Portfolio services',
        'Portfolio info',
      ].map((question) => ({
        id: question,
        question,
        answer: 'Saved answer',
        keywords: [],
        enabled: true,
        showInMenu: true,
      })),
    };
    const reply = buildPortfolioMenuReply(input, profile, types, assistant);
    expect(reply.intent).toBe(intent);
    expect(reply.handoff).toBe(intent === 'TALK_TO_OWNER');
    expect(reply.text).not.toBe('Saved answer');
  });
  it('offers a fallback when booking is not configured', () => {
    expect(buildPortfolioMenuReply('book', profile, []).text).toContain(
      'not configured',
    );
  });
  it('limits control characters in displayed business text', () => {
    const reply = buildPortfolioMenuReply('info', { name: 'A\nB' }, []);
    expect(reply.text).toContain('A B');
  });
  it('matches a customer question using owner-authored alternate keywords', () => {
    const assistant = {
      welcomeText: 'Welcome to our store.',
      fallbackText: 'We will answer you in this chat.',
      items: [
        {
          id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
          question: 'When do you open?',
          answer: 'We open at 9 AM Monday to Friday.',
          keywords: ['opening hours', 'business timing'],
          enabled: true,
          showInMenu: true,
        },
      ],
    };
    expect(
      findPortfolioAnswer('Could you share your opening hours?', assistant)
        ?.answer,
    ).toContain('9 AM');
    expect(
      buildPortfolioMenuReply(
        'Could you share your opening hours?',
        profile,
        types,
        assistant,
      ).text,
    ).toContain('9 AM');
    expect(
      buildPortfolioMenuReply(
        'portfolio:answer:b4673da9-a756-428d-b385-5bfa36b33a90',
        profile,
        types,
        assistant,
      ).text,
    ).toContain('9 AM');
    expect(
      buildPortfolioMenuReply(
        'a question we did not configure',
        profile,
        types,
        assistant,
      ).text,
    ).toContain('We will answer you in this chat.');
  });
  it('supports custom numbered options while preserving the existing meeting number', () => {
    const assistant = {
      welcomeText: 'Welcome.',
      fallbackText: 'The team will reply.',
      items: [
        {
          id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
          question: 'Where is your shop?',
          answer: 'We are in Delhi.',
          keywords: ['shop location'],
          enabled: true,
          showInMenu: true,
        },
      ],
    };
    expect(
      buildPortfolioMenuReply('menu', profile, types, assistant).text,
    ).toContain('5. Where is your shop?');
    expect(
      buildPortfolioMenuReply('5', profile, types, assistant).text,
    ).toContain('We are in Delhi.');
    expect(classifyPortfolioMenuInput('1')).toBe('BOOK');
  });
  it('leaves unrelated free-text questions for owner follow-up', () => {
    const assistant = {
      welcomeText: 'Welcome.',
      fallbackText: 'Our team can reply to your message.',
      items: [],
    };
    expect(
      buildPortfolioMenuReply(
        'Do you offer personalized products?',
        profile,
        types,
        assistant,
      ).text,
    ).toContain('Our team can reply to your message.');
    expect(findPortfolioAnswer('Unrelated question', assistant)).toBeNull();
  });
});
