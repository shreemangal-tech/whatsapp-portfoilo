import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { docPath, idSchema, key, transact } from './shared.js';

/** Isolated intent/replay proof; does not replace existing OTP/CSRF/session security. */
export async function consumeIntent(
  db: Firestore,
  clinicId: string,
  sessionId: string,
  intentId: string,
  idempotencyKey: string,
  digest: string,
  now: number,
): Promise<string> {
  const resultRef = db.doc(
    docPath(clinicId, 'portalResults', key([sessionId, idempotencyKey])),
  );
  const ref = db.doc(docPath(clinicId, 'portalIntents', intentId));
  return transact(db, async (tx) => {
    const [result, intent] = await tx.getAll(resultRef, ref);
    const data = z
      .object({
        sessionId: idSchema,
        expiresAt: z.number().int(),
        used: z.boolean(),
      })
      .parse(intent?.data());
    if (data.sessionId !== sessionId) throw new Error('PORTAL_FORBIDDEN');
    if (result?.exists === true) {
      const replay = z
        .object({ digest: z.string(), result: z.string() })
        .parse(result.data());
      if (replay.digest !== digest) throw new Error('PORTAL_REPLAY_CONFLICT');
      return replay.result;
    }
    if (data.used || data.expiresAt <= now)
      throw new Error('PORTAL_INTENT_UNAVAILABLE');
    tx.update(ref, { used: true });
    tx.create(resultRef, { digest, result: intentId });
    tx.create(
      db.doc(docPath(clinicId, 'events', key([intentId, 'consumed']))),
      { type: 'INTENT_CONSUMED' },
    );
    return intentId;
  });
}
