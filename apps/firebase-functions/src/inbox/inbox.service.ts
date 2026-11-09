import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  conversationListQuerySchema,
  conversationMessagesQuerySchema,
  assignConversationSchema,
  conversationActionResultSchema,
  conversationDetailSchema,
  conversationAssigneeSchema,
} from '@clinic/contracts';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import {
  membershipRecordSchema,
  userRecordSchema,
} from '../identity/identity-record.js';
import { BackendError } from '../errors.js';
import { PatientHistoryReader } from '../patients/patient-history.reader.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import {
  InboxReader,
  conversationId,
  inboxInvalid,
  inboxInconsistent,
} from './inbox-reader.js';

export class FirebaseInboxService {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    private readonly now = () => new Date(),
  ) {}
  async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    write = false,
  ) {
    const scope = await this.access.clinic(tx, actor, clinicId, [
      write ? 'CONVERSATION_WRITE' : 'CONVERSATION_READ',
    ]);
    if (scope.role === 'DOCTOR')
      throw new BackendError(
        403,
        'FORBIDDEN',
        'Clinic Inbox access is not available to Doctor accounts.',
      );
  }
  async list(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = conversationListQuerySchema.safeParse(raw);
    if (!parsed.success) throw inboxInvalid();
    const q = parsed.data;
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const reader = new InboxReader(this.db, tx, clinicId);
      const base = reader.gate
        .collection('conversations')
        .orderBy('lastMessageAt', 'desc')
        .orderBy('updatedAt', 'desc')
        .orderBy(FieldPath.documentId(), 'asc')
        .limit(100);
      let query = base;
      if (q.cursor) {
        const cursor = await reader.load(q.cursor);
        query = base.startAfter(
          cursor.lastMessageAt,
          cursor.updatedAt,
          cursor.id,
        );
      }
      const result = [];
      for (;;) {
        const page = await tx.gatedSnapshot(query, reader.gate);
        for (const doc of page.docs) {
          const row = reader.conversation(doc.id, doc.data());
          if (
            (q.mode && row.mode !== q.mode) ||
            (q.status && row.status !== q.status)
          )
            continue;
          if (
            q.handoffOnly === 'true' &&
            (row.mode !== 'HUMAN' ||
              row.handoffRequestedAt === null ||
              row.takenOverAt !== null)
          )
            continue;
          if (q.search) {
            const patient = await reader.patient(row.patientId);
            if (
              !patient.name?.toLowerCase().includes(q.search.toLowerCase()) &&
              !patient.whatsappE164.includes(q.search)
            )
              continue;
          }
          result.push(await reader.summary(row));
          if (result.length === q.limit) break;
        }
        if (result.length === q.limit || page.size < 100) break;
        const last = page.docs.at(-1);
        if (!last) throw inboxInconsistent();
        query = base.startAfter(last);
      }
      return result;
    });
  }
  async get(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = conversationId(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const reader = new InboxReader(this.db, tx, clinicId),
        row = await reader.load(id);
      const next = await new PatientHistoryReader(
        this.db,
        tx,
        clinicId,
      ).preview(row.patientId, 'next', this.now().getTime());
      const appointments = new AppointmentReader(this.db, tx, clinicId);
      return conversationDetailSchema.parse({
        ...(await reader.summary(row)),
        upcomingAppointment: next
          ? await appointments.serialize(
              await appointments.load(next.record.id),
            )
          : null,
      });
    });
  }
  async messages(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const id = conversationId(rawId),
      parsed = conversationMessagesQuerySchema.safeParse(raw);
    if (!parsed.success) throw inboxInvalid();
    const q = parsed.data;
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const reader = new InboxReader(this.db, tx, clinicId);
      await reader.load(id);
      let query = reader.gate
        .collection('messages')
        .where('conversationId', '==', id)
        .orderBy('createdAt', 'desc')
        .orderBy(FieldPath.documentId(), 'desc')
        .limit(q.limit);
      if (q.before !== undefined && q.beforeId !== undefined)
        query = query.startAfter(new Date(q.before).toISOString(), q.beforeId);
      const page = await tx.gatedSnapshot(query, reader.gate),
        result = [];
      for (const doc of [...page.docs].reverse())
        result.push(await reader.message(doc.id, doc.data(), id));
      return result;
    });
  }
  async assignees(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const gate = this.db.doc(`clinics/${clinicId}`);
      const members = await tx.gatedSnapshot(
        gate.collection('members').where('status', '==', 'ACTIVE'),
        gate,
      );
      const result = [];
      for (const doc of members.docs) {
        const member = membershipRecordSchema.safeParse(doc.data());
        const user = userRecordSchema.safeParse(
          (await tx.get(this.db.doc(`users/${doc.id}`))).data(),
        );
        if (
          !member.success ||
          !user.success ||
          user.data.profile.id !== member.data.userId ||
          !user.data.membershipClinics.includes(clinicId)
        )
          throw inboxInconsistent();
        if (user.data.status === 'ACTIVE')
          result.push(conversationAssigneeSchema.parse(user.data.profile));
      }
      return result.sort(
        (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      );
    });
  }
  async mutate(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    action: 'assign' | 'read',
    raw: unknown,
  ) {
    const id = conversationId(rawId);
    const input =
      action === 'assign'
        ? assignConversationSchema.safeParse(raw ?? {})
        : z.strictObject({}).safeParse(raw ?? {});
    if (!input.success) throw inboxInvalid();
    const assigned =
      action === 'assign'
        ? (assignConversationSchema.parse(input.data).userId ?? null)
        : null;
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, true);
      const reader = new InboxReader(this.db, tx, clinicId),
        before = await reader.load(id);
      if (action === 'read' && before.unreadCount === 0)
        return conversationActionResultSchema.parse(before);
      if (action === 'assign' && assigned !== null) {
        const candidates = await tx.gatedSnapshot(
          reader.gate
            .collection('members')
            .where('userId', '==', assigned)
            .limit(2),
          reader.gate,
        );
        const doc = candidates.docs[0];
        const member = membershipRecordSchema.safeParse(doc?.data());
        const user = doc
          ? userRecordSchema.safeParse(
              (await tx.get(this.db.doc(`users/${doc.id}`))).data(),
            )
          : null;
        if (
          candidates.size !== 1 ||
          !member.success ||
          member.data.status !== 'ACTIVE' ||
          !user?.success ||
          user.data.status !== 'ACTIVE' ||
          user.data.profile.id !== assigned ||
          !user.data.membershipClinics.includes(clinicId)
        )
          throw new BackendError(
            400,
            'CONVERSATION_ASSIGNEE_INVALID',
            'Select an active member of this clinic.',
          );
      }
      const after = {
        ...before,
        ...(action === 'assign'
          ? { assignedUserId: assigned }
          : { unreadCount: 0 }),
        revision: randomUUID(),
        updatedAt: this.now().toISOString(),
      };
      tx.set(reader.gate.collection('conversations').doc(id), after);
      tx.update(reader.gate, { _conversationFence: randomUUID() });
      tx.create(reader.gate.collection('auditLogs').doc(randomUUID()), {
        clinicId,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action:
          action === 'assign' ? 'CONVERSATION_ASSIGNED' : 'CONVERSATION_READ',
        entityType: 'CONVERSATION',
        entityId: id,
        createdAt: after.updatedAt,
        before:
          action === 'assign'
            ? { assignedUserId: before.assignedUserId }
            : { unreadCount: before.unreadCount },
        after:
          action === 'assign'
            ? { assignedUserId: after.assignedUserId }
            : { unreadCount: 0 },
      });
      const eventId = randomUUID();
      tx.create(reader.gate.collection('conversationEvents').doc(eventId), {
        id: eventId,
        clinicId,
        conversationId: id,
        type: 'CONVERSATION_UPDATED',
        occurredAt: after.updatedAt,
      });
      return conversationActionResultSchema.parse(after);
    });
  }
  async liveSnapshot(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const doc = await tx.get(this.db.doc(`clinics/${clinicId}`));
      // Patient/team edits also invalidate names and contact data in the Inbox.
      return doc.updateTime
        ? `${String(doc.updateTime.seconds)}:${String(doc.updateTime.nanoseconds)}`
        : null;
    });
  }
}
