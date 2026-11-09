import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  conversationMessageSchema,
  conversationSummarySchema,
  conversationMessageText,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
import {
  nativeConversationSchema,
  nativeMessageSchema,
  type NativeConversation,
} from '../whatsapp/message-records.js';
import { nativePatientSchema } from '../patients/patient-records.js';
import {
  membershipRecordSchema,
  userRecordSchema,
} from '../identity/identity-record.js';

export const inboxInvalid = () =>
  new BackendError(
    400,
    'INVALID_CONVERSATION_INPUT',
    'Conversation input is invalid.',
  );
export const inboxMissing = () =>
  new BackendError(
    404,
    'CONVERSATION_NOT_FOUND',
    'Conversation was not found in this clinic.',
  );
export const inboxInconsistent = () =>
  new BackendError(
    503,
    'CONVERSATION_DATA_INCONSISTENT',
    'Conversation records are inconsistent.',
  );
export function conversationId(raw: unknown) {
  const parsed = z.uuid().safeParse(raw);
  if (!parsed.success) throw inboxInvalid();
  return parsed.data;
}

/** All queries are clinic scoped. Callers authorize and fence the clinic first. */
export class InboxReader {
  readonly gate;
  constructor(
    private readonly db: Firestore,
    readonly tx: ConditionalTransaction,
    readonly clinicId: string,
  ) {
    this.gate = db.doc(`clinics/${clinicId}`);
  }
  conversation(id: string, raw: unknown) {
    const parsed = nativeConversationSchema.safeParse(raw);
    if (
      !parsed.success ||
      parsed.data.id !== id ||
      parsed.data.clinicId !== this.clinicId
    )
      throw inboxInconsistent();
    return parsed.data;
  }
  async load(id: string) {
    const doc = await this.tx.get(
      this.gate.collection('conversations').doc(id),
    );
    if (!doc.exists) throw inboxMissing();
    return this.conversation(id, doc.data());
  }
  async patient(id: string) {
    const parsed = nativePatientSchema.safeParse(
      (await this.tx.get(this.gate.collection('patients').doc(id))).data(),
    );
    if (
      !parsed.success ||
      parsed.data.id !== id ||
      parsed.data.clinicId !== this.clinicId ||
      parsed.data.deletedAt !== null
    )
      throw inboxInconsistent();
    return parsed.data;
  }
  async user(id: string | null) {
    if (id === null) return null;
    const members = await this.tx.gatedSnapshot(
      this.gate.collection('members').where('userId', '==', id).limit(2),
      this.gate,
    );
    const memberDoc = members.docs[0];
    if (members.size !== 1 || !memberDoc) throw inboxInconsistent();
    const member = membershipRecordSchema.safeParse(memberDoc.data());
    const user = userRecordSchema.safeParse(
      (await this.tx.get(this.db.doc(`users/${memberDoc.id}`))).data(),
    );
    if (
      !member.success ||
      member.data.userId !== id ||
      !user.success ||
      user.data.profile.id !== id ||
      !user.data.membershipClinics.includes(this.clinicId)
    )
      throw inboxInconsistent();
    return { id, name: user.data.profile.name };
  }
  async message(id: string, raw: unknown, conversation: string) {
    const parsed = nativeMessageSchema.safeParse(raw);
    if (
      !parsed.success ||
      parsed.data.id !== id ||
      parsed.data.clinicId !== this.clinicId ||
      parsed.data.conversationId !== conversation
    )
      throw inboxInconsistent();
    const row = parsed.data;
    // Public display data is allowlisted. Private SYSTEM challenge/link descriptors
    // and all provider payloads stay server-only, even if a stored payload expands.
    const payload = z
      .record(z.string(), z.unknown())
      .safeParse(row.structuredPayload);
    const structuredPayload: Record<string, string | number> = {};
    if (payload.success && row.senderType !== 'SYSTEM') {
      for (const key of [
        'type',
        'title',
        'body',
        'caption',
        'filename',
        'name',
        'address',
        'templateName',
        'languageCode',
      ]) {
        const value = payload.data[key];
        if (typeof value === 'string')
          structuredPayload[key] = value.slice(0, 4096);
      }
      for (const key of ['latitude', 'longitude']) {
        const value = payload.data[key];
        if (typeof value === 'number' && Number.isFinite(value))
          structuredPayload[key] = value;
      }
    }
    const publicPayload = Object.keys(structuredPayload).length
      ? structuredPayload
      : null;
    return conversationMessageSchema.parse({
      id: row.id,
      conversationId: row.conversationId,
      createdAt: row.createdAt,
      direction: row.direction,
      failureCode: row.failureCode,
      failureMessage: null,
      messageType: row.messageType,
      providerMessageId: row.providerMessageId,
      senderType: row.senderType,
      sentByUser: await this.user(row.sentByUserId),
      status: row.status,
      structuredPayload: publicPayload,
      textBody:
        row.senderType === 'SYSTEM'
          ? null
          : conversationMessageText({
              ...row,
              structuredPayload: publicPayload,
            }),
    });
  }
  async summary(row: NativeConversation) {
    const patient = await this.patient(row.patientId);
    const last = (
      await this.tx.gatedSnapshot(
        this.gate
          .collection('messages')
          .where('conversationId', '==', row.id)
          .orderBy('createdAt', 'desc')
          .orderBy(FieldPath.documentId(), 'desc')
          .limit(1),
        this.gate,
      )
    ).docs[0];
    return conversationSummarySchema.parse({
      id: row.id,
      clinicId: row.clinicId,
      mode: row.mode,
      status: row.status,
      botState: row.botState,
      handoffRequestedAt: row.handoffRequestedAt,
      takenOverAt: row.takenOverAt,
      takenOverBy: await this.user(row.takenOverByUserId),
      assignedUser: await this.user(row.assignedUserId),
      lastInboundAt: row.lastInboundAt,
      lastOutboundAt: row.lastOutboundAt,
      lastMessageAt: row.lastMessageAt,
      unreadCount: row.unreadCount,
      patient: {
        id: patient.id,
        name: patient.name,
        whatsappE164: patient.whatsappE164,
      },
      lastMessage: last
        ? await this.message(last.id, last.data(), row.id)
        : null,
    });
  }
}
