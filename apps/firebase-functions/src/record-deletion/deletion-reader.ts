import {
  FieldPath,
  Filter,
  type Firestore,
  type Query,
  type DocumentReference,
} from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import {
  deletionPreviewSchema,
  type DeletionResource,
  type DeletionRecord,
} from '@clinic/contracts';
import { z } from 'zod';
import { nativePatientSchema } from '../patients/patient-records.js';
import {
  nativeDoctorSchema,
  nativeServiceSchema,
} from '../catalog/catalog-records.js';
import { planRecordSchema } from '../billing/billing-records.js';
import {
  membershipRecordSchema,
  userRecordSchema,
} from '../identity/identity-record.js';
import { deletionMissing, deletionDataInvalid } from './deletion-records.js';

export interface LoadedRemoval {
  ref: DocumentReference;
  record: DeletionRecord;
}
export class DeletionReader {
  constructor(
    readonly db: Firestore,
    readonly tx: ConditionalTransaction,
    readonly now: Date,
  ) {}
  gate(resource: DeletionResource, id: string, cid: string) {
    return this.db.doc(
      resource === 'plans'
        ? 'plans/' + id
        : 'clinics/' + (resource === 'clinics' ? id : cid),
    );
  }
  async load(
    resource: DeletionResource,
    id: string,
    cid: string,
    knownRef?: DocumentReference,
  ): Promise<LoadedRemoval> {
    let ref: DocumentReference;
    if (resource === 'staff' && knownRef) {
      if (knownRef.parent.path !== `clinics/${cid}/members`)
        throw deletionDataInvalid();
      ref = knownRef;
    } else if (resource === 'staff') {
      const gate = this.db.doc('clinics/' + cid);
      const matches = await this.tx.gatedSnapshot(
        gate.collection('members').where('id', '==', id).limit(2),
        gate,
      );
      const doc = matches.docs[0];
      if (!doc || matches.size !== 1) throw deletionMissing();
      ref = doc.ref;
    } else
      ref = this.db.doc(
        resource === 'clinics' || resource === 'plans'
          ? `${resource}/${id}`
          : `clinics/${cid}/${resource}/${id}`,
      );
    const doc = await this.tx.get(ref);
    if (!doc.exists) throw deletionMissing();
    const meta = z
      .object({ purgeJobId: z.uuid().optional() })
      .safeParse(doc.data());
    if (!meta.success) throw deletionDataInvalid();
    if (meta.data.purgeJobId) throw deletionMissing();
    let record: DeletionRecord;
    if (resource === 'patients') {
      const parsed = nativePatientSchema.safeParse(doc.data());
      if (
        !parsed.success ||
        parsed.data.id !== id ||
        parsed.data.clinicId !== cid
      )
        throw deletionDataInvalid();
      record = {
        id,
        name: parsed.data.name ?? parsed.data.whatsappE164,
        archived: parsed.data.deletedAt !== null,
      };
    } else if (resource === 'doctors' || resource === 'services') {
      const parsed = (
        resource === 'doctors' ? nativeDoctorSchema : nativeServiceSchema
      ).safeParse(doc.data());
      if (
        !parsed.success ||
        parsed.data.id !== id ||
        parsed.data.clinicId !== cid
      )
        throw deletionDataInvalid();
      if (parsed.data.deletedAt !== null) throw deletionMissing();
      record = { id, name: parsed.data.name, archived: !parsed.data.isActive };
    } else if (resource === 'staff') {
      const member = membershipRecordSchema.safeParse(doc.data());
      if (!member.success || member.data.id !== id) throw deletionDataInvalid();
      if (member.data.role === 'OWNER') throw deletionMissing();
      const user = userRecordSchema.safeParse(
        (await this.tx.get(this.db.doc('users/' + ref.id))).data(),
      );
      if (!user.success || user.data.profile.id !== member.data.userId)
        throw deletionDataInvalid();
      record = {
        id,
        name: user.data.profile.name,
        archived: member.data.status !== 'ACTIVE',
      };
    } else if (resource === 'plans') {
      const plan = planRecordSchema.safeParse(doc.data());
      if (!plan.success || plan.data.id !== id) throw deletionDataInvalid();
      record = { id, name: plan.data.name, archived: !plan.data.isActive };
    } else {
      const clinic = z
        .object({
          id: z.uuid(),
          name: z.string(),
          deletedAt: z.iso.datetime().nullable(),
        })
        .safeParse(doc.data());
      if (!clinic.success || clinic.data.id !== id) throw deletionDataInvalid();
      record = {
        id,
        name: clinic.data.name,
        archived: clinic.data.deletedAt !== null,
      };
    }
    return { ref, record };
  }
  private async all(query: Query, gate: DocumentReference) {
    const base = query.orderBy(FieldPath.documentId()).limit(100);
    let pageQuery = base;
    const docs = [];
    for (;;) {
      const page = await this.tx.gatedSnapshot(pageQuery, gate);
      docs.push(...page.docs);
      const last = page.docs.at(-1);
      if (page.size < 100 || !last) break;
      pageQuery = base.startAfter(last);
    }
    return docs;
  }
  async preview(resource: DeletionResource, id: string, cid: string) {
    const loaded = await this.load(resource, id, cid),
      gate = this.gate(resource, id, cid);
    const clinic = resource === 'clinics' ? id : cid;
    const blockers: string[] = [],
      relatedRecords: Record<string, number> = {};
    if (!loaded.record.archived)
      blockers.push('Delete reversibly before permanent deletion.');
    if (['patients', 'doctors', 'services', 'clinics'].includes(resource)) {
      let appointments: Query = this.db.collection(
        `clinics/${clinic}/appointments`,
      );
      if (resource !== 'clinics')
        appointments = appointments.where(
          resource === 'patients'
            ? 'patientId'
            : resource === 'doctors'
              ? 'doctorId'
              : 'serviceId',
          '==',
          id,
        );
      relatedRecords.appointments = await this.tx.count(appointments, gate);
      relatedRecords.activeAppointments = await this.tx.count(
        appointments
          .where('status', 'in', ['HELD', 'CONFIRMED'])
          .where('bookingMode', '==', 'TIME_SLOT')
          .where('endAt', '>=', this.now.toISOString()),
        gate,
      );
      let queueQuery: Query = this.db
        .collection(`clinics/${clinic}/tokenQueueSessions`)
        .where('endsAt', '>=', this.now.toISOString())
        .orderBy('endsAt');
      if (resource === 'doctors')
        queueQuery = queueQuery.where('doctorId', '==', id);
      const sessions = await this.all(queueQuery, gate);
      for (const doc of sessions) {
        const parsed = z
          .object({
            id: z.uuid(),
            clinicId: z.uuid(),
            endsAt: z.iso.datetime(),
          })
          .safeParse(doc.data());
        if (
          !parsed.success ||
          parsed.data.id !== doc.id ||
          parsed.data.clinicId !== clinic
        )
          throw deletionDataInvalid();
      }
      for (let i = 0; i < sessions.length; i += 15)
        relatedRecords.activeAppointments += await this.tx.count(
          appointments
            .where('status', 'in', ['HELD', 'CONFIRMED'])
            .where('bookingMode', '==', 'TOKEN_QUEUE')
            .where(
              'tokenQueueSessionId',
              'in',
              sessions.slice(i, i + 15).map((doc) => doc.id),
            ),
          gate,
        );
      if (relatedRecords.activeAppointments > 0)
        blockers.push('Cancel or complete active appointments first.');
      if (
        (resource === 'doctors' || resource === 'services') &&
        relatedRecords.appointments > 0
      )
        blockers.push(
          'Appointment history references this record. Keep it reversibly deleted.',
        );
    }
    if (resource === 'doctors') {
      relatedRecords.queueSessions = await this.tx.count(
        this.db
          .collection(`clinics/${cid}/tokenQueueSessions`)
          .where('doctorId', '==', id),
        gate,
      );
      if (relatedRecords.queueSessions > 0)
        blockers.push(
          'Queue history references this doctor. Keep it inactive.',
        );
    }
    if (resource === 'patients' || resource === 'clinics') {
      const conversations = this.db.collection(
        `clinics/${clinic}/conversations`,
      );
      const scoped =
        resource === 'patients'
          ? conversations.where('patientId', '==', id)
          : conversations;
      relatedRecords.conversations = await this.tx.count(scoped, gate);
      const messages = this.db.collection(`clinics/${clinic}/messages`);
      const pending = Filter.or(
        Filter.where('status', '==', 'QUEUED'),
        Filter.where('outboundSendState', '==', 'SENDING'),
        Filter.where('outboundSendState', '==', 'UNCERTAIN'),
      );
      relatedRecords.messages = 0;
      relatedRecords.pendingMessages = 0;
      if (resource === 'clinics') {
        relatedRecords.messages = await this.tx.count(messages, gate);
        relatedRecords.pendingMessages = await this.tx.count(
          messages.where('direction', '==', 'OUTBOUND').where(pending),
          gate,
        );
      } else {
        const docs = await this.all(scoped, gate);
        for (let i = 0; i < docs.length; i += 10) {
          const query = messages.where(
            'conversationId',
            'in',
            docs.slice(i, i + 10).map((doc) => doc.id),
          );
          relatedRecords.messages += await this.tx.count(query, gate);
          relatedRecords.pendingMessages += await this.tx.count(
            query.where('direction', '==', 'OUTBOUND').where(pending),
            gate,
          );
        }
      }
      if (relatedRecords.pendingMessages > 0)
        blockers.push(
          'Wait for pending or uncertain outbound messages to finish.',
        );
    }
    if (resource === 'clinics') {
      relatedRecords.payments = await this.tx.count(
        this.db.collection('payments').where('clinicId', '==', id),
        gate,
      );
      if (relatedRecords.payments > 0)
        blockers.push(
          'Payment receipts are immutable. Keep this clinic reversibly deleted.',
        );
      relatedRecords.pendingWebhooks = await this.tx.count(
        this.db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', id)
          .where(
            Filter.or(
              Filter.where('processingStatus', 'in', [
                'RECEIVED',
                'PROCESSING',
                'FAILED',
              ]),
              Filter.where('routingVerified', '==', false),
            ),
          ),
        gate,
      );
      if (relatedRecords.pendingWebhooks > 0)
        blockers.push(
          'Resolve pending webhook work before permanent clinic deletion.',
        );
    }
    if (resource === 'plans') {
      relatedRecords.subscriptions = await this.tx.count(
        this.db.collection('clinicSubscriptions').where('planId', '==', id),
        gate,
      );
      if (relatedRecords.subscriptions > 0)
        blockers.push(
          'Assigned plans preserve subscription history. Keep this plan archived.',
        );
    }
    return deletionPreviewSchema.parse({
      ...loaded.record,
      resource,
      relatedRecords,
      blockers,
      permanentAllowed: blockers.length === 0,
    });
  }
}
