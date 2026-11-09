// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EmbeddedSignupSession } from '@clinic/contracts';

import {
  EmbeddedSignupClientError,
  parseEmbeddedSignupMessage,
  prepareEmbeddedSignup,
  runEmbeddedSignup,
  type MetaSdk,
} from './meta-embedded-signup';

const session: EmbeddedSignupSession = {
  appId: 'meta-app-id',
  configId: 'embedded-config-id',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  graphApiVersion: 'v26.0',
  state: 's'.repeat(43),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Meta Embedded Signup client', () => {
  it('ignores malformed, unrelated, and untrusted postMessage data', () => {
    expect(
      parseEmbeddedSignupMessage('https://evilfacebook.com', finishEvent()),
    ).toEqual({ kind: 'ignored' });
    expect(
      parseEmbeddedSignupMessage('https://www.facebook.com', '{broken'),
    ).toEqual({ kind: 'ignored' });
    expect(
      parseEmbeddedSignupMessage(
        'https://www.facebook.com',
        JSON.stringify({ event: 'FINISH', type: 'OTHER' }),
      ),
    ).toEqual({ kind: 'ignored' });
  });

  it('extracts validated WABA and phone IDs from a trusted FINISH event', () => {
    expect(
      parseEmbeddedSignupMessage('https://www.facebook.com', finishEvent()),
    ).toEqual({
      kind: 'finished',
      phoneNumberId: '106540352242922',
      wabaId: '524126980791429',
    });
    expect(
      parseEmbeddedSignupMessage(
        'https://www.facebook.com',
        finishEvent({ phone_number_id: 'not-an-id' }),
      ),
    ).toEqual({ kind: 'invalid-assets' });
  });

  it('invokes FB.login synchronously and waits for both code and assets', async () => {
    let loginCallback:
      ((response: { authResponse?: { code?: unknown } }) => void) | undefined;
    const login = vi.fn(
      (
        callback: Parameters<MetaSdk['login']>[0],
        options: Parameters<MetaSdk['login']>[1],
      ) => {
        loginCallback = callback;
        expect(options).toEqual({
          config_id: session.configId,
          extras: { setup: {} },
          override_default_response_type: true,
          response_type: 'code',
        });
      },
    );
    const sdk: MetaSdk = {
      init: vi.fn(),
      login,
    };
    const controller = new AbortController();
    let settled = false;
    const resultPromise = runEmbeddedSignup(
      { sdk, session },
      {
        metaWindow: window,
        signal: controller.signal,
      },
    ).finally(() => {
      settled = true;
    });
    expect(login).toHaveBeenCalledOnce();
    expect(loginCallback).toBeTypeOf('function');
    loginCallback?.({ authResponse: { code: 'short-lived-code' } });
    await Promise.resolve();
    expect(settled).toBe(false);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: finishEvent(),
        origin: 'https://www.facebook.com',
      }),
    );
    await expect(resultPromise).resolves.toEqual({
      code: 'short-lived-code',
      phoneNumberId: '106540352242922',
      wabaId: '524126980791429',
    });
  });

  it('handles cancellation and removes the attempt listener', async () => {
    const removeListener = vi.spyOn(window, 'removeEventListener');
    const sdk: MetaSdk = { init: vi.fn(), login: vi.fn() };
    const resultPromise = runEmbeddedSignup(
      { sdk, session },
      {
        metaWindow: window,
        signal: new AbortController().signal,
      },
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          data: { current_step: 'PHONE_NUMBER_SETUP' },
          event: 'CANCEL',
          type: 'WA_EMBEDDED_SIGNUP',
        }),
        origin: 'https://www.facebook.com',
      }),
    );
    await expect(resultPromise).rejects.toMatchObject({
      code: 'SIGNUP_CANCELLED',
    });
    expect(removeListener).toHaveBeenCalledWith(
      'message',
      expect.any(Function),
    );
  });

  it('aborts cleanly when the component or selected clinic changes', async () => {
    const controller = new AbortController();
    const resultPromise = runEmbeddedSignup(
      {
        sdk: { init: vi.fn(), login: vi.fn() },
        session,
      },
      {
        metaWindow: window,
        signal: controller.signal,
      },
    );
    controller.abort();
    await expect(resultPromise).rejects.toEqual(
      new EmbeddedSignupClientError('ATTEMPT_ABORTED'),
    );
  });

  it('prepares the SDK before launch and rejects an expired session', async () => {
    const sdk: MetaSdk = { init: vi.fn(), login: vi.fn() };
    const loadSdk = vi.fn().mockResolvedValue(sdk);
    await expect(
      prepareEmbeddedSignup(session, { loadSdk, metaWindow: window }),
    ).resolves.toEqual({ sdk, session });
    expect(loadSdk).toHaveBeenCalledOnce();

    await expect(
      prepareEmbeddedSignup(
        { ...session, expiresAt: new Date(Date.now() - 1).toISOString() },
        { loadSdk, metaWindow: window },
      ),
    ).rejects.toEqual(new EmbeddedSignupClientError('SESSION_EXPIRED'));
    expect(loadSdk).toHaveBeenCalledOnce();
  });
});

function finishEvent(
  overrides: Partial<{ phone_number_id: string; waba_id: string }> = {},
): string {
  return JSON.stringify({
    data: {
      phone_number_id: '106540352242922',
      waba_id: '524126980791429',
      ...overrides,
    },
    event: 'FINISH',
    type: 'WA_EMBEDDED_SIGNUP',
  });
}
