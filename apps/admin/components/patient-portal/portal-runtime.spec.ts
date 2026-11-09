import { describe, expect, it } from 'vitest';

import {
  directionsUrl,
  portalDateLabel,
  portalFeeLabel,
  portalTokenFromHash,
} from './portal-runtime';

describe('patient portal presentation', () => {
  it('extracts only the p fragment parameter', () => {
    expect(portalTokenFromHash('#p=secret_token')).toBe('secret_token');
    expect(portalTokenFromHash('#other=value')).toBeNull();
    expect(portalTokenFromHash('')).toBeNull();
  });

  it.each([
    ['Android WhatsApp', 'https://reception.example.test/a#p=android_token'],
    ['iOS WhatsApp', 'https://reception.example.test/a#p=ios_token'],
    ['WhatsApp Web', 'https://reception.example.test/a#p=web_token'],
  ])('accepts the fragment form opened by %s', (_client, href) => {
    const url = new URL(href);
    expect(url.pathname).toBe('/a');
    expect(portalTokenFromHash(url.hash)).toMatch(/_token$/);
    expect(`${url.origin}${url.pathname}`).not.toContain('token');
  });

  it('formats clinic-local date text without a browser timezone shift', () => {
    expect(portalDateLabel('2026-09-06')).toContain('September 6, 2026');
  });

  it('formats fee snapshots and map destinations', () => {
    expect(
      portalFeeLabel({ currency: 'USD', feeMinor: 12500, name: 'Visit' }),
    ).toContain('125');
    expect(
      directionsUrl({
        address: '11 Privacy Avenue',
        latitude: null,
        longitude: null,
        name: 'Clinic',
        phone: null,
      }),
    ).toContain('11%20Privacy%20Avenue');
  });
});
