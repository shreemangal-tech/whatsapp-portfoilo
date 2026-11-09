import {
  FieldPath,
  type Firestore,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  appointmentStatusSchema,
  countsForAppointmentStatuses,
  type AppointmentStatus,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import { nativeMessageSchema } from '../whatsapp/message-records.js';
import { InboxReader } from '../inbox/inbox-reader.js';

export const analyticsInconsistent = () =>
  new BackendError(
    503,
    'ANALYTICS_DATA_INVALID',
    'Clinic analytics references are inconsistent.',
  );
const historyRow = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  startAt: z.iso.datetime(),
  status: appointmentStatusSchema,
});
const failureRow = nativeMessageSchema.pick({
  id: true,
  clinicId: true,
  conversationId: true,
  direction: true,
  status: true,
  outboundSendState: true,
  failureCode: true,
  failureMessage: true,
  createdAt: true,
  updatedAt: true,
});

/** Caller authorizes in the same conditional transaction; writers maintain this clinic gate. */
export class AnalyticsReader {
  readonly gate;
  readonly appointments;
  constructor(
    readonly db: Firestore,
    readonly tx: ConditionalTransaction,
    readonly cid: string,
  ) {
    this.gate = db.doc('clinics/' + cid);
    this.appointments = this.gate.collection('appointments');
  }
  async scan(
    query: Query,
    consume: (doc: QueryDocumentSnapshot) => void | Promise<void>,
  ) {
    const base = query.limit(400);
    let pageQuery = base;
    for (;;) {
      const page = await this.tx.gatedSnapshot(pageQuery, this.gate);
      for (const doc of page.docs) await consume(doc);
      const last = page.docs.at(-1);
      if (page.size < 400 || !last) return;
      pageQuery = base.startAfter(last);
    }
  }
  async sessions(query: Query) {
    const ids: string[] = [];
    await this.scan(
      query
        .orderBy(FieldPath.documentId())
        .select('id', 'clinicId', 'endsAt', 'localDate'),
      (doc) => {
        const row = z
          .object({ id: z.uuid(), clinicId: z.uuid() })
          .parse(doc.data());
        if (row.id !== doc.id || row.clinicId !== this.cid)
          throw analyticsInconsistent();
        ids.push(row.id);
      },
    );
    return ids;
  }
  async dailyCounts(date: string, start: string, end: string) {
    const ids = await this.sessions(
      this.gate.collection('tokenQueueSessions').where('localDate', '==', date),
    );
    const values = new Map<AppointmentStatus, number>();
    await Promise.all(
      appointmentStatusSchema.options.map(async (status) => {
        let count = await this.tx.count(
          this.appointments
            .where('bookingMode', '==', 'TIME_SLOT')
            .where('status', '==', status)
            .where('startAt', '>=', start)
            .where('startAt', '<', end),
          this.gate,
        );
        for (let i = 0; i < ids.length; i += 30)
          count += await this.tx.count(
            this.appointments
              .where('bookingMode', '==', 'TOKEN_QUEUE')
              .where('status', '==', status)
              .where('tokenQueueSessionId', 'in', ids.slice(i, i + 30)),
            this.gate,
          );
        values.set(status, count);
      }),
    );
    return countsForAppointmentStatuses(values);
  }
  async upcoming(at: string) {
    const ids = await this.sessions(
      this.gate
        .collection('tokenQueueSessions')
        .where('endsAt', '>=', at)
        .orderBy('endsAt'),
    );
    const reader = new AppointmentReader(this.db, this.tx, this.cid);
    const candidates: ReturnType<AppointmentReader['parse']>[] = [];
    const collect = async (query: Query) => {
      for (const doc of (
        await this.tx.gatedSnapshot(
          query.orderBy('startAt').orderBy(FieldPath.documentId()).limit(5),
          this.gate,
        )
      ).docs)
        candidates.push(reader.parse(doc.id, doc.data()));
    };
    const base = this.appointments.where('status', 'in', ['HELD', 'CONFIRMED']);
    await collect(
      base.where('bookingMode', '==', 'TIME_SLOT').where('startAt', '>=', at),
    );
    // status IN 2 × session IN 15 stays within Firestore's 30 disjunction limit.
    for (let i = 0; i < ids.length; i += 15)
      await collect(
        base
          .where('bookingMode', '==', 'TOKEN_QUEUE')
          .where('tokenQueueSessionId', 'in', ids.slice(i, i + 15)),
      );
    candidates.sort(
      (a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id),
    );
    return Promise.all(
      candidates.slice(0, 5).map(async (row) => {
        const item = await reader.serialize(row);
        return {
          id: item.id,
          bookingMode: item.bookingMode,
          tokenQueue: item.tokenQueue,
          bookingReference: item.bookingReference,
          startAt: item.startAt,
          endAt: item.endAt,
          status: item.status,
          patientName: item.patient.name,
          patientPhone: item.patient.whatsappE164,
          doctorName: item.doctor.name,
          serviceName: item.service?.name ?? null,
        };
      }),
    );
  }
  async conversations(start: string, end: string) {
    const reader = new InboxReader(this.db, this.tx, this.cid);
    const recent = await this.tx.gatedSnapshot(
      this.gate
        .collection('conversations')
        .where('lastMessageAt', '>=', start)
        .where('lastMessageAt', '<', end)
        .orderBy('lastMessageAt', 'desc')
        .orderBy('updatedAt', 'desc')
        .orderBy(FieldPath.documentId())
        .limit(5),
      this.gate,
    );
    return Promise.all(
      recent.docs.map(async (doc) => {
        const item = await reader.summary(
          reader.conversation(doc.id, doc.data()),
        );
        return {
          id: item.id,
          patientName: item.patient.name,
          patientPhone: item.patient.whatsappE164,
          mode: item.mode,
          handling:
            item.mode === 'BOT'
              ? 'BOT_ACTIVE'
              : item.handoffRequestedAt !== null && item.takenOverAt === null
                ? 'NEEDS_STAFF'
                : 'STAFF_HANDLING',
          unreadCount: item.unreadCount,
          lastMessageAt: item.lastMessageAt,
          lastMessagePreview: item.lastMessage?.textBody ?? null,
        };
      }),
    );
  }
  async handoffWaiting() {
    const base = this.gate
      .collection('conversations')
      .where('mode', '==', 'HUMAN')
      .where('status', '==', 'OPEN')
      .where('takenOverAt', '==', null);
    // Required nullable fields distinguish a real patient request from manual takeover.
    const total = await this.tx.count(base, this.gate),
      noRequest = await this.tx.count(
        base.where('handoffRequestedAt', '==', null),
        this.gate,
      );
    if (noRequest > total) throw analyticsInconsistent();
    return total - noRequest;
  }
  async failures(start: string, end: string) {
    const rows: z.infer<typeof failureRow>[] = [];
    await this.scan(
      this.gate
        .collection('messages')
        .where('direction', '==', 'OUTBOUND')
        .where('createdAt', '>=', start)
        .where('createdAt', '<', end)
        .orderBy('createdAt')
        .orderBy(FieldPath.documentId())
        .select(...Object.keys(failureRow.shape)),
      (doc) => {
        const row = failureRow.parse(doc.data());
        if (row.id !== doc.id || row.clinicId !== this.cid)
          throw analyticsInconsistent();
        if (row.status === 'FAILED' || row.outboundSendState === 'UNCERTAIN') {
          rows.push(row);
          rows.sort(
            (a, b) =>
              b.updatedAt.localeCompare(a.updatedAt) ||
              b.id.localeCompare(a.id),
          );
          if (rows.length > 5) rows.pop();
        }
      },
    );
    rows.sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
    );
    const reader = new InboxReader(this.db, this.tx, this.cid);
    return Promise.all(
      rows.slice(0, 5).map(async (row) => {
        const conversation = await reader.load(row.conversationId),
          patient = await reader.patient(conversation.patientId);
        return {
          id: row.id,
          conversationId: row.conversationId,
          patientName: patient.name,
          patientPhone: patient.whatsappE164,
          failureCode: row.failureCode,
          failureMessage: row.failureMessage,
          createdAt: row.createdAt,
        };
      }),
    );
  }
  async history(
    start: string,
    end: string,
    collect: (row: z.infer<typeof historyRow>) => void,
  ) {
    await this.scan(
      this.appointments
        .where('startAt', '>=', start)
        .where('startAt', '<', end)
        .orderBy('startAt')
        .orderBy(FieldPath.documentId())
        .select(...Object.keys(historyRow.shape)),
      (doc) => {
        const row = historyRow.parse(doc.data());
        if (row.id !== doc.id || row.clinicId !== this.cid)
          throw analyticsInconsistent();
        collect(row);
      },
    );
  }
}
