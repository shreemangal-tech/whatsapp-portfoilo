import type { ConfigService } from '@nestjs/config';

import type { WhatsAppProviderConfig } from '@clinic/whatsapp';
export type { WhatsAppProviderConfig } from '@clinic/whatsapp';

export const WHATSAPP_PROVIDER_CONFIG = Symbol('WHATSAPP_PROVIDER_CONFIG');

export function createWhatsAppProviderConfig(
  config: ConfigService,
): WhatsAppProviderConfig {
  const graphApiVersion =
    config.get<string>('WHATSAPP_GRAPH_API_VERSION') ?? 'v23.0';
  if (!/^v\d+\.\d+$/.test(graphApiVersion)) {
    throw new Error('WHATSAPP_GRAPH_API_VERSION must use the form v23.0.');
  }
  const timeoutValue = config.get<string>('WHATSAPP_REQUEST_TIMEOUT_MS');
  const requestTimeoutMs =
    timeoutValue === undefined ? 10_000 : Number(timeoutValue);
  if (
    !Number.isSafeInteger(requestTimeoutMs) ||
    requestTimeoutMs < 500 ||
    requestTimeoutMs > 60_000
  ) {
    throw new Error(
      'WHATSAPP_REQUEST_TIMEOUT_MS must be an integer from 500 to 60000.',
    );
  }
  const appSecret = config.get<string>('META_APP_SECRET');
  const previousAppSecret = config.get<string>('META_APP_SECRET_PREVIOUS');
  if (previousAppSecret && previousAppSecret.length < 16)
    throw new Error('META_APP_SECRET_PREVIOUS must be at least 16 characters.');
  return {
    ...(previousAppSecret ? { previousAppSecret } : {}),
    ...(appSecret === undefined ? {} : { appSecret }),
    graphApiBaseUrl: 'https://graph.facebook.com',
    graphApiVersion,
    requestTimeoutMs,
  };
}
