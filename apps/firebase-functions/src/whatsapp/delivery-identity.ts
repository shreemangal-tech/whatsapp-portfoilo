import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { createPatientSchema } from '@clinic/contracts';
import { scopedMessageKey } from './message-records.js';
import type { OutboundJob } from './outbound-records.js';

export const deliveryIdentitySchema = z.object({
  clinicId: z.uuid(),
  messageId: z.uuid(),
  conversationId: z.uuid(),
  connectionId: z.uuid(),
  connectionRevision: z.uuid(),
  providerAppId: z.string().regex(/^\d{1,32}$/),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
  peerE164: createPatientSchema.shape.whatsappE164,
});
export type DeliveryIdentity = z.infer<typeof deliveryIdentitySchema>;
export const deliveryRouteSchema = deliveryIdentitySchema.extend({
  providerMessageId: z.string().min(1).max(1024),
  conflicted: z.boolean().default(false),
  recoveryPending: z.boolean().default(false),
  recoveryRevision: z.uuid().nullable().default(null),
  nextRecoveryAt: z.iso.datetime().default('1970-01-01T00:00:00.000Z'),
  recoveryLeaseId: z.uuid().nullable().default(null),
  recoveryLeaseUntil: z.iso.datetime().nullable().default(null),
});
export const deliveryRouteKey = (
  appId: string,
  phone: string,
  providerId: string,
) => scopedMessageKey('META', appId, phone, providerId);
export const deliveryIdentityFromJob = (job: OutboundJob): DeliveryIdentity =>
  deliveryIdentitySchema.parse({ ...job, messageId: job.id });
export const sameDeliveryIdentity = (
  a: DeliveryIdentity,
  b: DeliveryIdentity,
) =>
  Object.keys(deliveryIdentitySchema.shape).every(
    (key) =>
      a[key as keyof DeliveryIdentity] === b[key as keyof DeliveryIdentity],
  );

/** Immutable ownership. Only a captured transport fact may quarantine a collision. */
export async function prepareDeliveryRoute(
  db: Firestore,
  tx: ConditionalTransaction,
  identity: DeliveryIdentity,
  providerMessageId: string,
  at = new Date().toISOString(),
) {
  const ref = db.doc(
    'whatsappDeliveryRoutes/' +
      deliveryRouteKey(
        identity.providerAppId,
        identity.phoneNumberId,
        providerMessageId,
      ),
  );
  const doc = await tx.get(ref);
  const before = doc.exists ? deliveryRouteSchema.parse(doc.data()) : null;
  const conflict =
    before !== null &&
    (before.conflicted ||
      before.providerMessageId !== providerMessageId ||
      !sameDeliveryIdentity(before, identity));
  return {
    conflict,
    apply: () => {
      if (!before)
        tx.create(
          ref,
          deliveryRouteSchema.parse({
            ...identity,
            providerMessageId,
            conflicted: false,
            recoveryPending: true,
            recoveryRevision: randomUUID(),
            nextRecoveryAt: at,
          }),
        );
      else if (conflict && !before.conflicted)
        tx.update(ref, {
          conflicted: true,
          recoveryPending: false,
          recoveryLeaseId: null,
          recoveryLeaseUntil: null,
        });
    },
  };
}
