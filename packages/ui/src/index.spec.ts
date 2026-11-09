import { describe, expect, it } from 'vitest';

import { joinClassNames } from './index.js';

describe('joinClassNames', () => {
  it('joins only usable class names in their original order', () => {
    expect(
      joinClassNames('button', false, null, 'button-primary', undefined),
    ).toBe('button button-primary');
  });
});
