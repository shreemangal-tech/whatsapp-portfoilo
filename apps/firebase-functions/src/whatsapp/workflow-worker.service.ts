import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { automationJobSchema } from './message-records.js';
import { hasAutomationSource } from './automation-source.js';
import type { FirebaseWorkflowExecutor } from './workflow-executor.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const retryableCodes = new Set([
  'WHATSAPP_CONNECTION_NOT_READY',
  'WHATSAPP_PROVIDER_UNAVAILABLE',
]);

/** Transport-free adapter: the executor owns all domain/state/reply commits. */
export class FirebaseWorkflowWorker {
  constructor(
    readonly db: Firestore,
    readonly executor: Pick<FirebaseWorkflowExecutor, 'run'> | null,
    readonly now = () => new Date(),
  ) {}

  async run(rawId: string) {
    const parsedId = digest.safeParse(rawId);
    if (!parsedId.success) {
      if (!rawId.includes('/')) await this.recordFailure(rawId, parsedId.error);
      return;
    }
    const original = parsedId.data;
    let target = original;
    for (let step = 0; step < 10; step++) {
      try {
        if (!this.executor)
          throw new BackendError(
            503,
            'WORKFLOW_NOT_CONFIGURED',
            'The receptionist signing configuration is missing.',
          );
        const result = await this.executor.run(target);
        if (result.status === 'WAITING') {
          target = result.headId;
          continue;
        }
        if (result.status === 'MIGRATING' || result.status === 'RETRY')
          continue;
        if (result.status === 'DEFERRED') return;
        if (target !== original) {
          target = original;
          continue;
        }
        return;
      } catch (error) {
        const retry = await this.recordFailure(target, error);
        if (retry || target === original) return;
        target = original;
      }
    }
  }

  private async recordFailure(id: string, error: unknown) {
    return conditionalTransaction(this.db, async (tx) => {
      const ref = this.db.doc('whatsappAutomationJobs/' + id),
        doc = await tx.get(ref);
      if (!doc.exists) return false;
      const parsed = automationJobSchema.safeParse(doc.data());
      if (!parsed.success || parsed.data.id !== id) {
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          failureCode: 'WORKFLOW_DATA_INVALID',
          updatedAt: this.now().toISOString(),
        });
        return false;
      }
      const job = parsed.data;
      if (!job.workPending || job.nextAttemptAt > this.now().toISOString())
        return job.workPending;
      if (!(await hasAutomationSource(tx, this.db, job))) {
        // A corrupted job cannot even touch another clinic's recovery fence.
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          failureCode: 'WORKFLOW_DATA_INVALID',
          updatedAt: this.now().toISOString(),
        });
        return false;
      }
      const attempts = job.processingAttempts + 1;
      const retryable =
        !(error instanceof z.ZodError) &&
        (!(error instanceof BackendError) ||
          error.status >= 500 ||
          retryableCodes.has(error.code));
      const retry = retryable && attempts < 10;
      const gate = this.db.doc('clinics/' + job.clinicId),
        clinic = await tx.get(gate);
      if (clinic.exists) tx.update(gate, { _workflowQueueFence: randomUUID() });
      tx.update(ref, {
        status: retry ? 'PENDING' : 'FAILED',
        workPending: retry,
        failureCode:
          error instanceof BackendError
            ? error.code
            : error instanceof z.ZodError
              ? 'WORKFLOW_DATA_INVALID'
              : 'WORKFLOW_PROCESSING_FAILED',
        processingAttempts: attempts,
        nextAttemptAt: new Date(
          this.now().getTime() + Math.min(300000, 1000 * 2 ** attempts),
        ).toISOString(),
        updatedAt: this.now().toISOString(),
      });
      return retry;
    });
  }

  async drain() {
    const cursorRef = this.db.doc('workflowRecoveryState/sweep'),
      cursorDoc = await cursorRef.get();
    const cursor = cursorDoc.exists
      ? z
          .string()
          .min(1)
          .max(1500)
          .regex(/^[^/]+$/)
          .parse(cursorDoc.data()?.cursor)
      : null;
    let query = this.db
      .collection('whatsappAutomationJobs')
      .where('workPending', '==', true)
      .orderBy(FieldPath.documentId())
      .limit(25);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get(),
      failures: unknown[] = [];
    for (const doc of page.docs) {
      try {
        await this.run(doc.id);
      } catch (error) {
        failures.push(error);
      }
    }
    const last = page.docs.at(-1);
    if (last) await cursorRef.set({ cursor: last.id });
    else await cursorRef.delete();
    if (failures.length)
      throw new AggregateError(failures, 'WORKFLOW_RECOVERY_FAILED');
  }
}
