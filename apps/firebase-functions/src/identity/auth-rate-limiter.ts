import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { BackendError } from '../errors.js';

export class AuthRateLimiter {
  constructor(
    private readonly db: Firestore,
    private readonly now = () => Date.now(),
  ) {}
  async consume(route: string, address: string, limit = 5): Promise<void> {
    const bucket = Math.floor(this.now() / 60_000);
    const key = createHash('sha256')
      .update(JSON.stringify([route, address, bucket]))
      .digest('hex');
    await conditionalTransaction(this.db, async (tx) => {
      const ref = this.db.doc(`authRateLimits/${key}`);
      const snapshot = await tx.get(ref);
      const count: unknown = snapshot.data()?.count;
      if (
        snapshot.exists &&
        (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      )
        throw new BackendError(
          503,
          'AUTH_PROVIDER_UNAVAILABLE',
          'Authentication is temporarily unavailable.',
        );
      const used = typeof count === 'number' ? count : 0;
      if (used >= limit)
        throw new BackendError(
          429,
          'RATE_LIMITED',
          'Too many requests. Try again later.',
        );
      tx.set(ref, {
        count: used + 1,
        expiresAt: new Date((bucket + 2) * 60_000),
      });
    });
  }
}
