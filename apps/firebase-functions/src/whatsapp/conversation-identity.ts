import { randomUUID } from 'node:crypto';
import type { Firestore, DocumentSnapshot } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { createConversationContext } from '@clinic/contracts';
import {
  conversationClaimSchema,
  nativeConversationSchema,
  scopedMessageKey,
  messageDataInvalid,
} from './message-records.js';

/** Neutral conversation identity: no fabricated inbound timestamp or patient activity. Caller writes the resulting conversation. */
export async function conversationIdentity(
  db: Firestore,
  tx: ConditionalTransaction,
  clinicId: string,
  patientId: string,
  phoneNumberId: string,
  now: string,
) {
  const gate = db.doc('clinics/' + clinicId);
  await tx.get(gate);
  const claimRef = db.doc(
      `${gate.path}/conversationKeys/${scopedMessageKey(patientId, phoneNumberId)}`,
    ),
    claim = await tx.get(claimRef);
  let doc: DocumentSnapshot | undefined;
  if (claim.exists) {
    const value = conversationClaimSchema.parse(claim.data());
    if (
      value.clinicId !== clinicId ||
      value.patientId !== patientId ||
      value.phoneNumberId !== phoneNumberId
    )
      throw messageDataInvalid();
    doc = await tx.get(
      db.doc(`${gate.path}/conversations/${value.conversationId}`),
    );
    if (!doc.exists) throw messageDataInvalid();
  } else {
    const matches = await tx.query(
      db
        .collection(`${gate.path}/conversations`)
        .where('patientId', '==', patientId)
        .where('whatsappPhoneNumberId', '==', phoneNumberId)
        .limit(2),
      gate,
    );
    if (matches.size > 1) throw messageDataInvalid();
    doc = matches.docs[0];
  }
  const conversation = doc
    ? nativeConversationSchema.parse(doc.data())
    : nativeConversationSchema.parse({
        id: randomUUID(),
        clinicId,
        patientId,
        whatsappPhoneNumberId: phoneNumberId,
        mode: 'BOT',
        status: 'OPEN',
        botState: 'IDLE',
        botContextJson: createConversationContext(new Date(now)),
        revision: randomUUID(),
        assignedUserId: null,
        handoffRequestedAt: null,
        takenOverAt: null,
        takenOverByUserId: null,
        lastInboundAt: null,
        lastOutboundAt: null,
        lastMessageAt: null,
        lastMessageId: null,
        lastMessageCreatedAt: null,
        unreadCount: 0,
        createdAt: now,
        updatedAt: now,
      });
  if (
    conversation.clinicId !== clinicId ||
    conversation.patientId !== patientId ||
    conversation.whatsappPhoneNumberId !== phoneNumberId ||
    (doc && doc.id !== conversation.id)
  )
    throw messageDataInvalid();
  return {
    conversation,
    apply: () => {
      if (!claim.exists)
        tx.create(claimRef, {
          clinicId,
          patientId,
          phoneNumberId,
          conversationId: conversation.id,
        });
      tx.update(gate, { _conversationFence: randomUUID() });
    },
  };
}
