import { randomUUID } from 'node:crypto';
import { FieldPath, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { createConversationContext } from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { automationJobSchema } from './message-records.js';
import type { FirebaseBotReplyService } from './bot-reply.service.js';
import type { FirebaseBookingWorkflow } from './booking-workflow.js';
import { workflowStateSchema } from './workflow-grants.js';
import { hasAutomationSource } from './automation-source.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const suppressible = new Set([
  'CLINIC_UNAVAILABLE',
  'CONVERSATION_MODE_CHANGED',
  'PATIENT_UNAVAILABLE',
  'MESSAGING_WINDOW_CLOSED',
  'PLAN_FEATURE_NOT_AVAILABLE',
  'CLINIC_SUBSCRIPTION_INACTIVE',
]);

/** One conditional commit owns state, domain changes, source completion and reply. No provider effects. */
export class FirebaseWorkflowExecutor {
  constructor(
    readonly db: Firestore,
    readonly bots: FirebaseBotReplyService,
    readonly flow: Pick<FirebaseBookingWorkflow, 'prepare'>,
    readonly now = () => new Date(),
    readonly migrationBatchSize = 100,
  ) {
    if (
      !Number.isSafeInteger(migrationBatchSize) ||
      migrationBatchSize < 1 ||
      migrationBatchSize > 100
    )
      throw new Error('WORKFLOW_MIGRATION_BATCH_INVALID');
  }
  private pending(conversationId: string) {
    return this.db
      .collection('whatsappAutomationJobs')
      .where('conversationId', '==', conversationId)
      .where('workPending', '==', true);
  }
  private async ordered(
    tx: ConditionalTransaction,
    clinicId: string,
    conversationId: string,
  ) {
    const gate = this.db.doc('clinics/' + clinicId);
    await tx.get(gate);
    const query = this.pending(conversationId).where(
      'clinicId',
      '==',
      clinicId,
    );
    const total = await tx.count(query, gate);
    const ready = await tx.count(
      query
        .where('queueVersion', '==', 1)
        .where('queuedAt', '>=', Timestamp.fromMillis(0)),
      gate,
    );
    if (total !== ready) {
      const progressRef = this.db.doc(
        `clinics/${clinicId}/workflowQueues/${conversationId}`,
      );
      const progress = await tx.get(progressRef);
      const cursor = z
        .string()
        .nullable()
        .parse(progress.data()?.cursor ?? null);
      let scan = query
        .orderBy(FieldPath.documentId())
        .limit(this.migrationBatchSize);
      if (cursor) scan = scan.startAfter(cursor);
      const page = await tx.query(scan, gate);
      for (const doc of page.docs) {
        const row = automationJobSchema.parse(doc.data());
        if (row.queueVersion === 1 && !row.queuedAt)
          throw new Error('WORKFLOW_QUEUE_INCONSISTENT');
      }
      const changes = page.docs.filter(
        (doc) => automationJobSchema.parse(doc.data()).queueVersion === 0,
      );
      for (const doc of changes) {
        const row = automationJobSchema.parse(doc.data());
        if (
          row.id !== doc.id ||
          row.clinicId !== clinicId ||
          row.conversationId !== conversationId
        )
          throw new Error('WORKFLOW_QUEUE_INCONSISTENT');
      }
      for (const doc of changes)
        tx.update(doc.ref, { queueVersion: 1, queuedAt: doc.createTime });
      tx.set(progressRef, {
        clinicId,
        conversationId,
        cursor:
          page.size === this.migrationBatchSize
            ? (page.docs.at(-1)?.id ?? null)
            : null,
      });
      tx.update(gate, { _workflowQueueFence: randomUUID() });
      return { status: 'MIGRATING' as const };
    }
    const head = (
      await tx.query(
        query.orderBy('queuedAt').orderBy(FieldPath.documentId()).limit(1),
        gate,
      )
    ).docs[0];
    if (!head) throw new Error('WORKFLOW_QUEUE_INCONSISTENT');
    const job = automationJobSchema.parse(head.data());
    if (
      !job.queuedAt ||
      job.queueVersion !== 1 ||
      job.id !== head.id ||
      job.clinicId !== clinicId ||
      job.conversationId !== conversationId
    )
      throw new Error('WORKFLOW_QUEUE_INCONSISTENT');
    return { status: 'READY' as const, headId: head.id };
  }
  async run(rawId: unknown) {
    const id = digest.parse(rawId);
    try {
      return await conditionalTransaction(this.db, async (tx) => {
        const ref = this.db.doc('whatsappAutomationJobs/' + id),
          doc = await tx.get(ref);
        if (!doc.exists) return { status: 'MISSING' as const };
        const job = automationJobSchema.parse(doc.data());
        if (job.id !== id) throw new Error('WORKFLOW_QUEUE_INCONSISTENT');
        if (!job.workPending) return { status: 'SETTLED' as const };
        if (job.nextAttemptAt > this.now().toISOString())
          return { status: 'DEFERRED' as const };
        if (job.status !== 'PENDING')
          throw new Error('WORKFLOW_INPUT_REVIEW_REQUIRED');
        if (!(await hasAutomationSource(tx, this.db, job)))
          throw new BackendError(
            409,
            'AUTOMATION_SOURCE_INCONSISTENT',
            'The workflow source does not match the stored webhook.',
          );
        const order = await this.ordered(tx, job.clinicId, job.conversationId);
        if (order.status === 'MIGRATING') return order;
        if (order.headId !== id)
          return { status: 'WAITING' as const, headId: order.headId };
        const input = await this.bots.inputWithin(tx, job.clinicId, id);
        const stateRef = this.db.doc(
          `clinics/${job.clinicId}/workflowStates/${job.conversationId}`,
        );
        const saved = await tx.get(stateRef);
        const parsed = saved.exists
          ? workflowStateSchema.parse(saved.data())
          : null;
        if (
          parsed !== null &&
          (parsed.clinicId !== job.clinicId ||
            parsed.conversationId !== job.conversationId ||
            parsed.patientId !== input.patient.id)
        )
          throw new Error('WORKFLOW_STATE_SCOPE_MISMATCH');
        const fresh = () =>
          workflowStateSchema.parse({
            clinicId: job.clinicId,
            conversationId: job.conversationId,
            patientId: input.patient.id,
            automationEpoch: input.conversation.automationEpoch,
            menuRevision: randomUUID(),
            expiresAt: this.now().toISOString(),
            state: 'IDLE',
            context: createConversationContext(this.now()),
            actions: [],
            lastProcessedInboundAt: null,
          });
        let state = parsed ?? fresh();
        if (
          state.automationEpoch !== input.conversation.automationEpoch ||
          (state.lastProcessedInboundAt !== null &&
            Date.parse(input.inbound.createdAt) -
              Date.parse(state.lastProcessedInboundAt) >
              30 * 60000)
        )
          state = fresh();
        let action: Awaited<ReturnType<FirebaseBookingWorkflow['prepare']>>;
        try {
          action = await this.flow.prepare(tx, input, state);
        } catch (error) {
          if (
            !(error instanceof BackendError) ||
            error.code !== 'PLAN_FEATURE_NOT_AVAILABLE'
          )
            throw error;
          action = {
            state: {
              ...state,
              state: 'ROOT_MENU',
              actions: [],
              menuRevision: randomUUID(),
              context: createConversationContext(this.now()),
            },
            response: {
              type: 'TEXT',
              text: 'This clinic does not currently offer the requested feature. Please contact the clinic directly.',
            },
            apply: () => undefined,
          };
        }
        const reply = await this.bots.prepare(
          tx,
          job.clinicId,
          id,
          action.response,
          action.state.state === 'HANDOFF' ? 'HANDOFF' : 'REPLY',
        );
        const next = workflowStateSchema.parse({
          ...action.state,
          automationEpoch: reply.automationEpoch,
          lastProcessedInboundAt: input.inbound.createdAt,
        });
        action.apply();
        reply.apply();
        tx.set(stateRef, next);
        tx.update(
          this.db.doc(
            `clinics/${job.clinicId}/conversations/${job.conversationId}`,
          ),
          { botState: next.state, botContextJson: next.context },
        );
        return { status: 'PROCESSED' as const, messageId: reply.id };
      });
    } catch (error) {
      if (!(error instanceof BackendError) || !suppressible.has(error.code))
        throw error;
      // Revalidate suppression in its own fresh attempt. A restored authority is retried, not discarded.
      return conditionalTransaction(this.db, async (tx) => {
        const ref = this.db.doc('whatsappAutomationJobs/' + id);
        const job = automationJobSchema.parse((await tx.get(ref)).data());
        if (job.status !== 'PENDING' || !job.workPending)
          return { status: 'SETTLED' as const };
        try {
          await this.bots.inputWithin(tx, job.clinicId, id);
        } catch (current) {
          if (
            !(current instanceof BackendError) ||
            !suppressible.has(current.code)
          )
            throw current;
          tx.update(ref, {
            status: 'SUPPRESSED',
            workPending: false,
            failureCode: current.code,
            updatedAt: this.now().toISOString(),
          });
          tx.update(this.db.doc('clinics/' + job.clinicId), {
            _workflowQueueFence: randomUUID(),
          });
          return { status: 'SUPPRESSED' as const };
        }
        return { status: 'RETRY' as const };
      });
    }
  }
}
