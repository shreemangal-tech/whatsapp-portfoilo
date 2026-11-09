import { describe, expect, it } from 'vitest';

import { parseRuntimeConfig } from './runtime-config.js';

describe('role-aware runtime configuration', () => {
  it('validates API configuration without exposing values', () => {
    expect(() => parseRuntimeConfig('API', {})).toThrow('ADMIN_BASE_URL');
    expect(() =>
      parseRuntimeConfig('API', {
        ADMIN_BASE_URL: 'https://admin.example.test',
        AUTH_SECRET: 'x'.repeat(32),
        DATABASE_URL: 'postgresql://user:secret@db/app',
        MAIL_API_KEY: 'test-mail-key',
        MAIL_FROM: 'Clinic Platform <noreply@example.test>',
        MAIL_PROVIDER: 'resend',
        REDIS_URL: 'redis://redis:6379',
        TOKEN_ENCRYPTION_KEY: 'private-value',
      }),
    ).not.toThrow();
  });

  it('rejects unsupported Redis protocols by variable name only', () => {
    expect(() =>
      parseRuntimeConfig('WORKER', {
        AUTH_SECRET: 'x'.repeat(32),
        DATABASE_URL: 'postgresql://db/app',
        REDIS_URL: 'http://redis.example.test',
        TOKEN_ENCRYPTION_KEY: 'private-value',
      }),
    ).toThrow('REDIS_URL uses an unsupported protocol');
  });

  it('requires transactional email credentials for the production API', () => {
    expect(() =>
      parseRuntimeConfig('API', {
        ADMIN_BASE_URL: 'https://admin.example.test',
        AUTH_SECRET: 'x'.repeat(32),
        DATABASE_URL: 'postgresql://db/app',
        NODE_ENV: 'production',
        REDIS_URL: 'redis://redis:6379',
        TOKEN_ENCRYPTION_KEY: 'private-value',
      }),
    ).toThrow('MAIL_API_KEY');
  });
});
