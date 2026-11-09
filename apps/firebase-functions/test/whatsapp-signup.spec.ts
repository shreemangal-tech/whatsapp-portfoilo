import { describe, expect, it } from 'vitest';
import {
  firebaseEmbeddedSignupConfig,
  signupConfigHash,
} from '../src/whatsapp/signup-records.js';
const env = {
  META_APP_ID: '123456',
  META_EMBEDDED_SIGNUP_CONFIG_ID: '987654',
  META_EMBEDDED_SIGNUP_REDIRECT_URI: 'https://example.invalid/provider',
  META_APP_SECRET: 'synthetic-app-secret',
  WHATSAPP_GRAPH_API_VERSION: 'v23.0',
};
describe('native Embedded Signup configuration', () => {
  it('is optional independently of ordinary provider configuration', () => {
    expect(firebaseEmbeddedSignupConfig({})).toBeNull();
    expect(
      firebaseEmbeddedSignupConfig({ META_APP_SECRET: env.META_APP_SECRET }),
    ).toBeNull();
  });
  it('requires complete explicit settings and a safe HTTPS redirect without echoing secrets', () => {
    expect(firebaseEmbeddedSignupConfig(env)).toMatchObject({
      appId: env.META_APP_ID,
    });
    for (const patch of [
      { META_APP_SECRET: undefined },
      { WHATSAPP_GRAPH_API_VERSION: undefined },
      { META_APP_ID: 'invalid' },
      { META_EMBEDDED_SIGNUP_REDIRECT_URI: 'http://example.invalid' },
      {
        META_EMBEDDED_SIGNUP_REDIRECT_URI:
          'https://user:password@example.invalid',
      },
      {
        META_EMBEDDED_SIGNUP_REDIRECT_URI: 'https://example.invalid/#fragment',
      },
    ])
      expect(() => firebaseEmbeddedSignupConfig({ ...env, ...patch })).toThrow(
        'EMBEDDED_SIGNUP_CONFIGURATION_INVALID',
      );
  });
  it('binds pending approval to the complete provider configuration, including secret rotation', () => {
    const config = firebaseEmbeddedSignupConfig(env);
    if (!config) throw new Error('Missing synthetic config');
    expect(signupConfigHash(config)).not.toContain(env.META_APP_SECRET);
    expect(
      signupConfigHash({
        ...config,
        appSecret: 'replacement-synthetic-secret',
      }),
    ).not.toBe(signupConfigHash(config));
  });
});
