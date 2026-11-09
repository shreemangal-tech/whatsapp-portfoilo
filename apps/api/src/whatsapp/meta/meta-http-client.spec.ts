import { afterEach, describe, expect, it, vi } from 'vitest';

import { FetchMetaHttpClient } from './meta-http-client.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FetchMetaHttpClient', () => {
  it('exchanges a Login for Business code without a redirect_uri parameter', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ access_token: 'server-only-token' }), {
        headers: { 'Content-Type': 'application/json' },
        status: 200,
      }),
    );
    const client = new FetchMetaHttpClient();

    await client.exchangeCode({
      appId: 'app-id',
      appSecret: 'server-only-secret',
      code: 'exchangeable-code',
      timeoutMs: 2_500,
      url: 'https://graph.facebook.test/v23.0/oauth/access_token',
    });

    const requested = fetchMock.mock.calls[0]?.[0];
    if (!(requested instanceof URL)) {
      throw new Error('Expected the token exchange to use a URL object.');
    }
    expect(requested.searchParams.get('client_id')).toBe('app-id');
    expect(requested.searchParams.get('client_secret')).toBe(
      'server-only-secret',
    );
    expect(requested.searchParams.get('code')).toBe('exchangeable-code');
    expect(requested.searchParams.has('redirect_uri')).toBe(false);
  });
});
