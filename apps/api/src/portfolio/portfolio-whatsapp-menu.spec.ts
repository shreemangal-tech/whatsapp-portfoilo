import { describe, expect, it } from 'vitest';
import {
  buildPortfolioMenuReply,
  classifyPortfolioMenuInput,
  findPortfolioAnswer,
  isPortfolioAiQuestion,
  publicBusinessView,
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
  it('routes long multi-topic customer messages to AI without hardcoded fallthrough', () => {
    const longRequest =
      'Can you explain website development and SEO pricing? ' +
      'I also want to ask about discount and meeting dates. '.repeat(18);
    expect(longRequest.length).toBeGreaterThan(600);
    expect(longRequest.length).toBeLessThanOrEqual(4096);
    expect(isPortfolioAiQuestion(longRequest)).toBe(true);
    expect(
      isPortfolioAiQuestion('Can you explain pricing? ' + 'X'.repeat(4096)),
    ).toBe(false);
  });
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
    'Meeting timings',
    'Meetings & timings',
    'Appointment timings',
    'Appointment slots',
  ])('routes visible or typed timing requests to booking: %s', (input) => {
    expect(classifyPortfolioMenuInput(input)).toBe('BOOK');
  });

  it.each([
    'Share the email id then or contact number',
    'Can you share your email address?',
    'What is your contact number?',
    'Provide phone number',
  ])('routes requests for owner-published contact information: %s', (input) => {
    expect(classifyPortfolioMenuInput(input)).toBe('BUSINESS_INFO');
  });

  it.each([
    'My email is customer@example.test',
    'I want to share my phone number',
    'Can you guarantee a discount?',
  ])(
    'does not mistake customer data or unrelated requests for business contact requests: %s',
    (input) => {
      expect(classifyPortfolioMenuInput(input)).toBe('UNKNOWN');
    },
  );

  it('returns published phone and email without inventing contact details', () => {
    const input = 'Share the email id then or contact number';
    const published = buildPortfolioMenuReply(input, profile, types);
    expect(published.text).toContain('owner@example.com');
    expect(published.text).toContain('+919999999999');
    const missing = buildPortfolioMenuReply(input, { name: 'Business' }, types);
    expect(missing.text).toContain('not published');
    expect(missing.text).toContain('INQUIRY');
    expect(missing.text).not.toContain('owner@example.com');
  });

  it('uses enabled business-authored contact FAQ when structured contact is missing', () => {
    const reply = buildPortfolioMenuReply(
      'Can you share your email address?',
      { name: 'Business' },
      types,
      {
        welcomeText: 'Hi',
        fallbackText: 'Ask me',
        items: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            question: 'What is your email address?',
            answer: 'Reach us at published@example.test.',
            keywords: ['support email'],
            enabled: true,
            showInMenu: false,
          },
        ],
      },
    );
    expect(reply.text).toContain('published@example.test');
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
    'whats your name ?',
    "what's your name?",
    "what’s your name?",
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
    expect(reply.text).toContain('What name should the business use');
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
  it('offers a guided inquiry when the meeting calendar is not configured', () => {
    expect(buildPortfolioMenuReply('book', profile, []).text).toContain(
      'What name should the business use',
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
    expect(findPortfolioAnswer('opening hours', assistant)?.answer).toContain(
      '9 AM',
    );
    expect(
      findPortfolioAnswer('Could you share your opening hours?', assistant),
    ).toBeNull();
    expect(
      findPortfolioAnswer('opening hours and delivery costs?', assistant),
    ).toBeNull();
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

  it('routes polite Hinglish meeting and owner-contact requests without hardcoding replies', () => {
    expect(
      classifyPortfolioMenuInput('Bs mujhe apne owner se meeting karwa dijiye'),
    ).toBe('BOOK');
    expect(classifyPortfolioMenuInput('Owner se baat karwa dijiye')).toBe(
      'TALK_TO_OWNER',
    );
    expect(classifyPortfolioMenuInput('Mujhe owner se baat karwa dijiye')).toBe(
      'TALK_TO_OWNER',
    );
  });

  it('routes simple availability queries to BOOK while keeping dated AI availability questions for the planner', () => {
    for (const phrase of [
      'availability',
      'Check availability',
      'Available times',
      'Available slots',
      'When are you free?',
      'When are you available?',
    ]) {
      expect(classifyPortfolioMenuInput(phrase)).toBe('BOOK');
    }
    expect(classifyPortfolioMenuInput('Availability on 2026-12-01?')).toBe(
      'UNKNOWN',
    );
  });

  it('routes Hinglish owner-name + booking requests to BOOK and uses business-name connect notice when timings are unconfigured', () => {
    expect(
      classifyPortfolioMenuInput(
        'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
      ),
    ).toBe('BOOK');

    const unconfigured = publicBusinessView({
      name: 'Atelier K',
      email: 'owner@example.com',
      phone: '+919999999999',
      timezone: 'Asia/Kolkata',
      portfolioProfile: {
        ownerName: 'Rohan Mehta',
        description: 'Design studio',
        website: 'https://example.com',
        address: 'Jaipur',
        updatedAt: new Date('2026-11-17T00:00:00.000Z'),
      },
      portfolioCalendar: {
        policyJson: {
          mode: 'OWNER_APPROVAL',
          weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
            weekday,
            windows: [],
            breaks: [],
          })),
        },
        updatedAt: new Date('2026-11-17T00:00:00.000Z'),
      },
    });
    expect(unconfigured.bookable).toBe(false);
    expect(unconfigured.profile.bookableTimings).toBe(false);

    const bookReply = buildPortfolioMenuReply(
      'book',
      unconfigured.profile,
      unconfigured.meetingTypes,
    );
    expect(bookReply.text).toContain(
      'Online booking timings are not configured yet, so Atelier K will connect with you shortly.',
    );
    expect(bookReply.text).not.toContain('Choose a meeting type');

    const blockedByBreaks = publicBusinessView({
      name: 'Studio Q',
      email: 'owner@example.com',
      phone: '+919999999999',
      timezone: 'Asia/Kolkata',
      portfolioProfile: null,
      portfolioCalendar: {
        policyJson: {
          mode: 'INSTANT',
          weeklyHours: [
            {
              weekday: 1,
              windows: [{ startMinute: 540, endMinute: 600 }],
              breaks: [{ startMinute: 540, endMinute: 590 }],
            },
          ],
        },
        updatedAt: new Date('2026-11-17T00:00:00.000Z'),
      },
    });
    expect(blockedByBreaks.bookable).toBe(false);
  });
});
