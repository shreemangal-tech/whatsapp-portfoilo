import type { Auth } from 'firebase-admin/auth';
import { firebaseUidSchema } from './identity-record.js';

export interface FirebaseIdentityProvider {
  ensure(uid: string): Promise<void>;
}
function hasCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}
export class FirebaseUidIdentityProvider implements FirebaseIdentityProvider {
  constructor(private readonly auth: Auth) {}
  async ensure(rawUid: string): Promise<void> {
    const uid = firebaseUidSchema.parse(rawUid);
    let identity;
    try {
      identity = await this.auth.getUser(uid);
    } catch (error: unknown) {
      if (!hasCode(error, 'auth/user-not-found')) throw error;
      try {
        identity = await this.auth.createUser({ uid });
      } catch (createError: unknown) {
        if (!hasCode(createError, 'auth/uid-already-exists')) throw createError;
        identity = await this.auth.getUser(uid);
      }
    }
    if (identity.uid !== uid || identity.disabled)
      throw new Error('IDENTITY_UNAVAILABLE');
  }
}
