import { describe, expect, it } from 'vitest';

import { parsePort } from './parse-port.js';

describe('parsePort', () => {
  it('uses the supplied fallback when no value is configured', () => {
    expect(parsePort(undefined, 3001)).toBe(3001);
  });

  it('rejects invalid ports', () => {
    expect(() => parsePort('0', 3001)).toThrow(/between 1 and 65535/);
  });
});
