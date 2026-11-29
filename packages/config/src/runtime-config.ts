export type RuntimeRole = 'ADMIN' | 'API' | 'MIGRATION' | 'WORKER';

export interface RuntimeConfig {
  role: RuntimeRole;
  values: Readonly<Record<string, string>>;
}

const requiredByRole: Record<RuntimeRole, readonly string[]> = {
  ADMIN: ['NEXT_PUBLIC_API_BASE_URL'],
  API: [
    'ADMIN_BASE_URL',
    'AUTH_SECRET',
    'DATABASE_URL',
    'REDIS_URL',
    'TOKEN_ENCRYPTION_KEY',
  ],
  MIGRATION: ['DATABASE_URL'],
  WORKER: ['AUTH_SECRET', 'DATABASE_URL', 'REDIS_URL', 'TOKEN_ENCRYPTION_KEY'],
};

export function parseRuntimeConfig(
  role: RuntimeRole,
  environment: NodeJS.ProcessEnv,
): RuntimeConfig {
  const required = [
    ...requiredByRole[role],
    ...(role === 'API' && environment.NODE_ENV === 'production'
      ? ['MAIL_API_KEY', 'MAIL_FROM', 'MAIL_PROVIDER']
      : []),
  ];
  const missing = required.filter((name) => environment[name]?.trim() === '');
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}`,
    );
  }
  const values: Record<string, string> = {};
  for (const name of required) {
    const value = environment[name];
    if (value === undefined) {
      throw new Error(`Missing required environment variables: ${name}`);
    }
    values[name] = value;
  }
  validateUrl(values.DATABASE_URL, 'DATABASE_URL', [
    'postgres:',
    'postgresql:',
  ]);
  validateUrl(values.REDIS_URL, 'REDIS_URL', ['redis:', 'rediss:']);
  validateUrl(values.ADMIN_BASE_URL, 'ADMIN_BASE_URL', ['http:', 'https:']);
  validateUrl(values.NEXT_PUBLIC_API_BASE_URL, 'NEXT_PUBLIC_API_BASE_URL', [
    'http:',
    'https:',
  ]);
  if (values.AUTH_SECRET !== undefined && values.AUTH_SECRET.length < 32) {
    throw new Error('AUTH_SECRET must contain at least 32 characters.');
  }
  if (
    environment.MAIL_PROVIDER !== undefined &&
    environment.MAIL_PROVIDER !== '' &&
    environment.MAIL_PROVIDER !== 'resend'
  ) {
    throw new Error('MAIL_PROVIDER must be resend.');
  }
  if (role === 'API' || role === 'WORKER') {
    const configuredProvider = environment.AI_PROVIDER?.trim();
    const provider = configuredProvider?.length
      ? configuredProvider
      : 'openrouter';
    if (
      provider !== 'openrouter' &&
      provider !== 'groq' &&
      provider !== 'rapidrouter'
    )
      throw new Error('AI_PROVIDER must be openrouter, groq or rapidrouter.');
    if (provider === 'rapidrouter') {
      if (
        !environment.RAPIDROUTER_API_KEY?.trim() ||
        environment.RAPIDROUTER_MODEL !== 'openai/gpt-oss-120b'
      )
        throw new Error(
          'RapidRouter requires its API key and supported GPT-OSS model.',
        );
      if (
        environment.RAPIDROUTER_BASE_URL &&
        environment.RAPIDROUTER_BASE_URL !== 'https://rapidrouter.ai/api/v1'
      )
        throw new Error('RapidRouter base URL must use the official endpoint.');
      if (
        [
          'RAPIDROUTER_ZDR_CONFIRMED',
          'RAPIDROUTER_TRAINING_DISABLED_CONFIRMED',
          'RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED',
        ].some((name) => environment[name] !== 'true')
      )
        throw new Error(
          'RapidRouter requires confirmed ZDR, training disabled and capture disabled.',
        );
    }
    if (provider === 'groq') {
      const names = [
        'GROQ_API_KEY',
        'GROQ_MODEL',
        'GROQ_ANALYZER_MODEL',
        'GROQ_VERIFIER_MODEL',
      ];
      if (names.some((name) => !environment[name]?.trim()))
        throw new Error('Groq requires API key, model, analyzer and verifier.');
      if (
        environment.GROQ_ZDR_CONFIRMED !== 'true' ||
        environment.GROQ_FREE_TIER_CONFIRMED !== 'true'
      )
        throw new Error('Groq requires operator-confirmed ZDR and Free tier.');
    }
  }
  return { role, values };
}

function validateUrl(
  value: string | undefined,
  name: string,
  protocols: readonly string[],
): void {
  if (value === undefined) return;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL.`);
  }
  if (!protocols.includes(parsed.protocol)) {
    throw new Error(`${name} uses an unsupported protocol.`);
  }
}
