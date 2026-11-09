import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import { createWhatsAppProviderConfig } from './whatsapp.config.js';

function config(values: Record<string, string>): ConfigService {
  return new ConfigService(values);
}

describe('createWhatsAppProviderConfig', () => {
  it('uses the centralized defaults without inventing a secret', () => {
    expect(createWhatsAppProviderConfig(config({}))).toEqual({
      graphApiBaseUrl: 'https://graph.facebook.com',
      graphApiVersion: 'v23.0',
      requestTimeoutMs: 10_000,
    });
  });

  it('accepts an explicit version, timeout, and app secret', () => {
    expect(
      createWhatsAppProviderConfig(
        config({
          META_APP_SECRET: 'application-secret',
          WHATSAPP_GRAPH_API_VERSION: 'v24.0',
          WHATSAPP_REQUEST_TIMEOUT_MS: '2500',
        }),
      ),
    ).toEqual({
      appSecret: 'application-secret',
      graphApiBaseUrl: 'https://graph.facebook.com',
      graphApiVersion: 'v24.0',
      requestTimeoutMs: 2_500,
    });
  });

  it.each([
    [{ WHATSAPP_GRAPH_API_VERSION: '23.0' }, 'form v23.0'],
    [{ WHATSAPP_REQUEST_TIMEOUT_MS: '499' }, '500 to 60000'],
    [{ WHATSAPP_REQUEST_TIMEOUT_MS: 'not-a-number' }, '500 to 60000'],
  ])('rejects invalid provider configuration', (values, message) => {
    expect(() => createWhatsAppProviderConfig(config(values))).toThrow(message);
  });
});
