import { afterEach, describe, expect, it } from 'vitest';

import { getApiOrigin } from './api-url';

describe('getApiOrigin', () => {
  const original = process.env.NEXT_PUBLIC_API_BASE_URL;

  afterEach(() => {
    process.env.NEXT_PUBLIC_API_BASE_URL = original;
  });

  it('removes the API version path for infrastructure probes', () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.example.test/api/v1';
    expect(getApiOrigin()).toBe('https://api.example.test');
  });
});
