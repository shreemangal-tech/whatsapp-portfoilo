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

describe('explicit AI provider configuration', () => {
  const worker = {
    AUTH_SECRET: 'x'.repeat(32),
    DATABASE_URL: 'postgresql://db/app',
    REDIS_URL: 'redis://redis:6379',
    TOKEN_ENCRYPTION_KEY: 'private-value',
  };
  const groq = {
    ...worker,
    AI_PROVIDER: 'groq',
    GROQ_API_KEY: 'fixture-key',
    GROQ_MODEL: 'openai/gpt-oss-120b',
    GROQ_ANALYZER_MODEL: 'openai/gpt-oss-120b',
    GROQ_VERIFIER_MODEL: 'openai/gpt-oss-20b',
    GROQ_ZDR_CONFIRMED: 'true',
    GROQ_FREE_TIER_CONFIRMED: 'true',
  };

  it('keeps legacy installations valid without Groq settings', () => {
    expect(() => parseRuntimeConfig('WORKER', worker)).not.toThrow();
  });
  it('validates native RapidRouter without accepting arbitrary endpoints or missing privacy attestations', () => {
    const rapid = {
      ...worker,
      AI_PROVIDER: 'rapidrouter',
      RAPIDROUTER_API_KEY: 'synthetic-key',
      RAPIDROUTER_MODEL: 'openai/gpt-oss-120b',
      RAPIDROUTER_BASE_URL: 'https://rapidrouter.ai/api/v1',
      RAPIDROUTER_ZDR_CONFIRMED: 'true',
      RAPIDROUTER_TRAINING_DISABLED_CONFIRMED: 'true',
      RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED: 'true',
    };
    expect(() => parseRuntimeConfig('WORKER', rapid)).not.toThrow();
    expect(() =>
      parseRuntimeConfig('WORKER', { ...rapid, RAPIDROUTER_API_KEY: '' }),
    ).toThrow('API key');
    expect(() =>
      parseRuntimeConfig('WORKER', {
        ...rapid,
        RAPIDROUTER_BASE_URL: 'https://other.invalid',
      }),
    ).toThrow('official endpoint');
    for (const name of [
      'RAPIDROUTER_ZDR_CONFIRMED',
      'RAPIDROUTER_TRAINING_DISABLED_CONFIRMED',
      'RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED',
    ])
      expect(() =>
        parseRuntimeConfig('WORKER', { ...rapid, [name]: 'false' }),
      ).toThrow('confirmed ZDR');
  });

  it('requires explicit Groq credentials, models and policy attestations', () => {
    expect(() => parseRuntimeConfig('WORKER', groq)).not.toThrow();
    expect(() =>
      parseRuntimeConfig('WORKER', { ...groq, GROQ_ZDR_CONFIRMED: 'false' }),
    ).toThrow('operator-confirmed ZDR');
    expect(() =>
      parseRuntimeConfig('WORKER', {
        ...groq,
        GROQ_FREE_TIER_CONFIRMED: 'false',
      }),
    ).toThrow('Free tier');
    expect(() =>
      parseRuntimeConfig('WORKER', { ...groq, GROQ_VERIFIER_MODEL: '' }),
    ).toThrow('analyzer and verifier');
    expect(() =>
      parseRuntimeConfig('WORKER', { ...groq, AI_PROVIDER: 'typo' }),
    ).toThrow('AI_PROVIDER');
  });
});
