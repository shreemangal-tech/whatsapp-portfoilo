import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MessagingProviderError,
  isKnownRejectedMutation,
  type MetaHttpClient,
} from '@clinic/whatsapp';
import { firebaseWhatsAppProvider } from '../src/whatsapp/provider.js';

const env = {
  META_APP_SECRET: 'synthetic-provider-secret',
  WHATSAPP_GRAPH_API_VERSION: 'v23.0',
  WHATSAPP_REQUEST_TIMEOUT_MS: '2500',
};
function transport() {
  const post = vi.fn<MetaHttpClient['post']>().mockResolvedValue({
    body: { messages: [{ id: 'wamid.synthetic' }] },
    headers: {},
    status: 200,
  });
  const get = vi.fn<MetaHttpClient['get']>();
  return { post, get };
}
afterEach(() => vi.restoreAllMocks());

describe('native WhatsApp provider foundation', () => {
  it.each(['network', 'malformed-success'])(
    'retains an unknown template-creation outcome for %s',
    async (kind) => {
      const http = transport();
      if (kind === 'network')
        http.post.mockRejectedValue(
          new Error('synthetic-private-network-error'),
        );
      else http.post.mockResolvedValue({ status: 200, headers: {}, body: {} });
      await expect(
        firebaseWhatsAppProvider('emulator', env, http).createTemplate({
          accessToken: 'synthetic-token',
          businessAccountId: '123456',
          name: 'configured_template',
          languageCode: 'en_US',
          category: 'UTILITY',
          bodyText: 'Configured text',
          exampleValues: [],
        }),
      ).rejects.toMatchObject({ details: { sendOutcome: 'UNKNOWN' } });
      expect(http.post).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    [429, true],
    [503, false],
  ] as const)(
    'classifies actual template creation HTTP %s for safe caller retry=%s',
    async (status, safe) => {
      const http = transport();
      http.post.mockResolvedValue({
        status,
        headers: { 'retry-after': '30' },
        body: { error: { message: 'Synthetic rejection', code: 4 } },
      });
      const failure = await firebaseWhatsAppProvider('emulator', env, http)
        .createTemplate({
          accessToken: 'synthetic-token',
          businessAccountId: '123456',
          name: 'configured_template',
          languageCode: 'en_US',
          category: 'UTILITY',
          bodyText: 'Configured text',
          exampleValues: [],
        })
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      expect(failure).toMatchObject({
        retryable: true,
        details: {
          httpStatus: status,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 30,
        },
      });
      expect(isKnownRejectedMutation(failure)).toBe(safe);
      expect(http.post).toHaveBeenCalledTimes(1);
    },
  );
  it('reads one account-bound template page and retains only an opaque cursor', async () => {
    const http = transport();
    http.get.mockResolvedValue({
      status: 200,
      headers: {},
      body: {
        data: [
          {
            name: 'configured_template',
            language: 'en_US',
            status: 'APPROVED',
            category: 'UTILITY',
            components: [{ type: 'BODY', text: 'Configured body' }],
          },
        ],
        paging: {
          next: 'https://graph.facebook.com/v23.0/123456/message_templates?after=opaque%2Bcursor&access_token=synthetic-private-token',
        },
      },
    });
    const provider = firebaseWhatsAppProvider('emulator', env, http);
    const page = await provider.listTemplatesPage({
      accessToken: 'synthetic-token',
      businessAccountId: '123456',
    });
    expect(page).toMatchObject({
      templates: [{ languageCode: 'en_US' }],
      nextCursor: 'opaque+cursor',
    });
    expect(JSON.stringify(page)).not.toContain('synthetic-private-token');
    http.get.mockResolvedValue({
      status: 200,
      headers: {},
      body: { data: [] },
    });
    await provider.listTemplatesPage({
      accessToken: 'synthetic-token',
      businessAccountId: '123456',
      after: page.nextCursor ?? '',
    });
    expect(http.get.mock.calls[1]?.[0].url).toBe(
      'https://graph.facebook.com/v23.0/123456/message_templates?fields=name%2Clanguage%2Cstatus%2Ccategory%2Ccomponents&limit=100&after=opaque%2Bcursor',
    );
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.post).not.toHaveBeenCalled();
  });
  it.each([
    'https://untrusted.invalid/v23.0/123456/message_templates?after=cursor',
    'https://graph.facebook.com/v23.0/654321/message_templates?after=cursor',
    'https://graph.facebook.com/v24.0/123456/message_templates?after=cursor',
    'https://graph.facebook.com/v23.0/123456/message_templates',
    'https://graph.facebook.com/v23.0/123456/message_templates?after=current',
  ])('rejects unsafe or invalid template pagination %s', async (next) => {
    const http = transport();
    http.get.mockResolvedValue({
      status: 200,
      headers: {},
      body: { data: [], paging: { next } },
    });
    await expect(
      firebaseWhatsAppProvider('emulator', env, http).listTemplatesPage({
        accessToken: 'synthetic-token',
        businessAccountId: '123456',
        after: 'current',
      }),
    ).rejects.toBeInstanceOf(MessagingProviderError);
    expect(http.get).toHaveBeenCalledTimes(1);
  });
  it('rejects a provider page over the explicit 100-row bound', async () => {
    const http = transport();
    http.get.mockResolvedValue({
      status: 200,
      headers: {},
      body: {
        data: Array.from({ length: 101 }, (_, i) => ({
          name: 'template_' + String(i),
          language: 'en_US',
          status: 'APPROVED',
          components: [],
        })),
      },
    });
    await expect(
      firebaseWhatsAppProvider('emulator', env, http).listTemplatesPage({
        accessToken: 'synthetic-token',
        businessAccountId: '123456',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' });
  });
  it('does not repeat registration after an unknown transport outcome', async () => {
    const http = transport();
    http.post.mockRejectedValue(new Error('synthetic-network-timeout'));
    const provider = firebaseWhatsAppProvider('emulator', env, http);
    await expect(
      provider.registerPhoneNumber({
        accessToken: 'synthetic-token',
        phoneNumberId: '123456',
        pin: '123456',
      }),
    ).rejects.toBeInstanceOf(MessagingProviderError);
    expect(http.post).toHaveBeenCalledTimes(1);
  });
  it('cannot create a live emulator transport, even with real-looking configuration', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    expect(() => firebaseWhatsAppProvider('emulator', env)).toThrow(
      'LIVE_WHATSAPP_DISABLED_IN_EMULATOR',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it('cloud construction performs no I/O and rejects an emulator transport', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    expect(firebaseWhatsAppProvider('staging', env)).toBeDefined();
    expect(firebaseWhatsAppProvider('production', env)).toBeDefined();
    expect(() =>
      firebaseWhatsAppProvider('production', env, transport()),
    ).toThrow('WHATSAPP_EMULATOR_TRANSPORT_FORBIDDEN');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('requires explicit valid version, secret and bounded timeout without exposing secrets', () => {
    for (const patch of [
      { WHATSAPP_GRAPH_API_VERSION: undefined },
      { WHATSAPP_GRAPH_API_VERSION: 'v23.0/other' },
      { META_APP_SECRET: undefined },
      { META_APP_SECRET: 'short' },
      { WHATSAPP_REQUEST_TIMEOUT_MS: '499' },
      { WHATSAPP_REQUEST_TIMEOUT_MS: '60001' },
      { WHATSAPP_REQUEST_TIMEOUT_MS: 'NaN' },
    ])
      expect(() =>
        firebaseWhatsAppProvider('emulator', { ...env, ...patch }, transport()),
      ).toThrow('WHATSAPP_PROVIDER_CONFIGURATION_INVALID');
  });
  it('uses the configured Graph version and retains provider IDs via the shared adapter', async () => {
    const http = transport();
    const provider = firebaseWhatsAppProvider('emulator', env, http);
    expect(
      await provider.sendText({
        connection: { accessToken: 'synthetic-token', phoneNumberId: '123456' },
        toE164: '+14155550100',
        text: 'Synthetic transport test',
      }),
    ).toEqual({ providerMessageId: 'wamid.synthetic' });
    expect(http.post).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://graph.facebook.com/v23.0/123456/messages',
        timeoutMs: 2500,
        accessToken: 'synthetic-token',
      }),
    );
  });
  it('checks signatures against the exact bytes and rejects tampering', () => {
    const provider = firebaseWhatsAppProvider('emulator', env, transport());
    const raw = Buffer.from('{ "object": "whatsapp_business_account" }');
    const signature =
      'sha256=' +
      createHmac('sha256', env.META_APP_SECRET).update(raw).digest('hex');
    expect(provider.verifyWebhookSignature(raw, signature)).toBe(true);
    expect(provider.verifyWebhookSignature(Buffer.from('{}'), signature)).toBe(
      false,
    );
    expect(provider.verifyWebhookSignature(raw, 'sha256=malformed')).toBe(
      false,
    );
  });
  it('retains typed failure classification and sanitizes unexpected transport failures', async () => {
    const http = transport();
    http.post.mockRejectedValue(new Error('synthetic-private-token'));
    const provider = firebaseWhatsAppProvider('emulator', env, http);
    let failure: unknown;
    try {
      await provider.sendText({
        connection: { accessToken: 'synthetic-token', phoneNumberId: '123456' },
        toE164: '+14155550100',
        text: 'Synthetic test',
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(MessagingProviderError);
    expect(failure).toMatchObject({ code: 'PROVIDER_TRANSIENT_FAILURE' });
    expect(String(failure)).not.toContain('synthetic-private-token');
  });
});
