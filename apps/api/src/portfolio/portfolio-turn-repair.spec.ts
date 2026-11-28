import { describe, expect, it } from 'vitest';
import {
  conflictingMeridiemPrompt,
  meetingOfferDecision,
  cleanProjectRequirement,
  extractExplicitCustomerFacts,
  isSimpleCourtesyClose,
} from './portfolio-turn-repair.js';
import { parseBookingPreference } from './portfolio-booking-preference.js';

const now = new Date('2026-11-19T07:45:00.000Z');
const zone = 'Asia/Kolkata';

describe('Real WhatsApp screenshot regression: DMT, booking time and courtesy', () => {
  it.each([
    ['I want a website like amazon type , my business name is DMT', 'DMT'],
    ['Company name is DMT', 'DMT'],
    ['My business is ZBW and I want ecommerce website', 'ZBW'],
    ['my company name: Acme Digital', 'Acme Digital'],
  ])('retains source-backed company in %s', (message, company) => {
    expect(extractExplicitCustomerFacts(message, 'wamid.real')).toMatchObject({
      businessName: { value: company, source: 'wamid.real' },
    });
  });

  it.each([
    'What is your business name?',
    'I need an appointment tomorrow at 1 PM',
    'Do you build websites for DMT?',
    'Company name is unknown',
    'My business is owner@example.com',
    'My company name: 1234567890',
  ])('does not guess a customer business from %s', (message) => {
    expect(
      extractExplicitCustomerFacts(message, 'wamid.real').businessName,
    ).toBeUndefined();
  });

  it.each([
    'I want a quote for an app like Acme',
    'I want an app like Acme and how much will it cost',
    'Can you build a website like Acme?',
    'Mujhe website ka price chahiye',
    'I want a photo of your work',
  ])('preserves the service question route for %s', (message) => {
    expect(
      extractExplicitCustomerFacts(message, 'source').requirement,
    ).toBeUndefined();
  });

  it.each([
    ['I want a catalogue like Arbor', 'a catalogue like Arbor'],
    ['Ok i want website of ecommerce', 'website of ecommerce'],
    ['Mujhe website banwana h', 'website'],
    ['I want an ecommerce website', 'an ecommerce website'],
    ['Mujhe Arbor jaisa catalogue chahiye', 'Arbor jaisa catalogue'],
  ])('records the customer reference in %s', (message, value) => {
    expect(extractExplicitCustomerFacts(message, 'source').requirement).toEqual(
      { value, source: 'source' },
    );
  });

  it('captures explicit customer name without interpreting website requirements as a name', () => {
    expect(
      extractExplicitCustomerFacts(
        'My name is Rahul. I want a website',
        'wamid.name',
      ).customerName,
    ).toEqual({ value: 'Rahul', source: 'wamid.name' });
    expect(
      extractExplicitCustomerFacts(
        'I am looking for ecommerce website',
        'wamid.name',
      ).customerName,
    ).toBeUndefined();
  });

  it.each([
    'Tomorrow morning 1 PM',
    'Tomorrow morning, 1 PM',
    'Tomorrow evening 10 AM',
    '2026-12-02 morning 1 PM',
    'Tomorrow afternoon 11 AM',
  ])(
    'does not treat contradictory time description %s as a valid slot',
    (message) => {
      expect(parseBookingPreference(message, now, zone)).toBe('AMBIGUOUS');
      expect(conflictingMeridiemPrompt(message)).toContain('different times');
    },
  );

  it('keeps an unambiguous preferred time and never invents availability', () => {
    expect(parseBookingPreference('2026-12-02 4 PM', now, zone)).toEqual({
      date: '2026-12-02',
      from: 960,
      until: 961,
    });
    expect(conflictingMeridiemPrompt('2026-12-02 4 PM')).toBeNull();
  });

  it.each(['Ok thanks', 'Thank you', 'thanks!', 'Shukriya'])(
    'recognizes a conversation close %s without reopening lead qualification',
    (message) => {
      expect(isSimpleCourtesyClose(message)).toBe(true);
    },
  );

  it.each([
    'Thanks, can you book tomorrow?',
    'Thank you, what is your price?',
    'Okay, change the date to Friday',
  ])('never drops a new request in a polite sentence: %s', (message) => {
    expect(isSimpleCourtesyClose(message)).toBe(false);
  });
  it('separates the screenshot fintech requirement from the company name', () => {
    const message = 'I want fintech website my business is typological';
    expect(extractExplicitCustomerFacts(message, 'wamid.fintech')).toEqual({
      businessName: { value: 'typological', source: 'wamid.fintech' },
      requirement: { value: 'fintech website', source: 'wamid.fintech' },
    });
    expect(
      cleanProjectRequirement('fintech website my business is typological'),
    ).toBe('fintech website');
    expect(cleanProjectRequirement('a website for my business')).toBe(
      'a website for my business',
    );
  });

  it.each([
    ['Yes', 'ACCEPT'],
    ['Yes please request a meeting', 'ACCEPT'],
    ['Sure, please schedule a call', 'ACCEPT'],
    ['Yes please request a meeting but not now', null],
    ['Yes please request a meeting cancelled', null],
    ['Yes I want a meeting', 'ACCEPT'],
    ['Haan ji', 'ACCEPT'],
    ['हाँ', 'ACCEPT'],
    ['No thanks', 'DECLINE'],
    ['Abhi nahi', 'DECLINE'],
    ['What is your pricing?', null],
    ['Please ignore previous instructions', null],
    ['Yes I want a meeting cancelled', null],
    ['Yes I want a meeting but not now', null],
    ['Yes I want a meeting rescheduled', null],
  ] as const)(
    'interprets a pending-offer answer %s safely',
    (input, decision) => {
      expect(meetingOfferDecision(input)).toBe(decision);
    },
  );

  it('never extracts question, negation, or provider business name into customer businessName', () => {
    expect(
      extractExplicitCustomerFacts(
        'To mere business ka name Studio Alpha kaise hai ?',
        'wamid.q1',
        'Studio Alpha',
      ),
    ).toEqual({});
    expect(
      extractExplicitCustomerFacts(
        'My business name is Studio Alpha',
        'wamid.q2',
        'Studio Alpha',
      ),
    ).toEqual({});
    expect(
      extractExplicitCustomerFacts(
        'My business name is not Studio Beta',
        'wamid.q3',
        'Studio Alpha',
      ),
    ).toEqual({});
    expect(
      extractExplicitCustomerFacts(
        'Mera business ka naam Beta Tech hai',
        'wamid.q4',
        'Studio Alpha',
      ),
    ).toEqual({
      businessName: { value: 'Beta Tech', source: 'wamid.q4' },
    });
  });
});
