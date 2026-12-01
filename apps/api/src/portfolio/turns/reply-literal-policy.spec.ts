import { describe, expect, it } from 'vitest';
import {
  supportedLiteralTokens,
  unsupportedLiteralTokens,
} from './reply-literal-policy.js';

describe('grounded literal equivalence', () => {
  it.each([
    ['Tomorrow at 1:00 PM is open', '2026-12-01 13:00 GMT+05:30'],
    ['1pm', '13:00'],
    ['1', '13:00'],
    ['13:00', '1:00 PM'],
    ['9:30 AM', '09:30'],
    ['12:00 AM', '00:00'],
    ['12:00 PM', '12:00'],
    ['₹35,000', '35000'],
    ['$500', '500'],
    ['₹1,00,000', '100000'],
    [
      '1. Custom e-commerce\n2) Consultation',
      'Custom e-commerce and consultation',
    ],
  ])('accepts %s against %s', (reply, evidence) => {
    expect(supportedLiteralTokens(reply, [evidence])).toBe(true);
  });

  it.each([
    ['₹99,000', '35000'],
    ['₹1', '13:00'],
    ['₹99,000', 'USD 99000'],
    ['+91 9999999999', '35000'],
    ['+919876543210', '35000'],
    ['https://fake.example', 'https://real.example'],
    [
      '₹99,000',
      'availability:99000abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234',
    ],
    ['₹35,000', '11111111-1111-4111-8111-350001111111'],
  ])('rejects %s against %s', (reply, evidence) => {
    expect(unsupportedLiteralTokens(reply, [evidence])).toEqual([reply]);
  });
});

describe('customer echo is not business authority', () => {
  it('allows a requested unavailable time alongside real alternatives', () => {
    expect(
      supportedLiteralTokens(
        "Sorry, 2 PM tomorrow isn't available — 1:00 PM and 3:00 PM are open",
        ['13:00', '15:00'],
        ['check 2 pm meeting'],
      ),
    ).toBe(true);
  });

  it.each([
    ['₹99,000', 'check 2 pm'],
    ['https://fake.example.com', 'https://fake.example.com'],
  ])(
    'does not authorize unsupported private or business literals: %s',
    (reply, echo) => {
      expect(supportedLiteralTokens(reply, [], [echo])).toBe(false);
    },
  );
});

it('delegates calendar language to independent semantic verification', () => {
  expect(supportedLiteralTokens('2026-12-02 at 1 PM', [], ['Kal 1 bje'])).toBe(
    true,
  );
  expect(supportedLiteralTokens('2 Dec, 13:00, 1 bje', [])).toBe(true);
  expect(
    supportedLiteralTokens('Call +91 9999999999', [], ['+919999999999']),
  ).toBe(true);
  expect(
    supportedLiteralTokens('Your budget is ₹1,00,000', [], ['INR 100000']),
  ).toBe(true);
});
