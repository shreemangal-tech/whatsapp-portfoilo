import { z } from 'zod';
const configSchema = z.object({
  projectId: z.string().regex(/^[a-z][a-z0-9-]{4,62}$/),
  region: z.string().regex(/^[a-z]+-[a-z]+\d$/),
  mode: z.enum(['emulator', 'staging', 'production']),
  webApiKey: z.string().min(1),
  allowedOrigins: z.array(z.url()).min(1),
});
export type FirebaseBackendConfig = z.infer<typeof configSchema>;
export function firebaseMailConfiguration(
  env: NodeJS.ProcessEnv,
  mode: FirebaseBackendConfig['mode'],
) {
  const {
    FIREBASE_MAIL_ENCRYPTION_KEY: encryptionKey,
    MAIL_API_KEY: apiKey,
    MAIL_FROM: from,
    ADMIN_BASE_URL: adminUrl,
  } = env;
  if (![encryptionKey, apiKey, from, adminUrl].some(Boolean)) return null;
  if (mode === 'emulator') throw new Error('LIVE_MAIL_DISABLED_IN_EMULATOR');
  if (!encryptionKey || !apiKey || !from || !adminUrl)
    throw new Error('MAIL_CONFIGURATION_INCOMPLETE');
  return { encryptionKey, apiKey, from, adminUrl };
}
export function firebaseBackendConfig(
  env: NodeJS.ProcessEnv,
): FirebaseBackendConfig {
  const config = configSchema.parse({
    projectId: env.FIREBASE_PROJECT_ID ?? env.GCLOUD_PROJECT,
    region: env.FIREBASE_REGION ?? 'asia-south1',
    mode:
      env.FUNCTIONS_EMULATOR === 'true' ? 'emulator' : env.FIREBASE_ENVIRONMENT,
    webApiKey:
      env.FIREBASE_WEB_API_KEY ??
      (env.FUNCTIONS_EMULATOR === 'true' ? 'demo-key' : undefined),
    allowedOrigins: (
      env.FIREBASE_ALLOWED_ORIGINS ??
      (env.FUNCTIONS_EMULATOR === 'true' ? 'http://localhost:3000' : '')
    )
      .split(',')
      .filter(Boolean),
  });
  if (config.mode === 'emulator') {
    if (
      !config.projectId.startsWith('demo-') ||
      !/^127\.0\.0\.1:\d+$/.test(env.FIRESTORE_EMULATOR_HOST ?? '') ||
      !/^127\.0\.0\.1:\d+$/.test(env.FIREBASE_AUTH_EMULATOR_HOST ?? '')
    ) {
      throw new Error('FIREBASE_EMULATOR_CONFIGURATION_REQUIRED');
    }
  } else if (
    env.ALLOW_CLOUD_FIREBASE !== 'true' ||
    config.projectId.startsWith('demo-') ||
    env.FIRESTORE_EMULATOR_HOST !== undefined ||
    env.FIREBASE_AUTH_EMULATOR_HOST !== undefined
  ) {
    throw new Error('FIREBASE_CLOUD_CONFIGURATION_NOT_APPROVED');
  }
  for (const value of config.allowedOrigins) {
    const origin = new URL(value);
    if (
      origin.origin !== value ||
      origin.username ||
      origin.password ||
      (config.mode !== 'emulator' && origin.protocol !== 'https:')
    )
      throw new Error('FIREBASE_ALLOWED_ORIGIN_INVALID');
  }
  return config;
}
