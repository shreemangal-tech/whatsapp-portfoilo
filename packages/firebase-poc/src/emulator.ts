import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export const projectId = 'demo-clinic-firebase-poc';

// This spike deliberately cannot use ADC or a live Firebase project.
export function assertEmulatorEnvironment(env: NodeJS.ProcessEnv): void {
  for (const key of [
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
  ]) {
    if (!/^127\.0\.0\.1:\d+$/.test(env[key] ?? '')) {
      throw new Error('POC_EMULATOR_REQUIRED');
    }
  }
  if (env.GCLOUD_PROJECT !== undefined && env.GCLOUD_PROJECT !== projectId) {
    throw new Error('POC_PROJECT_REJECTED');
  }
}

export function emulatorServices() {
  assertEmulatorEnvironment(process.env);
  const app = initializeApp({ projectId }, `poc-${crypto.randomUUID()}`);
  return { app, auth: getAuth(app), db: getFirestore(app) };
}
