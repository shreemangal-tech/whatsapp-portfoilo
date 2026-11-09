import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  firebaseBackendConfig,
  firebaseMailConfiguration,
} from '../src/config.js';
import { createFirebaseApplication } from '../src/app.js';
import { FirebaseAccessService } from '../src/identity/access.service.js';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

describe('Firebase foundation configuration', () => {
  it('requires complete cloud email configuration and cannot use a live email provider from demo emulators', () => {
    expect(firebaseMailConfiguration({}, 'emulator')).toBeNull();
    expect(firebaseMailConfiguration({}, 'production')).toBeNull();
    expect(() =>
      firebaseMailConfiguration({ MAIL_API_KEY: 'synthetic' }, 'staging'),
    ).toThrow('MAIL_CONFIGURATION_INCOMPLETE');
    const complete = {
      FIREBASE_MAIL_ENCRYPTION_KEY: 'a'.repeat(64),
      MAIL_API_KEY: 'synthetic',
      MAIL_FROM: 'test@example.invalid',
      ADMIN_BASE_URL: 'https://example.invalid',
    };
    expect(() => firebaseMailConfiguration(complete, 'emulator')).toThrow(
      'LIVE_MAIL_DISABLED_IN_EMULATOR',
    );
    expect(firebaseMailConfiguration(complete, 'staging')).toMatchObject({
      from: complete.MAIL_FROM,
      adminUrl: complete.ADMIN_BASE_URL,
    });
  });
  it('rejects missing configuration and cloud fallthrough from emulator', () => {
    expect(() => firebaseBackendConfig({})).toThrow();
    expect(() =>
      firebaseBackendConfig({
        GCLOUD_PROJECT: 'real-project',
        FUNCTIONS_EMULATOR: 'true',
      }),
    ).toThrow();
    expect(() =>
      firebaseBackendConfig({
        GCLOUD_PROJECT: 'real-project',
        FIREBASE_ENVIRONMENT: 'production',
        FIREBASE_WEB_API_KEY: 'test-key',
        FIREBASE_ALLOWED_ORIGINS: 'https://example.invalid',
      }),
    ).toThrow('FIREBASE_CLOUD_CONFIGURATION_NOT_APPROVED');
    expect(
      firebaseBackendConfig({
        GCLOUD_PROJECT: 'demo-clinic-firebase-backend',
        FUNCTIONS_EMULATOR: 'true',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8280',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9299',
      }).mode,
    ).toBe('emulator');
  });
  it('health returns no internal exception/secret and auth rejects missing identity', async () => {
    // Authenticate rejects absent tokens before touching these uninitialized SDK instances.
    const app = createFirebaseApplication({
      sessions: new AuthSessionService({} as Firestore, {
        issue: () => Promise.resolve('unused'),
      }),
      rateLimiter: new AuthRateLimiter({} as Firestore),
      allowedOrigins: ['http://localhost:3000'],
      secureCookies: false,
      access: new FirebaseAccessService({} as Auth, {} as Firestore),
      readiness: () => Promise.reject(new Error('private-credential-value')),
    });
    expect((await request(app).get('/health/live')).status).toBe(200);
    const failure = await request(app).get('/health/ready');
    expect(failure.status).toBe(503);
    expect(failure.text).not.toContain('private-credential-value');
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
  });
});
