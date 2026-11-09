import { z } from 'zod';

import type { EmbeddedSignupSession } from '@clinic/contracts';

const META_SDK_ID = 'meta-javascript-sdk';
const META_SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';
const META_MESSAGE_ORIGINS = new Set([
  'https://business.facebook.com',
  'https://web.facebook.com',
  'https://www.facebook.com',
]);
const assetIdSchema = z.string().regex(/^\d{1,32}$/);
const embeddedSignupEventSchema = z.object({
  data: z.unknown(),
  event: z.string(),
  type: z.literal('WA_EMBEDDED_SIGNUP'),
});

export type EmbeddedSignupMessage =
  | { kind: 'cancelled' }
  | { kind: 'failed' }
  | { kind: 'finished'; phoneNumberId: string; wabaId: string }
  | { kind: 'ignored' }
  | { kind: 'invalid-assets' };

interface MetaLoginResponse {
  authResponse?: { code?: unknown };
}

export interface MetaSdk {
  init(options: {
    appId: string;
    autoLogAppEvents: boolean;
    version: string;
    xfbml: boolean;
  }): void;
  login(
    callback: (response: MetaLoginResponse) => void,
    options: {
      config_id: string;
      extras: { setup: Record<string, never> };
      override_default_response_type: true;
      response_type: 'code';
    },
  ): void;
}

export interface MetaWindow extends Window {
  FB?: MetaSdk;
  fbAsyncInit?: () => void;
}

export interface PreparedEmbeddedSignup {
  sdk: MetaSdk;
  session: EmbeddedSignupSession;
}

export class EmbeddedSignupClientError extends Error {
  constructor(
    readonly code:
      | 'ATTEMPT_ABORTED'
      | 'META_ASSETS_MISSING'
      | 'META_POPUP_BLOCKED'
      | 'META_SDK_LOAD_FAILED'
      | 'OAUTH_CODE_MISSING'
      | 'SESSION_EXPIRED'
      | 'SIGNUP_CANCELLED'
      | 'SIGNUP_FAILED',
  ) {
    super(code);
  }
}

let sdkLoadPromise: Promise<MetaSdk> | null = null;

export function parseEmbeddedSignupMessage(
  origin: string,
  rawData: unknown,
): EmbeddedSignupMessage {
  if (!META_MESSAGE_ORIGINS.has(origin) || typeof rawData !== 'string') {
    return { kind: 'ignored' };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawData) as unknown;
  } catch {
    return { kind: 'ignored' };
  }
  const parsed = embeddedSignupEventSchema.safeParse(parsedJson);
  if (!parsed.success) return { kind: 'ignored' };
  if (parsed.data.event === 'CANCEL') return { kind: 'cancelled' };
  if (parsed.data.event === 'ERROR') return { kind: 'failed' };
  if (
    parsed.data.event !== 'FINISH' &&
    parsed.data.event !== 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
  ) {
    return { kind: 'ignored' };
  }
  const assets = z
    .object({ phone_number_id: assetIdSchema, waba_id: assetIdSchema })
    .safeParse(parsed.data.data);
  if (!assets.success) return { kind: 'invalid-assets' };
  return {
    kind: 'finished',
    phoneNumberId: assets.data.phone_number_id,
    wabaId: assets.data.waba_id,
  };
}

export async function loadMetaSdk(
  session: EmbeddedSignupSession,
  metaWindow: MetaWindow = window,
): Promise<MetaSdk> {
  const existingSdk = metaWindow.FB;
  if (existingSdk !== undefined) {
    initialize(existingSdk, session);
    return existingSdk;
  }
  sdkLoadPromise ??= new Promise<MetaSdk>((resolve, reject) => {
    const document = metaWindow.document;
    const existingElement = document.getElementById(META_SDK_ID);
    const existingScript = isScriptElement(existingElement)
      ? existingElement
      : null;
    if (existingElement !== null && existingScript === null) {
      reject(new EmbeddedSignupClientError('META_SDK_LOAD_FAILED'));
      return;
    }
    const script = existingScript ?? document.createElement('script');
    const previousInit = metaWindow.fbAsyncInit;
    let finished = false;
    const restoreInit = (): void => {
      if (previousInit === undefined) delete metaWindow.fbAsyncInit;
      else metaWindow.fbAsyncInit = previousInit;
    };
    const fail = (): void => {
      if (finished) return;
      finished = true;
      if (script.parentNode !== null) script.parentNode.removeChild(script);
      restoreInit();
      sdkLoadPromise = null;
      reject(new EmbeddedSignupClientError('META_SDK_LOAD_FAILED'));
    };
    const finish = (): void => {
      if (finished) return;
      finished = true;
      previousInit?.();
      restoreInit();
      if (metaWindow.FB === undefined) {
        finished = false;
        fail();
        return;
      }
      resolve(metaWindow.FB);
    };
    metaWindow.fbAsyncInit = finish;
    script.addEventListener('error', fail, { once: true });
    script.addEventListener(
      'load',
      () => {
        if (metaWindow.FB !== undefined) finish();
      },
      { once: true },
    );
    if (existingScript === null) {
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.defer = true;
      script.id = META_SDK_ID;
      script.src = META_SDK_URL;
      document.head.append(script);
    }
  });
  const sdk = await sdkLoadPromise;
  initialize(sdk, session);
  return sdk;
}

export async function prepareEmbeddedSignup(
  session: EmbeddedSignupSession,
  options: {
    loadSdk?: (
      session: EmbeddedSignupSession,
      metaWindow: MetaWindow,
    ) => Promise<MetaSdk>;
    metaWindow?: MetaWindow;
  } = {},
): Promise<PreparedEmbeddedSignup> {
  if (isExpired(session)) {
    throw new EmbeddedSignupClientError('SESSION_EXPIRED');
  }
  const metaWindow = options.metaWindow ?? window;
  try {
    return {
      sdk: await (options.loadSdk ?? loadMetaSdk)(session, metaWindow),
      session,
    };
  } catch (error: unknown) {
    if (error instanceof EmbeddedSignupClientError) throw error;
    throw new EmbeddedSignupClientError('META_SDK_LOAD_FAILED');
  }
}

export function runEmbeddedSignup(
  prepared: PreparedEmbeddedSignup,
  options: {
    metaWindow?: MetaWindow;
    signal: AbortSignal;
  },
): Promise<{ code: string; phoneNumberId: string; wabaId: string }> {
  const { sdk, session } = prepared;
  const metaWindow = options.metaWindow ?? window;
  return new Promise((resolve, reject) => {
    let assets: { phoneNumberId: string; wabaId: string } | undefined;
    let code: string | undefined;
    let settled = false;
    const expiresIn = Math.max(
      0,
      new Date(session.expiresAt).getTime() - Date.now(),
    );
    const timeout = metaWindow.setTimeout(() => {
      finish(new EmbeddedSignupClientError('SESSION_EXPIRED'));
    }, expiresIn);

    const cleanup = (): void => {
      metaWindow.clearTimeout(timeout);
      metaWindow.removeEventListener('message', onMessage);
      options.signal.removeEventListener('abort', onAbort);
    };
    const finish = (
      error?: EmbeddedSignupClientError,
      result?: { code: string; phoneNumberId: string; wabaId: string },
    ): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error !== undefined) reject(error);
      else if (result !== undefined) resolve(result);
    };
    const resolveIfComplete = (): void => {
      if (code === undefined || assets === undefined) return;
      finish(undefined, { code, ...assets });
    };
    function onAbort(): void {
      finish(new EmbeddedSignupClientError('ATTEMPT_ABORTED'));
    }
    function onMessage(event: MessageEvent<unknown>): void {
      const result = parseEmbeddedSignupMessage(event.origin, event.data);
      if (result.kind === 'ignored') return;
      if (result.kind === 'cancelled') {
        finish(new EmbeddedSignupClientError('SIGNUP_CANCELLED'));
        return;
      }
      if (result.kind === 'failed') {
        finish(new EmbeddedSignupClientError('SIGNUP_FAILED'));
        return;
      }
      if (result.kind === 'invalid-assets') {
        finish(new EmbeddedSignupClientError('META_ASSETS_MISSING'));
        return;
      }
      assets = {
        phoneNumberId: result.phoneNumberId,
        wabaId: result.wabaId,
      };
      resolveIfComplete();
    }

    metaWindow.addEventListener('message', onMessage);
    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) {
      onAbort();
      return;
    }
    if (isExpired(session)) {
      finish(new EmbeddedSignupClientError('SESSION_EXPIRED'));
      return;
    }
    try {
      // This call must remain synchronous in the user's click stack so browsers
      // retain the user activation needed to open Meta's popup.
      sdk.login(
        (response) => {
          const responseCode = response.authResponse?.code;
          if (typeof responseCode !== 'string' || responseCode.length < 8) {
            finish(
              new EmbeddedSignupClientError(
                response.authResponse === undefined
                  ? 'SIGNUP_CANCELLED'
                  : 'OAUTH_CODE_MISSING',
              ),
            );
            return;
          }
          code = responseCode;
          resolveIfComplete();
        },
        {
          config_id: session.configId,
          extras: { setup: {} },
          override_default_response_type: true,
          response_type: 'code',
        },
      );
    } catch {
      finish(new EmbeddedSignupClientError('META_POPUP_BLOCKED'));
    }
  });
}

export function embeddedSignupErrorMessage(error: unknown): string | null {
  if (!(error instanceof EmbeddedSignupClientError)) return null;
  if (error.code === 'ATTEMPT_ABORTED') return '';
  if (error.code === 'META_SDK_LOAD_FAILED')
    return 'WhatsApp setup could not load. Check your connection and try again.';
  if (error.code === 'META_POPUP_BLOCKED')
    return 'The Meta setup window was blocked. Allow popups and try again.';
  if (error.code === 'SIGNUP_CANCELLED')
    return 'WhatsApp setup was cancelled. You can try again when ready.';
  if (error.code === 'SESSION_EXPIRED')
    return 'This WhatsApp setup attempt expired. Start again to continue.';
  if (error.code === 'META_ASSETS_MISSING')
    return 'Meta did not return the WhatsApp account and phone number. Start setup again.';
  if (error.code === 'OAUTH_CODE_MISSING')
    return 'Meta did not return an authorization code. Start setup again.';
  return 'Meta could not finish WhatsApp setup. Review the details there and try again.';
}

function initialize(sdk: MetaSdk, session: EmbeddedSignupSession): void {
  sdk.init({
    appId: session.appId,
    autoLogAppEvents: true,
    version: session.graphApiVersion,
    xfbml: true,
  });
}

export function isEmbeddedSignupSessionFresh(
  session: EmbeddedSignupSession,
  minimumRemainingMs = 15_000,
): boolean {
  return (
    new Date(session.expiresAt).getTime() - Date.now() > minimumRemainingMs
  );
}

function isExpired(session: EmbeddedSignupSession): boolean {
  return !isEmbeddedSignupSessionFresh(session, 0);
}

function isScriptElement(
  element: HTMLElement | null,
): element is HTMLScriptElement {
  return element?.tagName === 'SCRIPT';
}
