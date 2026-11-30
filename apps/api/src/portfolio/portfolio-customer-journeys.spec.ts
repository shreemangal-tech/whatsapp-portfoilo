import { describe, expect, it } from 'vitest';
import {
  classifyPortfolioMenuInput,
  isPortfolioContactDetailsRequest,
} from './portfolio-whatsapp-menu.js';
import {
  isNaturalBookingRequest,
  parseBookingPreference,
} from './portfolio-booking-preference.js';
import { portfolioInquiryTurn } from './portfolio-inquiry-flow.js';

/**
 * Customer utterances, independent of any one tenant or business name.
 * Negative cases are as important as positives: a cancelled booking, price
 * inquiry, or customer-supplied contact must never mutate a new meeting.
 */
describe('Business WhatsApp customer journey patterns', () => {
  it.each(['hi', 'HELLO', 'hey', 'menu', 'portfolio:menu', 'START'])(
    'routes %s to a verified greeting/menu',
    (message) => {
      expect(classifyPortfolioMenuInput(message)).toBe('WELCOME');
    },
  );

  it.each([
    'Yes I want a meeting',
    'Please request a meeting',
    'Yes please request a meeting',
    'Sure, please schedule a call',
    'I want to request a meeting',
    'I need appointment',
    'I need appointment, where you are today',
    'Please schedule a meeting',
    'Can I book an appointment for tomorrow?',
    'Can we meet tomorrow?',
    'Could we meet next Tuesday?',
    'I need a consultation',
    'We want to book a call tomorrow',
    'Book a discovery call',
    'Schedule a call',
    'Meeting timings',
    'Meetings & timings',
    'Appointment timings',
    'Appointment slots',
    'mujhe appointment chahiye',
    'mujhe appointment lena hai',
    'mujhe meeting chahiye',
    'I really need an appointment',
  ])('treats %s as a new meeting request', (message) => {
    expect(
      isNaturalBookingRequest(message) ||
        classifyPortfolioMenuInput(message) === 'BOOK',
    ).toBe(true);
    expect(classifyPortfolioMenuInput(message)).toBe('BOOK');
  });

  it.each([
    'I do not need an appointment',
    "I don't need a meeting",
    'Can you cancel my meeting?',
    'I want to reschedule a meeting',
    'What is an appointment?',
    'How much does a meeting cost?',
    'I need an appointment cancelled',
    'Can you schedule a meeting and tell me the price?',
    'Is my appointment confirmed?',
    'Never book me a meeting',
    'Yes please request a meeting but not now',
    'Yes please request a meeting and tell me the price',
  ])('does not create a meeting intent for %s', (message) => {
    expect(isNaturalBookingRequest(message)).toBe(false);
    expect(classifyPortfolioMenuInput(message)).not.toBe('BOOK');
  });

  it.each([
    'Share the email id then or contact number',
    'Can you share your email address?',
    'Please provide contact details',
    'What is your contact number?',
    'Give me your mobile number',
    'Can I have your business email?',
    'Provide phone number',
  ])(
    'recognizes customer requests for published contact details: %s',
    (message) => {
      expect(isPortfolioContactDetailsRequest(message)).toBe(true);
      expect(classifyPortfolioMenuInput(message)).toBe('BUSINESS_INFO');
    },
  );

  it.each([
    'My email is customer@example.com',
    'I want to share my phone number',
    'My phone is +919876543210',
    'Do not give me your phone number',
    'I will send my email later',
    'My phone number changed',
  ])(
    'does not confuse personal contact data with a business contact request: %s',
    (message) => {
      expect(isPortfolioContactDetailsRequest(message)).toBe(false);
    },
  );

  const now = new Date('2026-11-19T08:00:00.000Z');
  it.each([
    ['2026-12-01 3 PM', { date: '2026-12-01', from: 900, until: 901 }],
    ['tomorrow afternoon', { date: '2026-11-20', from: 720, until: 1020 }],
    ['kal 3pm', { date: '2026-11-20', from: 900, until: 901 }],
    ['parso 3pm', { date: '2026-11-21', from: 900, until: 901 }],
    ['2026-12-01 15:30', { date: '2026-12-01', from: 930, until: 931 }],
  ] as const)('parses a clear preferred meeting time %s', (message, value) => {
    expect(parseBookingPreference(message, now, 'Asia/Kolkata')).toMatchObject(
      value,
    );
  });

  it.each([
    ['kal 3 baje', 'AMBIGUOUS'],
    ['2026-12-01 or 2026-12-02', 'AMBIGUOUS'],
    ['2026-11-18 3 PM', null],
    ['yesterday 3 PM', null],
  ] as const)(
    'does not quietly guess an unclear or past meeting time %s',
    (message, result) => {
      expect(parseBookingPreference(message, now, 'Asia/Kolkata')).toBe(result);
    },
  );

  const route = { intent: 'UNKNOWN' as const, text: 'No published answer' };
  it.each([
    ['How can I request?', 'INQUIRY_NAME'],
    ['How do I book?', 'INQUIRY_NAME'],
    ['what should I send?', 'INQUIRY_NAME'],
  ] as const)(
    'does not capture a help question as the customer name: %s',
    (message, stage) => {
      const result = portfolioInquiryTurn(stage, message, true, route, true);
      expect(result.stage).toBe(stage);
      expect(result.reply).toContain('name');
    },
  );

  it('acknowledges meeting requests only after the validated inquiry is complete', () => {
    const result = portfolioInquiryTurn(
      'INQUIRY_DETAILS',
      'Discuss website redesign',
      true,
      route,
      true,
    );
    expect(result.stage).toBe('MENU');
    expect(result.reply).toContain('saved for the owner');
    expect(result.reply).toContain('not confirmed');
  });
});
