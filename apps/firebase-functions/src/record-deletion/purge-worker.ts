import { randomUUID } from 'node:crypto';
import {
  FieldPath,
  type DocumentSnapshot,
  type Firestore,
  type Query,
} from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { deletionBlocked, deletionDataInvalid } from './deletion-records.js';
import { purgeJobSchema, type PurgeJob } from './purge-records.js';
import {
  nativeMessageSchema,
  nativeConversationSchema,
  processingLaneSchema,
  scopedMessageKey,
} from '../whatsapp/message-records.js';
import { deliveryRouteSchema } from '../whatsapp/delivery-identity.js';
import { webhookRecordSchema } from '../whatsapp/webhook-records.js';
import { parseStoredProviderEvent } from '@clinic/whatsapp';
import { preparePurgedTransport } from '../whatsapp/purged-messages.js';
import {
  nativeDoctorSchema,
  nativeServiceSchema,
} from '../catalog/catalog-records.js';
import { nativePatientSchema } from '../patients/patient-records.js';
import {
  planRecordSchema,
  subscriptionRecordSchema,
} from '../billing/billing-records.js';
import {
  membershipRecordSchema,
  userRecordSchema,
} from '../identity/identity-record.js';
import { WhatsAppAccountGate } from '../whatsapp/account-gate.js';

// Explicit ownership registry. Global users, provider account locks, money and audits
// are intentionally outside cleanup. A shared provider account is never removed.
const rootOwned = [
  'appointmentNotificationJobs',
  'portalSessions',
  'portalTokenClaims',
  'portalVerificationChallenges',
  'whatsappAutomationReplies',
  'whatsappAutomationJobs',
  'whatsappOutboundJobs',
  'whatsappReadReceiptJobs',
  'whatsappDeliveryEvents',
  'whatsappWebhookEvents',
  'whatsappDeliveryRoutes',
  'whatsappProcessingLanes',
  'whatsappOperations',
  'whatsappSignupSessions',
  'whatsappSignupStates',
  'whatsappSignupGates',
  'whatsappTemplateSetupJobs',
  'whatsappTemplateSyncJobs',
  'whatsappTemplateMutationClaims',
  'whatsappPhoneClaims',
  'whatsappVerifyClaims',
  'clinicSlugs',
  'clinicOnboarding',
  'entitlementReconciliations',
  'reminderDispatchState',
  'reminderPolicyJobs',
  'workflowRecoveryState',
] as const;
const localOwned = [
  'appointmentEvents',
  'appointmentNotificationState',
  'appointmentReferences',
  'conversationEvents',
  'operationalWebhookRefs',
  'conversationKeys',
  'messageProviderClaims',
  'outboundRateLimits',
  'outboundRequestKeys',
  'patientPhones',
  'portalAccess',
  'portalActionIntents',
  'portalActionReplays',
  'portalGrants',
  'portalVerificationBudgets',
  'portalVerificationState',
  'reminders',
  'scheduleExceptions',
  'workflowQueues',
  'workflowStates',
] as const;
type Apply = () => void;

export class FirebasePurgeWorker {
  constructor(
    readonly db: Firestore,
    readonly now = () => new Date(),
  ) {}
  async assertClinicIdle(tx: ConditionalTransaction, cid: string) {
    const connection = await tx.get(
      this.db.doc(`clinics/${cid}/whatsappConnections/main`),
    );
    if (connection.exists) {
      const row = z
        .object({
          operationId: z.string().nullable(),
          signupSessionId: z.string().nullable(),
          wabaId: z.string(),
          providerReviewRequired: z.boolean(),
        })
        .parse(connection.data());
      if (row.operationId || row.signupSessionId || row.providerReviewRequired)
        throw deletionBlocked([
          'Complete or reconcile provider operations before permanent clinic deletion.',
        ]);
      await new WhatsAppAccountGate(this.db).unlocked(tx, row.wabaId);
    }
    const gate = this.db.doc('clinics/' + cid);
    if (
      await tx.count(
        this.db
          .collection('whatsappTemplateSetupJobs')
          .where('clinicId', '==', cid)
          .where('status', '==', 'UNCERTAIN'),
        gate,
      )
    )
      throw deletionBlocked([
        'Reconcile uncertain template submissions before permanent clinic deletion.',
      ]);
    if (
      await tx.count(
        this.db
          .collection('recordPurgeJobs')
          .where('clinicId', '==', cid)
          .where('status', 'in', ['PENDING', 'RUNNING', 'FAILED']),
        gate,
      )
    )
      throw deletionBlocked([
        'Finish or repair existing removal jobs before permanent clinic deletion.',
      ]);
    for (const collection of [
      'whatsappTemplateSetupJobs',
      'whatsappTemplateSyncJobs',
    ]) {
      const pending = await tx.count(
        this.db
          .collection(collection)
          .where('clinicId', '==', cid)
          .where('workPending', '==', true),
        gate,
      );
      if (pending)
        throw deletionBlocked([
          'Finish pending template work before permanent clinic deletion.',
        ]);
    }
  }
  async run(
    id: string,
    options: { maxBatches?: number; budgetMs?: number } = {},
  ) {
    if (!z.uuid().safeParse(id).success) return;
    const ref = this.db.doc('recordPurgeJobs/' + id),
      started = performance.now();
    const lease = await conditionalTransaction(this.db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const job = purgeJobSchema.parse(doc.data()),
        at = this.now().toISOString();
      if (job.id !== id) throw deletionDataInvalid();
      if (!job.workPending || (job.leaseUntil !== null && job.leaseUntil > at))
        return null;
      const leaseId = randomUUID();
      tx.update(ref, {
        status: 'RUNNING',
        leaseId,
        leaseUntil: new Date(this.now().getTime() + 60000).toISOString(),
        updatedAt: at,
      });
      return leaseId;
    });
    if (!lease) return;
    try {
      for (
        let n = 0;
        n < (options.maxBatches ?? 150) &&
        performance.now() - started < (options.budgetMs ?? 45000);
        n++
      ) {
        const done = await this.batch(id, lease);
        if (done) return;
      }
      await conditionalTransaction(this.db, async (tx) => {
        const job = purgeJobSchema.parse((await tx.get(ref)).data());
        if (job.leaseId !== lease || job.status === 'DONE') return;
        tx.update(ref, {
          status: 'PENDING',
          leaseId: null,
          leaseUntil: null,
          nextAttemptAt: new Date(this.now().getTime() + 5000).toISOString(),
          updatedAt: this.now().toISOString(),
        });
      });
    } catch (error) {
      await conditionalTransaction(this.db, async (tx) => {
        const job = purgeJobSchema.parse((await tx.get(ref)).data());
        if (job.leaseId !== lease) return;
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          leaseId: null,
          leaseUntil: null,
          failureCode:
            error instanceof BackendError
              ? error.code
              : 'DELETION_DATA_INVALID',
          updatedAt: this.now().toISOString(),
        });
        tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), {
          actorType: 'SYSTEM',
          actorUserId: job.actorUserId,
          action: 'RECORD_PERMANENT_DELETION_FAILED',
          entityType: job.resource,
          entityId: job.targetId,
          clinicId: job.clinicId,
          jobId: job.id,
          stage: job.lastStage,
          failureCode:
            error instanceof BackendError
              ? error.code
              : 'DELETION_DATA_INVALID',
          createdAt: this.now().toISOString(),
        });
      });
    }
  }
  async drain() {
    const rows = await this.db
      .collection('recordPurgeJobs')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(10)
      .get();
    for (const row of rows.docs) await this.run(row.id);
  }
  private async batch(id: string, lease: string) {
    return conditionalTransaction(this.db, async (tx) => {
      const ref = this.db.doc('recordPurgeJobs/' + id),
        job = purgeJobSchema.parse((await tx.get(ref)).data());
      if (job.id !== id || job.leaseId !== lease || job.status !== 'RUNNING')
        return true;
      const cid = job.clinicId,
        gate = this.db.doc(cid ? 'clinics/' + cid : 'plans/' + job.targetId),
        target = this.db.doc(job.targetPath),
        targetDoc = await tx.get(target);
      await tx.get(gate);
      const expected =
        job.resource === 'plans'
          ? `plans/${job.targetId}`
          : job.resource === 'clinics'
            ? `clinics/${job.targetId}`
            : job.resource === 'staff'
              ? `clinics/${cid ?? ''}/members/${target.id}`
              : `clinics/${cid ?? ''}/${job.resource}/${job.targetId}`;
      if (
        target.path !== expected ||
        !targetDoc.exists ||
        targetDoc.data()?.purgeJobId !== id ||
        (job.resource !== 'plans' && !cid) ||
        (job.resource === 'plans' && cid !== null) ||
        (job.resource === 'clinics' && cid !== job.targetId)
      )
        throw deletionDataInvalid();
      const cleaner = new PurgeBatch(this.db, tx, job, this.now());
      const done = await cleaner.prepare(targetDoc);
      cleaner.apply();
      const at = this.now().toISOString();
      if (done) {
        if (job.resource === 'clinics')
          tx.set(gate, {
            id: cid,
            status: 'INACTIVE',
            deletedAt: at,
            purgeJobId: id,
          });
        else tx.delete(target);
        if (job.contactKey)
          tx.delete(
            this.db.doc(
              `clinics/${cid ?? ''}/purgingContacts/${job.contactKey}`,
            ),
          );
        tx.update(ref, {
          status: 'DONE',
          workPending: false,
          leaseId: null,
          leaseUntil: null,
          updatedAt: at,
          lastStage: 'COMPLETE',
          failureCode: null,
          deletedCount: job.deletedCount + cleaner.deleted + 1,
        });
        tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), {
          actorType: 'SYSTEM',
          actorUserId: job.actorUserId,
          action: 'RECORD_PERMANENT_DELETION_COMPLETED',
          entityType: job.resource,
          entityId: job.targetId,
          clinicId: cid,
          jobId: id,
          deletedRecords: job.deletedCount + cleaner.deleted + 1,
          createdAt: at,
        });
      } else
        tx.update(ref, {
          updatedAt: at,
          leaseUntil: new Date(this.now().getTime() + 60000).toISOString(),
          deletedCount: job.deletedCount + cleaner.deleted,
          lastStage: cleaner.stage,
          ...cleaner.jobUpdates,
        });
      if (!done || job.resource !== 'plans')
        tx.update(gate, { _deletionFence: randomUUID() });
      return done;
    });
  }
}

class PurgeBatch {
  readonly writes: Apply[] = [];
  deleted = 0;
  stage = 'DEPENDENCIES';
  jobUpdates: Record<string, unknown> = {};
  constructor(
    readonly db: Firestore,
    readonly tx: ConditionalTransaction,
    readonly job: PurgeJob,
    readonly now: Date,
  ) {}
  get cid() {
    return this.job.clinicId ?? '';
  }
  get gate() {
    return this.db.doc(
      this.cid ? 'clinics/' + this.cid : 'plans/' + this.job.targetId,
    );
  }
  local(name: string) {
    return this.db.collection(`clinics/${this.cid}/${name}`);
  }
  apply() {
    for (const write of this.writes) write();
  }
  private remove(doc: DocumentSnapshot) {
    this.writes.push(() => {
      this.tx.delete(doc.ref);
    });
    this.deleted++;
  }
  private owned(doc: DocumentSnapshot, scoped = true) {
    if (!doc.exists || (scoped && doc.data()?.clinicId !== this.cid))
      throw deletionDataInvalid();
  }
  private async tombstone(doc: DocumentSnapshot) {
    const name = doc.ref.parent.id,
      raw = doc.data();
    let identity: {
      providerAppId: string;
      phoneNumberId: string;
      messageId: string | null;
      providerMessageId: string | null;
    } | null = null;
    if (name === 'messages') {
      const msg = nativeMessageSchema.parse(raw);
      if (msg.id !== doc.id || msg.clinicId !== this.cid)
        throw deletionDataInvalid();
      identity = { ...msg, messageId: msg.id };
    } else if (name === 'whatsappDeliveryRoutes') {
      const route = deliveryRouteSchema.parse(raw);
      if (route.clinicId !== this.cid || route.conflicted)
        throw deletionDataInvalid();
      identity = route;
    } else if (name === 'whatsappWebhookEvents') {
      const webhook = webhookRecordSchema.parse(raw);
      if (webhook.clinicId !== this.cid || webhook.id !== doc.id)
        throw deletionDataInvalid();
      if (webhook.payloadJson) {
        const event = parseStoredProviderEvent(webhook.payloadJson);
        identity = {
          providerAppId: webhook.appId,
          phoneNumberId: webhook.phoneNumberId,
          providerMessageId:
            event.type === 'INBOUND_MESSAGE'
              ? event.providerEventId
              : event.providerMessageId,
          messageId:
            event.type === 'MESSAGE_STATUS'
              ? (event.clientCorrelationId ?? webhook.messageId)
              : webhook.messageId,
        };
      } else {
        // The metadata key survives raw-payload retention. Its documented status
        // suffix contains no peer or body and recovers the opaque provider ID.
        const providerId =
          webhook.deliveryRouteKey === null
            ? webhook.eventKey
            : webhook.eventKey.replace(
                /:(SENT|DELIVERED|READ|FAILED):\d{4}-\d{2}-\d{2}T[^:]+:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
                '',
              );
        identity = {
          providerAppId: webhook.appId,
          phoneNumberId: webhook.phoneNumberId,
          providerMessageId: providerId,
          messageId: webhook.messageId,
        };
      }
    }
    if (!identity) return;
    const keys: ['provider' | 'message', string][] = [];
    if (identity.providerMessageId)
      keys.push(['provider', identity.providerMessageId]);
    if (identity.messageId) keys.push(['message', identity.messageId]);
    for (const [kind, value] of keys) {
      this.writes.push(
        await preparePurgedTransport(this.db, this.tx, {
          clinicId: this.cid,
          ...identity,
          kind,
          value,
          jobId: this.job.id,
          createdAt: this.now.toISOString(),
        }),
      );
      if (identity.messageId) {
        const ref = this.local('purgedMessages').doc(
            scopedMessageKey(kind, value),
          ),
          before = await this.tx.get(ref);
        const minimal = {
          clinicId: this.cid,
          messageId: identity.messageId,
          providerMessageId: identity.providerMessageId,
        };
        if (
          before.exists &&
          (before.data()?.clinicId !== this.cid ||
            before.data()?.messageId !== identity.messageId ||
            (kind === 'provider' &&
              before.data()?.providerMessageId !== identity.providerMessageId))
        )
          throw deletionDataInvalid();
        if (!before.exists)
          this.writes.push(() => {
            this.tx.create(ref, minimal);
          });
      }
    }
  }
  private async removeRows(query: Query, stage: string, scoped = true) {
    const rows = await this.tx.query(query.limit(25), this.gate);
    if (rows.empty) return false;
    for (const doc of rows.docs) this.owned(doc, scoped);
    // Read acknowledgements intentionally have no conversation pointer. Remove
    // them by owned message IDs before their message graph disappears.
    if (
      rows.docs[0]?.ref.parent.id === 'messages' &&
      (await this.removeRows(
        this.db
          .collection('whatsappReadReceiptJobs')
          .where('clinicId', '==', this.cid)
          .where(
            'messageId',
            'in',
            rows.docs.map((doc) => doc.id),
          ),
        'messageReadReceipts',
      ))
    )
      return true;
    if (rows.docs[0]?.ref.parent.id === 'whatsappWebhookEvents') {
      for (const doc of rows.docs) webhookRecordSchema.parse(doc.data());
      if (
        await this.removeRows(
          this.local('operationalWebhookRefs').where(
            'webhookId',
            'in',
            rows.docs.map((doc) => doc.id),
          ),
          'webhookOperationReferences',
        )
      )
        return true;
    }
    for (const doc of rows.docs) {
      await this.tombstone(doc);
      this.remove(doc);
    }
    this.stage = stage;
    return true;
  }
  private async related(field: string, id: string) {
    for (const name of rootOwned)
      if (
        await this.removeRows(
          this.db
            .collection(name)
            .where('clinicId', '==', this.cid)
            .where(field, '==', id),
          name,
        )
      )
        return true;
    for (const name of localOwned)
      if (await this.removeRows(this.local(name).where(field, '==', id), name))
        return true;
    return false;
  }
  private async appointment(doc: DocumentSnapshot) {
    this.owned(doc);
    if (await this.related('appointmentId', doc.id)) return;
    this.stage = 'appointments';
    this.remove(doc);
  }
  private async conversation(doc: DocumentSnapshot) {
    this.owned(doc);
    if (
      await this.removeRows(
        this.local('messages').where('conversationId', '==', doc.id),
        'messages',
      )
    )
      return;
    if (await this.related('conversationId', doc.id)) return;
    const row = nativeConversationSchema.parse(doc.data());
    if (row.id !== doc.id || row.clinicId !== this.cid)
      throw deletionDataInvalid();
    const queue = await this.tx.get(this.local('workflowQueues').doc(doc.id)),
      patientDoc = await this.tx.get(this.local('patients').doc(row.patientId));
    if (queue.exists) {
      if (
        queue.data()?.clinicId !== undefined &&
        queue.data()?.clinicId !== this.cid
      )
        throw deletionDataInvalid();
      this.remove(queue);
    }
    if (patientDoc.exists) {
      const patient = nativePatientSchema.parse(patientDoc.data());
      if (patient.id !== row.patientId || patient.clinicId !== this.cid)
        throw deletionDataInvalid();
      const lane = await this.tx.get(
        this.db.doc(
          'whatsappProcessingLanes/' +
            scopedMessageKey(
              this.cid,
              row.whatsappPhoneNumberId,
              patient.whatsappE164,
            ),
        ),
      );
      if (lane.exists) {
        const saved = processingLaneSchema.parse(lane.data());
        if (
          saved.clinicId !== this.cid ||
          saved.phoneNumberId !== row.whatsappPhoneNumberId
        )
          throw deletionDataInvalid();
        this.remove(lane);
      }
    }
    this.stage = 'conversations';
    this.remove(doc);
  }
  private async patient(doc: DocumentSnapshot) {
    const patient = nativePatientSchema.parse(doc.data());
    if (patient.id !== doc.id || patient.clinicId !== this.cid)
      throw deletionDataInvalid();
    const appointments = await this.tx.query(
        this.local('appointments').where('patientId', '==', doc.id).limit(1),
        this.gate,
      ),
      appointment = appointments.docs[0];
    if (appointment) {
      await this.appointment(appointment);
      return false;
    }
    const conversations = await this.tx.query(
        this.local('conversations').where('patientId', '==', doc.id).limit(1),
        this.gate,
      ),
      conversation = conversations.docs[0];
    if (conversation) {
      await this.conversation(conversation);
      return false;
    }
    // Unprojected and failed events may have no conversation/message pointers.
    for (const field of ['fromE164', 'recipientE164'])
      if (
        await this.removeRows(
          this.db
            .collection('whatsappWebhookEvents')
            .where('clinicId', '==', this.cid)
            .where('payloadJson.' + field, '==', patient.whatsappE164),
          'unprojectedWebhooks',
        )
      )
        return false;
    if (await this.related('patientId', doc.id)) return false;
    return true;
  }
  private async member(doc: DocumentSnapshot) {
    const member = membershipRecordSchema.parse(doc.data());
    const ref = this.db.doc('users/' + doc.id),
      userDoc = await this.tx.get(ref);
    if (!userDoc.exists) throw deletionDataInvalid();
    const user = userRecordSchema.parse(userDoc.data());
    if (user.profile.id !== member.userId) throw deletionDataInvalid();
    if (this.job.resource === 'staff') {
      if (
        member.role === 'OWNER' ||
        member.id !== this.job.targetId ||
        member.userId !== this.job.subjectUserId
      )
        throw deletionDataInvalid();
      const doctors = await this.tx.query(
        this.local('doctors').where('userId', '==', member.userId).limit(25),
        this.gate,
      );
      if (!doctors.empty) {
        for (const doctor of doctors.docs) {
          this.owned(doctor);
          this.writes.push(() => {
            this.tx.update(doctor.ref, { userId: null });
          });
        }
        this.stage = 'staffDoctorLinks';
        return false;
      }
    }
    this.writes.push(() => {
      this.tx.update(ref, {
        membershipClinics: user.membershipClinics.filter(
          (id) => id !== this.cid,
        ),
      });
    });
    return true;
  }
  async prepare(target: DocumentSnapshot): Promise<boolean> {
    const resource = this.job.resource;
    if (resource === 'patients') return this.patient(target);
    if (resource === 'staff') return this.member(target);
    if (resource === 'plans') {
      const plan = planRecordSchema.parse(target.data());
      if (plan.id !== this.job.targetId || plan.assignmentCount !== 0)
        throw deletionDataInvalid();
      return !(await this.removeRows(
        this.db.collection('planCodes').where('planId', '==', target.id),
        'planCodes',
        false,
      ));
    }
    if (resource === 'doctors' || resource === 'services') {
      if (!this.job.edgesDone) {
        let query = this.local(resource === 'doctors' ? 'services' : 'doctors')
          .orderBy(FieldPath.documentId())
          .limit(25);
        if (this.job.edgeCursor) query = query.startAfter(this.job.edgeCursor);
        const rows = await this.tx.query(query, this.gate);
        for (const doc of rows.docs) {
          const row = (
            resource === 'doctors' ? nativeServiceSchema : nativeDoctorSchema
          ).parse(doc.data());
          if (row.id !== doc.id || row.clinicId !== this.cid)
            throw deletionDataInvalid();
          const edges = row.assignmentEdges.filter(
            (edge) => edge.counterpartId !== target.id,
          );
          if (edges.length !== row.assignmentEdges.length)
            this.writes.push(() => {
              this.tx.update(doc.ref, { assignmentEdges: edges });
            });
        }
        this.jobUpdates = {
          edgeCursor: rows.docs.at(-1)?.id ?? this.job.edgeCursor,
          edgesDone: rows.size < 25,
        };
        this.stage = 'catalogLinks';
        return false;
      }
      if (resource === 'doctors') {
        if (
          await this.removeRows(
            this.local('scheduleExceptions').where('doctorId', '==', target.id),
            'scheduleExceptions',
          )
        )
          return false;
        const members = await this.tx.query(
          this.local('members').where('doctorId', '==', target.id).limit(25),
          this.gate,
        );
        if (!members.empty) {
          for (const member of members.docs) {
            const row = membershipRecordSchema.parse(member.data());
            if (row.role === 'OWNER') throw deletionDataInvalid();
            this.writes.push(() => {
              this.tx.update(member.ref, {
                doctorId: null,
                status: 'DISABLED',
              });
            });
          }
          this.stage = 'doctorStaffLinks';
          return false;
        }
      }
      return true;
    }
    // Clinic: freeze exists on the root. Drain every owned graph before deleting
    // identity/lookup data. Parent records stay until their dependants are gone.
    const patients = await this.tx.query(
        this.local('patients').limit(1),
        this.gate,
      ),
      patient = patients.docs[0];
    if (patient) {
      if (await this.patient(patient)) this.remove(patient);
      return false;
    }
    const appointments = await this.tx.query(
        this.local('appointments').limit(1),
        this.gate,
      ),
      appointment = appointments.docs[0];
    if (appointment) {
      await this.appointment(appointment);
      return false;
    }
    const conversations = await this.tx.query(
        this.local('conversations').limit(1),
        this.gate,
      ),
      conversation = conversations.docs[0];
    if (conversation) {
      await this.conversation(conversation);
      return false;
    }
    if (await this.removeRows(this.local('messages'), 'messages')) return false;
    const members = await this.tx.query(
        this.local('members').limit(1),
        this.gate,
      ),
      member = members.docs[0];
    if (member) {
      await this.member(member);
      this.remove(member);
      return false;
    }
    for (const name of rootOwned)
      if (
        await this.removeRows(
          this.db.collection(name).where('clinicId', '==', this.cid),
          name,
        )
      )
        return false;
    // Snapshot parents are intentionally absent; find nested facts by full path.
    if (
      await this.removeRows(
        this.db
          .collectionGroup('templates')
          .where(
            FieldPath.documentId(),
            '>=',
            this.db.doc(`clinics/${this.cid}/templateSnapshots/!`),
          )
          .where(
            FieldPath.documentId(),
            '<',
            this.db.doc(`clinics/${this.cid}/templateSnapshots/~`),
          ),
        'templateSnapshotFacts',
        false,
      )
    )
      return false;
    for (const name of [
      ...localOwned,
      'doctors',
      'services',
      'tokenQueueEntries',
      'tokenQueueSessions',
      'paymentRequests',
      'messageTemplates',
      'templateCatalogue',
      'templateIdentities',
      'templatePurposeClaims',
      'templateSetupClaims',
      'templateSnapshots',
      'templates',
      'whatsappConnections',
      'purgingContacts',
    ]) {
      // Path scopes are sufficient for clinic config/counters without clinicId.
      if (await this.removeRows(this.local(name), name, false)) return false;
    }
    // Jobs keyed by clinic ID predate the uniform clinicId field.
    for (const name of [
      'clinicOnboarding',
      'entitlementReconciliations',
      'reminderDispatchState',
      'reminderPolicyJobs',
      'workflowRecoveryState',
      'whatsappSignupGates',
    ]) {
      const doc = await this.tx.get(this.db.doc(name + '/' + this.cid));
      if (doc.exists) {
        if (
          doc.data()?.clinicId !== undefined &&
          doc.data()?.clinicId !== this.cid
        )
          throw deletionDataInvalid();
        this.remove(doc);
        this.stage = name;
        return false;
      }
    }
    const subRef = this.db.doc('clinicSubscriptions/' + this.cid),
      subDoc = await this.tx.get(subRef);
    if (subDoc.exists) {
      const sub = subscriptionRecordSchema.parse(subDoc.data()),
        planRef = this.db.doc('plans/' + sub.planId),
        plan = planRecordSchema.parse((await this.tx.get(planRef)).data());
      if (
        sub.clinicId !== this.cid ||
        plan.id !== sub.planId ||
        plan.assignmentCount < 1
      )
        throw deletionDataInvalid();
      this.writes.push(() => {
        this.tx.update(planRef, { assignmentCount: plan.assignmentCount - 1 });
      });
      this.remove(subDoc);
      this.stage = 'subscription';
      return false;
    }
    const accounts = new WhatsAppAccountGate(this.db);
    await this.tx.get(accounts.registry());
    this.writes.push(() => {
      accounts.touch(this.tx);
    });
    return true;
  }
}
