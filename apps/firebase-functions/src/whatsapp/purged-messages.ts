import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { scopedMessageKey } from './message-records.js';
import { connectionInconsistent } from './connection-records.js';

export const purgedTransportSchema = z.object({
  clinicId: z.uuid(),
  providerAppId: z.string().regex(/^\d{1,32}$/),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
  kind: z.enum(['provider', 'message']),
  value: z.string().min(1),
  messageId: z.uuid().nullable(),
  jobId: z.uuid(),
  createdAt: z.iso.datetime(),
});
export const purgedTransportKey = (
  app: string,
  phone: string,
  kind: 'provider' | 'message',
  value: string,
) => scopedMessageKey('PURGED', app, phone, kind, value);
export const purgingContactKey = (cid: string, peer: string) =>
  scopedMessageKey('PURGING_CONTACT', cid, peer);
export const purgingContactSchema = z.object({
  clinicId: z.uuid(),
  patientId: z.uuid(),
  jobId: z.uuid(),
});
export async function preparePurgedTransport(
  db: Firestore,
  tx: ConditionalTransaction,
  input: z.infer<typeof purgedTransportSchema>,
) {
  const value = purgedTransportSchema.parse(input);
  const ref = db.doc(
    'whatsappPurgedMessages/' +
      purgedTransportKey(
        value.providerAppId,
        value.phoneNumberId,
        value.kind,
        value.value,
      ),
  );
  const doc = await tx.get(ref);
  if (doc.exists) {
    const before = purgedTransportSchema.safeParse(doc.data());
    if (
      !before.success ||
      before.data.clinicId !== value.clinicId ||
      before.data.providerAppId !== value.providerAppId ||
      before.data.phoneNumberId !== value.phoneNumberId ||
      before.data.kind !== value.kind ||
      before.data.value !== value.value ||
      (before.data.messageId !== null &&
        value.messageId !== null &&
        before.data.messageId !== value.messageId)
    )
      throw connectionInconsistent();
    return () => undefined;
  }
  return () => {
    tx.create(ref, value);
  };
}
