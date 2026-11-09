import { FieldPath, Filter, type Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { nativeMessageSchema } from '../whatsapp/message-records.js';
import { reminderDeliverySchema } from '../clinic/reminder-delivery.js';
import { reminderPolicyKey } from '../clinic/reminder-policy.service.js';
import { notificationJobSchema } from '../patient-portal/notification-records.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import { InboxReader } from '../inbox/inbox-reader.js';
import { operationDataInvalid } from './operational-records.js';
import { outboundJobSchema } from '../whatsapp/outbound-records.js';

export class FailureReader {
  readonly gate;
  constructor(
    readonly db: Firestore,
    readonly tx: ConditionalTransaction,
    readonly cid: string,
  ) {
    this.gate = db.doc('clinics/' + cid);
  }
  async messages(limit: number) {
    const base = this.gate
      .collection('messages')
      .where('direction', '==', 'OUTBOUND')
      .where(
        Filter.or(
          Filter.where('status', '==', 'FAILED'),
          Filter.where('outboundSendState', '==', 'UNCERTAIN'),
        ),
      )
      .orderBy('updatedAt', 'desc')
      .orderBy(FieldPath.documentId(), 'desc')
      .limit(limit);
    let query = base;
    const rows: z.infer<typeof nativeMessageSchema>[] = [];
    for (;;) {
      const page = await this.tx.gatedSnapshot(query, this.gate);
      for (const doc of page.docs) {
        const row = nativeMessageSchema.parse(doc.data());
        let authorityMessageId = row.id;
        if (
          row.id !== doc.id ||
          row.clinicId !== this.cid ||
          row.direction !== 'OUTBOUND'
        )
          throw operationDataInvalid();
        if (row.outboundJobId) {
          const doc = await this.tx.get(
            this.db.doc('whatsappOutboundJobs/' + row.outboundJobId),
          );
          if (doc.exists) {
            const job = outboundJobSchema.parse(doc.data());
            if (job.id !== row.id || job.clinicId !== this.cid)
              throw operationDataInvalid();
            if (job.recoveryMessageId) continue;
            authorityMessageId = job.replay?.authorityMessageId ?? job.id;
          }
        }
        const notification = z
          .object({
            type: z.literal('APPOINTMENT_NOTIFICATION'),
            notificationId: z.uuid(),
          })
          .safeParse(row.structuredPayload);
        if (notification.success) {
          const job = notificationJobSchema.parse(
            (
              await this.tx.get(
                this.db.doc(
                  'appointmentNotificationJobs/' +
                    notification.data.notificationId,
                ),
              )
            ).data(),
          );
          if (
            job.id !== notification.data.notificationId ||
            job.clinicId !== this.cid ||
            job.messageId !== authorityMessageId ||
            (job.recoveryMessageId ?? job.messageId) !== row.id
          )
            throw operationDataInvalid();
          if (job.source.type === 'REMINDER') continue;
        }
        rows.push(row);
        if (rows.length === limit) break;
      }
      const last = page.docs.at(-1);
      if (rows.length === limit || page.size < limit || !last) break;
      query = base.startAfter(last);
    }
    const reader = new InboxReader(this.db, this.tx, this.cid);
    return Promise.all(
      rows.map(async (row) => {
        const conversation = await reader.load(row.conversationId),
          patient = await reader.patient(conversation.patientId);
        return {
          id: row.id,
          code: row.failureCode,
          conversationId: row.conversationId,
          createdAt: row.createdAt,
          patientName: patient.name,
        };
      }),
    );
  }
  async reminders(limit: number) {
    const page = await this.tx.gatedSnapshot(
      this.gate
        .collection('reminders')
        .where('status', '==', 'FAILED')
        .orderBy('updatedAt', 'desc')
        .orderBy(FieldPath.documentId(), 'desc')
        .limit(limit),
      this.gate,
    );
    const reader = new AppointmentReader(this.db, this.tx, this.cid);
    return Promise.all(
      page.docs.map(async (doc) => {
        const row = reminderDeliverySchema.parse(doc.data());
        if (
          row.clinicId !== this.cid ||
          reminderPolicyKey(
            row.appointmentId,
            row.reminderType,
            row.scheduledFor,
          ) !== doc.id
        )
          throw operationDataInvalid();
        const appointment = await reader.load(row.appointmentId);
        return {
          id: row.id,
          appointmentReference: appointment.bookingReference,
          reminderType: row.reminderType,
          code: row.lastError,
          scheduledFor: row.scheduledFor,
        };
      }),
    );
  }
}
