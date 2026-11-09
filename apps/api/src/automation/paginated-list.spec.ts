import { describe, expect, it } from 'vitest';

import {
  clipListText,
  pageOffset,
  paginateList,
  paginateWindow,
} from './paginated-list.js';

describe('paginated WhatsApp lists', () => {
  it.each([1, 9, 10, 11, 25])(
    'returns every one of %i results once across pages',
    (count) => {
      const values = Array.from({ length: count }, (_, index) => index);
      const seen: number[] = [];
      const collect = (offset: number): void => {
        const page = paginateList(values, offset);
        seen.push(...page.items);
        if (page.nextOffset !== null) collect(page.nextOffset);
      };
      collect(0);
      expect(seen).toEqual(values);
      expect(new Set(seen).size).toBe(count);
    },
  );

  it('reserves navigation rows and calculates a stable previous page', () => {
    const values = Array.from({ length: 25 }, (_, index) => index);
    const first = paginateList(values);
    const second = paginateList(values, first.nextOffset ?? 0);
    const third = paginateList(values, second.nextOffset ?? 0);
    expect(first).toMatchObject({
      hasPrevious: false,
      items: values.slice(0, 9),
    });
    expect(second).toMatchObject({
      hasNext: true,
      hasPrevious: true,
      items: values.slice(9, 17),
      previousOffset: 0,
    });
    expect(third.previousOffset).toBe(9);
  });

  it('rejects malformed offsets and clips row copy deterministically', () => {
    expect(pageOffset('4')).toBe(4);
    expect(pageOffset('-1')).toBe(0);
    expect(pageOffset('tampered')).toBe(0);
    expect(clipListText('123456', 5)).toBe('1234…');
  });

  it('paginates a bounded database window without loading the whole list', () => {
    const values = Array.from({ length: 25 }, (_, index) => index);
    const page = paginateWindow(values.slice(9, 19), 9, values.length);
    expect(page).toMatchObject({
      hasNext: true,
      hasPrevious: true,
      items: values.slice(9, 17),
      nextOffset: 17,
      previousOffset: 0,
    });
  });
});
