import { randomUUID } from 'node:crypto';
import { afterAll, describe, it, expect, vi } from 'vitest';
import { BackendError } from '../src/errors.js';
import { FirebaseWorkflowWorker } from '../src/whatsapp/workflow-worker.service.js';
import { automationJobSchema } from '../src/whatsapp/message-records.js';
import { configured } from './helpers/workflow-fixture.js';
import { db, fixture } from './helpers/whatsapp-fixture.js';

const ref = (id: string) => db.doc('whatsappAutomationJobs/' + id);
const read = async (id: string) =>
  automationJobSchema.parse((await ref(id).get()).data());
afterAll(async () => {
  await db.doc('workflowRecoveryState/sweep').delete();
});

describe('registered deterministic workflow worker and recovery', () => {
  it('processes duplicate concurrent triggers once through the real coordinator', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    const worker = new FirebaseWorkflowWorker(db, s.executor, s.now);
    await Promise.all(Array.from({ length: 5 }, () => worker.run(job.id)));
    const completed = await read(job.id);
    expect(completed).toMatchObject({
      status: 'PROCESSED',
      workPending: false,
      failureCode: null,
    });
    const replies = await s
      .col('messages')
      .where('outboundJobId', '==', completed.responseMessageId)
      .get();
    expect(replies.docs).toHaveLength(1);
    expect((await s.read(job.id)).type).toBe('INTERACTIVE');
  });

  it('processes the pending head before a later job and respects its retry time', async () => {
    const s = await configured(false, true, true);
    const head = await s.ingest('14155550101', { text: 'menu' });
    const later = await s.ingest('14155550101', { text: 'menu' });
    const until = new Date(s.now().getTime() + 10000).toISOString();
    await ref(head.id).update({ nextAttemptAt: until });
    const worker = new FirebaseWorkflowWorker(db, s.executor, s.now);
    await worker.run(later.id);
    expect((await read(head.id)).status).toBe('PENDING');
    expect((await read(later.id)).status).toBe('PENDING');
    s.advance(10000);
    await worker.run(later.id);
    expect((await read(head.id)).status).toBe('PROCESSED');
    expect((await read(later.id)).status).toBe('PROCESSED');
  });

  it('records missing signing configuration and retries only when due', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    const missing = new FirebaseWorkflowWorker(db, null, s.now);
    await missing.run(job.id);
    expect(await read(job.id)).toMatchObject({
      status: 'PENDING',
      processingAttempts: 1,
      failureCode: 'WORKFLOW_NOT_CONFIGURED',
    });
    await missing.run(job.id);
    expect((await read(job.id)).processingAttempts).toBe(1);
    s.advance(
      Date.parse((await read(job.id)).nextAttemptAt) - s.now().getTime(),
    );
    await new FirebaseWorkflowWorker(db, s.executor, s.now).run(job.id);
    expect(await read(job.id)).toMatchObject({
      status: 'PROCESSED',
      processingAttempts: 1,
      failureCode: null,
    });
  });

  it('bounds transient retries and leaves a visible terminal failure', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    const run = vi
      .fn()
      .mockRejectedValue(
        new BackendError(
          503,
          'WHATSAPP_PROVIDER_UNAVAILABLE',
          'Synthetic unavailability',
        ),
      );
    const worker = new FirebaseWorkflowWorker(db, { run }, s.now);
    for (let attempt = 0; attempt < 10; attempt++) {
      await worker.run(job.id);
      s.advance(
        Date.parse((await read(job.id)).nextAttemptAt) - s.now().getTime(),
      );
    }
    expect(await read(job.id)).toMatchObject({
      status: 'FAILED',
      workPending: false,
      processingAttempts: 10,
      failureCode: 'WHATSAPP_PROVIDER_UNAVAILABLE',
    });
    await worker.run(job.id);
    expect((await read(job.id)).processingAttempts).toBe(10);
  });

  it('keeps unknown error details out of durable failures', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    const secret = 'synthetic-private-error-' + randomUUID();
    const worker = new FirebaseWorkflowWorker(
      db,
      { run: () => Promise.reject(new Error(secret)) },
      s.now,
    );
    await worker.run(job.id);
    expect((await read(job.id)).failureCode).toBe('WORKFLOW_PROCESSING_FAILED');
    expect(JSON.stringify((await ref(job.id).get()).data())).not.toContain(
      secret,
    );
  });

  it('suppresses HUMAN-mode input and does not create a workflow response', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    await s
      .col('conversations')
      .doc(job.conversationId)
      .update({ mode: 'HUMAN' });
    await new FirebaseWorkflowWorker(db, s.executor, s.now).run(job.id);
    expect(await read(job.id)).toMatchObject({
      status: 'SUPPRESSED',
      workPending: false,
      responseMessageId: null,
    });
  });

  it('quarantines malformed scope instead of applying domain actions', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    await ref(job.id).update({ clinicId: 'invalid' });
    await new FirebaseWorkflowWorker(db, s.executor, s.now).run(job.id);
    expect((await ref(job.id).get()).data()).toMatchObject({
      status: 'FAILED',
      workPending: false,
      failureCode: 'WORKFLOW_DATA_INVALID',
    });
  });

  it('recovers pending jobs with a persistent bounded cursor', async () => {
    const s = await configured(false, true, true);
    const job = await s.ingest('14155550101', { text: 'menu' });
    const worker = new FirebaseWorkflowWorker(db, s.executor, s.now);
    await db.doc('workflowRecoveryState/sweep').delete();
    for (let pass = 0; pass < 5 && (await read(job.id)).workPending; pass++)
      await worker.drain();
    expect((await read(job.id)).status).toBe('PROCESSED');
    expect((await db.doc('workflowRecoveryState/sweep').get()).exists).toBe(
      true,
    );
  });

  it('cannot mutate a different clinic through a corrupted queue scope', async () => {
    const s = await configured(false, true, true),
      foreign = await fixture();
    const foreignRef = db.doc('clinics/' + foreign.clinicId);
    const before = (await foreignRef.get()).data();
    const job = await s.ingest('14155550101', { text: 'menu' });
    await ref(job.id).update({ clinicId: foreign.clinicId, queueVersion: 0 });
    await new FirebaseWorkflowWorker(db, s.executor, s.now).run(job.id);
    expect((await ref(job.id).get()).data()).toMatchObject({
      status: 'FAILED',
      workPending: false,
      failureCode: 'WORKFLOW_DATA_INVALID',
      responseMessageId: null,
    });
    expect((await foreignRef.get()).data()).toEqual(before);
    expect((await foreignRef.collection('workflowStates').get()).empty).toBe(
      true,
    );
  });
});
