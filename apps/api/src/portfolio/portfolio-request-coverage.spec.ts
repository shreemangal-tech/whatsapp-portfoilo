import { describe, expect, it } from 'vitest';
import {
  customerRequestSegments,
  hasCompoundCustomerRequest,
  isExhaustiveCustomerCoverage,
  missingCustomerRequestCoverage,
} from './portfolio-request-coverage.js';

describe('Independent customer request boundaries', () => {
  it.each([
    [
      'Website pricing? SEO timeline? Kal meeting possible hai?',
      ['Website pricing?', 'SEO timeline?', 'Kal meeting possible hai?'],
    ],
    [
      'website chahiye and seo bhi aur kal meeting',
      ['website chahiye', 'seo bhi', 'kal meeting'],
    ],
    ['Website, SEO aur discount', ['Website', 'SEO', 'discount']],
    [
      'वेबसाइट चाहिए और SEO भी तथा मीटिंग कल',
      ['वेबसाइट चाहिए', 'SEO भी', 'मीटिंग कल'],
    ],
    [
      'SEO services; Instagram pricing; meeting?',
      ['SEO services', 'Instagram pricing', 'meeting?'],
    ],
    ['Price, delivery and support', ['Price', 'delivery', 'support']],
    [
      'My business name is Vijay sales , and I am looking for flipkart likes website',
      [
        'My business name is Vijay sales',
        'I am looking for flipkart likes website',
      ],
    ],
    ['Budget ₹20,000 aur delivery time?', ['Budget ₹20,000', 'delivery time?']],
    [
      'I need this. Also please arrange a consultation!',
      ['I need this.', 'Also please arrange a consultation!'],
    ],
  ])(
    'segments customer language without business-specific intent enums: %s',
    (message, expected) => {
      expect(customerRequestSegments(message)).toEqual(expected);
      expect(hasCompoundCustomerRequest(message)).toBe(true);
    },
  );

  it('does not separate commas inside Indian or western amounts', () => {
    expect(customerRequestSegments('My budget is ₹1,20,000')).toEqual([
      'My budget is ₹1,20,000',
    ]);
    expect(customerRequestSegments('My budget is $20,000')).toEqual([
      'My budget is $20,000',
    ]);
  });

  it('preserves single, context-dependent answers rather than inventing goals', () => {
    expect(customerRequestSegments('Ecommerce website')).toEqual([
      'Ecommerce website',
    ]);
    expect(hasCompoundCustomerRequest('Yes')).toBe(false);
    expect(customerRequestSegments(' ')).toEqual([]);
  });

  it('splits one 4096-character WhatsApp paragraph into source-citable excerpts', () => {
    const long = 'x'.repeat(4096);
    const segments = customerRequestSegments(long);
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.length).toBeLessThanOrEqual(24);
    expect(segments.every((segment) => segment.length <= 200)).toBe(true);
    expect(segments.join('')).toBe(long);
  });
});

describe('Source-anchored per-request evidence contract', () => {
  it('rejects a single broad coverage claim for independent questions', () => {
    const question = 'Website price? SEO cost? Discount policy?';
    expect(
      missingCustomerRequestCoverage(question, [{ excerpt: question }]),
    ).toEqual(['Website price?', 'SEO cost?', 'Discount policy?']);
    expect(
      isExhaustiveCustomerCoverage(question, [{ excerpt: question }]),
    ).toBe(false);
  });

  it('rejects one missing subquestion even when the first was answered', () => {
    expect(
      missingCustomerRequestCoverage('Website, SEO aur discount?', [
        { excerpt: 'Website' },
        { excerpt: 'SEO' },
      ]),
    ).toEqual(['discount?']);
  });

  it('rejects repeated coverage of one question instead of hiding a second', () => {
    const text = 'Website price and SEO price';
    expect(
      isExhaustiveCustomerCoverage(text, [
        { excerpt: 'Website price' },
        { excerpt: 'Website price' },
      ]),
    ).toBe(false);
    expect(
      missingCustomerRequestCoverage(text, [
        { excerpt: 'Website price' },
        { excerpt: 'Website price' },
      ]),
    ).toEqual(['SEO price']);
  });

  it('accepts only complete exact-source coverage', () => {
    const text = 'website chahiye and seo bhi aur meeting kal?';
    expect(
      isExhaustiveCustomerCoverage(text, [
        { excerpt: 'website chahiye' },
        { excerpt: 'seo bhi' },
        { excerpt: 'meeting kal?' },
      ]),
    ).toBe(true);
  });

  it('allows NFKC/case equivalence without ignoring a required question', () => {
    expect(
      isExhaustiveCustomerCoverage('SEO and WEBSITE', [
        { excerpt: 'seo' },
        { excerpt: 'website' },
      ]),
    ).toBe(true);
  });

  it('rejects >24 independently separated requests rather than claiming success', () => {
    const text = Array.from(
      { length: 26 },
      (_, index) => `Question ${String(index)}`,
    ).join('; ');
    expect(customerRequestSegments(text)).toHaveLength(26);
    expect(
      isExhaustiveCustomerCoverage(
        text,
        Array.from({ length: 26 }, (_, index) => ({
          excerpt: `Question ${String(index)}`,
        })),
      ),
    ).toBe(false);
  });
});
