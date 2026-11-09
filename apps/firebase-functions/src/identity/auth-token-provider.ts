import type { Auth } from 'firebase-admin/auth';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { firebaseUidSchema } from './identity-record.js';

export interface AuthTokenProvider {
  issue(uid: string, sessionId: string): Promise<string>;
}
export class FirebaseAuthTokenProvider implements AuthTokenProvider {
  private readonly endpoint: string;
  constructor(
    private readonly auth: Auth,
    webApiKey: string,
    emulatorHost?: string,
  ) {
    if (emulatorHost !== undefined && !/^127\.0\.0\.1:\d+$/.test(emulatorHost))
      throw new Error('AUTH_EMULATOR_HOST_INVALID');
    this.endpoint =
      emulatorHost === undefined
        ? `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(webApiKey)}`
        : `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(webApiKey)}`;
    if (!webApiKey) throw new Error('FIREBASE_WEB_API_KEY_REQUIRED');
  }
  async issue(uid: string, sessionId: string): Promise<string> {
    try {
      const identity = await this.auth.getUser(firebaseUidSchema.parse(uid));
      if (identity.disabled)
        throw new BackendError(
          401,
          'AUTHENTICATION_FAILED',
          'Authentication credentials are invalid.',
        );
      const custom = await this.auth.createCustomToken(uid, {
        appSessionId: z.uuid().parse(sessionId),
      });
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: custom, returnSecureToken: true }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error('FIREBASE_TOKEN_EXCHANGE_FAILED');
      const result = z
        .object({ idToken: z.string().min(1) })
        .parse(await response.json());
      return result.idToken;
    } catch (error: unknown) {
      if (error instanceof BackendError) throw error;
      throw new BackendError(
        503,
        'AUTH_PROVIDER_UNAVAILABLE',
        'Authentication is temporarily unavailable.',
      );
    }
  }
}
