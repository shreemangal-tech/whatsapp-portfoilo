import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, URL } from 'node:url';
import { spawn } from 'node:child_process';
import process from 'node:process';

// Supply only an ephemeral local encryption key; never enable a live provider.
for (const key of [
  'META_APP_SECRET',
  'WHATSAPP_GRAPH_API_VERSION',
  'WHATSAPP_REQUEST_TIMEOUT_MS',
  'FIREBASE_META_WEBHOOK_APP_ID',
  'FIREBASE_META_WEBHOOK_APP_SECRET',
  'FIREBASE_META_WEBHOOK_VERIFY_TOKEN',
])
  if (process.env[key] !== undefined)
    throw new Error('LIVE_PROVIDER_CONFIG_FORBIDDEN_IN_RUNTIME_SMOKE');
const require = createRequire(
  new URL('../../../packages/firebase-poc/package.json', import.meta.url),
);
const cli = require.resolve('firebase-tools/lib/bin/firebase.js');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const child = spawn(
  process.execPath,
  [
    cli,
    'emulators:exec',
    '--project',
    'demo-clinic-firebase-backend',
    '--config',
    'apps/firebase-functions/firebase.json',
    '--only',
    'firestore,auth,functions',
    'pnpm --filter @clinic/firebase-functions exec node scripts/runtime-smoke.mjs',
  ],
  {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      FIREBASE_WHATSAPP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      FIREBASE_WORKFLOW_SIGNING_KEY: randomBytes(32).toString('hex'),
      FIREBASE_PATIENT_PORTAL_BASE_URL: 'http://localhost:3000',
      FIREBASE_PORTAL_OTP_PEPPER: randomBytes(32).toString('base64url'),
      FIREBASE_PORTAL_OTP_TEMPLATE_NAME: 'synthetic_runtime_verification',
      FIREBASE_PORTAL_OTP_TEMPLATE_LANGUAGE: 'en_US',
      FIREBASE_WHATSAPP_ENCRYPTION_KEY_VERSION: '1',
      FIREBASE_WHATSAPP_ENCRYPTION_KEYS_JSON: '{}',
      METRICS_BEARER_TOKEN: randomBytes(32).toString('hex'),
      FIREBASE_META_WEBHOOK_APP_ID: randomBytes(8).readBigUInt64BE().toString(),
      FIREBASE_META_WEBHOOK_APP_SECRET: randomBytes(32).toString('hex'),
      FIREBASE_META_WEBHOOK_VERIFY_TOKEN: randomBytes(32).toString('base64url'),
    },
  },
);
const code = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', (status) => resolve(status ?? 1));
});
process.exitCode = code;
