import { describe, expect, it } from 'vitest';

import {
  formatClinicDateTime,
  formatClinicMoney,
  formatClinicTime,
  formatClinicWeekday,
} from './clinic-format';

describe('clinic formatting', () => {
  it('uses clinic timezone rather than the browser timezone', () => {
    const instant = '2026-08-09T18:45:00.000Z';
    expect(formatClinicDateTime(instant, 'Asia/Kolkata')).toContain(
      '10 Aug 2026',
    );
    expect(formatClinicTime(instant, 'Asia/Kolkata').toLowerCase()).toBe(
      '12:15 am',
    );
    expect(formatClinicWeekday(instant, 'Asia/Kolkata')).toBe('Mon');
  });

  it('uses the configured currency without unnecessary decimals', () => {
    expect(formatClinicMoney(50_000, 'INR')).toBe('₹500');
    expect(formatClinicMoney(50_050, 'INR')).toBe('₹500.50');
  });
});
