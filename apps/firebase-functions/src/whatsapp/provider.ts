import {
  FetchMetaHttpClient,
  MetaWhatsAppProvider,
  type MetaHttpClient,
} from '@clinic/whatsapp';
import type { FirebaseBackendConfig } from '../config.js';

/** No network I/O at construction. Emulator callers must supply a test transport. */
export function firebaseWhatsAppProvider(
  mode: FirebaseBackendConfig['mode'],
  env: NodeJS.ProcessEnv,
  emulatorTransport?: MetaHttpClient,
): MetaWhatsAppProvider {
  if (mode === 'emulator' && emulatorTransport === undefined)
    throw new Error('LIVE_WHATSAPP_DISABLED_IN_EMULATOR');
  if (mode !== 'emulator' && emulatorTransport !== undefined)
    throw new Error('WHATSAPP_EMULATOR_TRANSPORT_FORBIDDEN');
  const version = env.WHATSAPP_GRAPH_API_VERSION;
  const appSecret = env.META_APP_SECRET;
  const timeout = Number(env.WHATSAPP_REQUEST_TIMEOUT_MS ?? '10000');
  if (
    version === undefined ||
    !/^v\d+\.\d+$/.test(version) ||
    appSecret === undefined ||
    appSecret.length < 16 ||
    appSecret.length > 512 ||
    !Number.isSafeInteger(timeout) ||
    timeout < 500 ||
    timeout > 60_000
  )
    throw new Error('WHATSAPP_PROVIDER_CONFIGURATION_INVALID');
  return new MetaWhatsAppProvider(
    emulatorTransport ?? new FetchMetaHttpClient(),
    {
      appSecret,
      graphApiBaseUrl: 'https://graph.facebook.com',
      graphApiVersion: version,
      requestTimeoutMs: timeout,
      onboardingRetryAttempts: 1,
    },
  );
}
