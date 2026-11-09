import { describe, expect, it } from 'vitest';

import { formatMoney } from './format-money.js';

describe('formatMoney', () => {
  it.each([
    ['INR', '₹1,234.50'],
    ['USD', '$1,234.50'],
    ['GBP', '£1,234.50'],
  ])('formats %s with its familiar locale', (currency, expected) => {
    expect(formatMoney(123_450, currency)).toBe(expected);
  });
});
