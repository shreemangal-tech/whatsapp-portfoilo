import { randomUUID } from 'node:crypto';
import type { Firestore, DocumentSnapshot } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { conversationIdentity } from './conversation-identity.js';
import {
  nativePatientSchema,
  patientPhoneClaimSchema,
  patientPhoneKey,
} from '../patients/patient-records.js';
import { messageDataInvalid } from './message-records.js';

/** Plans all identity reads before the caller applies any projection writes. */
export async function inboundIdentity(
  db: Firestore,
  tx: ConditionalTransaction,
  clinicId: string,
  phoneNumberId: string,
  peer: string,
  at: string,
  now: string,
) {
  const gate = db.doc('clinics/' + clinicId);
  await tx.get(gate);
  const claimRef = db.doc(
      `${gate.path}/patientPhones/${patientPhoneKey(peer)}`,
    ),
    claim = await tx.get(claimRef);
  let patientDoc: DocumentSnapshot | undefined;
  if (claim.exists) {
    const value = patientPhoneClaimSchema.parse(claim.data());
    if (value.clinicId !== clinicId) throw messageDataInvalid();
    patientDoc = await tx.get(
      db.doc(`${gate.path}/patients/${value.patientId}`),
    );
    if (!patientDoc.exists) throw messageDataInvalid();
  } else {
    const matches = await tx.query(
      db
        .collection(`${gate.path}/patients`)
        .where('whatsappE164', '==', peer)
        .limit(2),
      gate,
    );
    if (matches.size > 1) throw messageDataInvalid();
    patientDoc = matches.docs[0];
  }
  const patient = patientDoc
    ? nativePatientSchema.parse(patientDoc.data())
    : nativePatientSchema.parse({
        id: randomUUID(),
        clinicId,
        whatsappE164: peer,
        name: null,
        email: null,
        status: 'ACTIVE',
        firstSeenAt: at,
        lastSeenAt: at,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });
  if (
    patient.clinicId !== clinicId ||
    patient.whatsappE164 !== peer ||
    (patientDoc && patientDoc.id !== patient.id)
  )
    throw messageDataInvalid();
  if (patient.deletedAt !== null)
    return {
      patient,
      conversation: null,
      apply: () => {
        tx.update(gate, { _patientFence: randomUUID() });
      },
    };
  const identity = await conversationIdentity(
    db,
    tx,
    clinicId,
    patient.id,
    phoneNumberId,
    now,
  );
  const conversation = identity.conversation;
  return {
    patient,
    conversation,
    apply: () => {
      if (!patientDoc)
        tx.create(db.doc(`${gate.path}/auditLogs/${randomUUID()}`), {
          clinicId,
          actorType: 'SYSTEM',
          actorUserId: null,
          action: 'PATIENT_FIRST_SEEN',
          entityType: 'PATIENT',
          entityId: patient.id,
          origin: 'WHATSAPP',
          createdAt: now,
        });
      tx.set(db.doc(`${gate.path}/patients/${patient.id}`), {
        ...patient,
        firstSeenAt: patient.firstSeenAt < at ? patient.firstSeenAt : at,
        lastSeenAt: patient.lastSeenAt > at ? patient.lastSeenAt : at,
        updatedAt: now,
      });
      if (!claim.exists)
        tx.create(claimRef, { clinicId, patientId: patient.id });
      identity.apply();
      tx.update(gate, {
        _patientFence: randomUUID(),
        _conversationFence: randomUUID(),
      });
    },
  };
}
