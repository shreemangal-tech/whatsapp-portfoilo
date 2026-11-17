import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { db, access } from './helpers/whatsapp-fixture.js';
import { configured } from './helpers/workflow-fixture.js';
import { workflowStateSchema } from '../src/whatsapp/workflow-grants.js';
import { automationJobSchema } from '../src/whatsapp/message-records.js';
import { FirebaseConversationControlService } from '../src/whatsapp/conversation-control.service.js';
describe('ordered native booking workflow', () => {
  it('blocks an old pending confirmation across takeover/resume and accepts fresh input in the new BOT epoch', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    const pending = await s.ingest('14155550101', {
      actionId: s.token(prompt.message, 'Confirm booking'),
    });
    const controls = new FirebaseConversationControlService(db, access, s.now);
    await controls.changeMode(
      s.c.actor,
      s.c.clinicId,
      s.source.conversationId,
      'HUMAN',
      {},
    );
    await controls.changeMode(
      s.c.actor,
      s.c.clinicId,
      s.source.conversationId,
      'BOT',
      {},
    );
    expect((await s.executor.run(pending.id)).status).toBe('SUPPRESSED');
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationReplies/' + pending.id).get()).exists,
    ).toBe(false);
    const fresh = await s.send({ text: 'hi' });
    expect(fresh.message.type).toBe('INTERACTIVE');
    expect(s.choices(fresh.message).map((row) => row.title)).toContain(
      'Book Appointment',
    );
  });

  it('invalidates old confirm buttons when navigating back and asking for current details', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    const back = await s.send({ text: 'back' });
    expect(s.choices(back.message).map((row) => row.title)).toContain('09:00');
    await s.pick(prompt.message, 'Confirm booking');
    expect((await s.col('appointments').get()).empty).toBe(true);
    const next = await s.pick(back.message, '09:00');
    await s.pick(next.message, 'Confirm booking');
    expect((await s.col('appointments').get()).size).toBe(1);
  });

  it('re-prompts after a doctor switches booking mode instead of consuming stale confirmation', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    await s.catalog.bookingMode(s.c.actor, s.c.clinicId, s.doctor.id, {
      bookingMode: 'TOKEN_QUEUE',
    });
    const result = await s.pick(prompt.message, 'Confirm booking');
    expect(
      result.message.type === 'INTERACTIVE' ? result.message.body : '',
    ).toContain('booking mode changed');
    expect((await s.col('appointments').get()).empty).toBe(true);
  });

  it('keeps non-BMP labels within provider limits without splitting Unicode characters', async () => {
    const s = await configured();
    const service = await s.catalog.createService(s.c.actor, s.c.clinicId, {
      name: '😀'.repeat(20),
      durationMinutes: 30,
      feeMinor: 35000,
    });
    await s.catalog.replaceServiceDoctors(s.c.actor, s.c.clinicId, service.id, {
      doctors: [{ doctorId: s.doctor.id }],
    });
    const result = await s.pick(s.initial, 'Book Appointment');
    const label = s
      .choices(result.message)
      .find((row) => row.title.includes('😀'));
    expect(label?.title).toBe('😀'.repeat(12));
    expect(label?.title.length).toBe(24);
    if (!label) throw new Error('TEST_UNICODE_SERVICE_MISSING');
    const next = await s.send({ actionId: label.id });
    expect(s.choices(next.message).map((row) => row.title)).toContain(
      s.doctor.name,
    );
  });

  it('arbitrates independently confirmed patients competing for the same slot', async () => {
    const s = await configured();
    const second = await s.ingest('14155550102', { text: 'hi' });
    const initial = await s.run(second.id);
    const firstPrompt = await s.confirmation(),
      secondPrompt = await s.confirmation(initial, '14155550102');
    const first = await s.ingest('14155550101', {
      actionId: s.token(firstPrompt.message, 'Confirm booking'),
    });
    const other = await s.ingest('14155550102', {
      actionId: s.token(secondPrompt.message, 'Confirm booking'),
    });
    const results = await Promise.all([
      s.executor.run(first.id),
      s.executor.run(other.id),
    ]);
    expect(results.map((row) => row.status)).toEqual([
      'PROCESSED',
      'PROCESSED',
    ]);
    expect((await s.col('appointments').get()).size).toBe(1);
    const bodies = await Promise.all([s.read(first.id), s.read(other.id)]);
    expect(
      bodies.filter(
        (row) =>
          row.type === 'INTERACTIVE' &&
          row.body.includes('Appointment confirmed.'),
      ),
    ).toHaveLength(1);
    expect(
      bodies.filter(
        (row) =>
          row.type === 'INTERACTIVE' &&
          row.body.includes('no longer available'),
      ),
    ).toHaveLength(1);
  });

  it('makes concurrent execution of one signed confirmation idempotent', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    const source = await s.ingest('14155550101', {
      actionId: s.token(prompt.message, 'Confirm booking'),
    });
    const results = await Promise.all([
      s.executor.run(source.id),
      s.executor.run(source.id),
    ]);
    expect(results.map((row) => row.status).sort()).toEqual([
      'PROCESSED',
      'SETTLED',
    ]);
    expect((await s.col('appointments').get()).size).toBe(1);
    expect((await s.col('appointmentEvents').get()).size).toBe(1);
  });

  it('paginates the full service catalog without exceeding provider row limits', async () => {
    const s = await configured();
    for (let index = 0; index < 10; index++) {
      const service = await s.catalog.createService(s.c.actor, s.c.clinicId, {
        name: 'Synthetic service ' + String(index).padStart(2, '0'),
        durationMinutes: 30,
        feeMinor: 35000,
      });
      await s.catalog.replaceServiceDoctors(
        s.c.actor,
        s.c.clinicId,
        service.id,
        { doctors: [{ doctorId: s.doctor.id }] },
      );
    }
    const first = await s.pick(s.initial, 'Book Appointment');
    const names = new Set(
      s
        .choices(first.message)
        .filter((row) => row.title !== 'More')
        .map((row) => row.title),
    );
    expect(s.choices(first.message).length).toBeLessThanOrEqual(10);
    const second = await s.pick(first.message, 'More');
    for (const row of s.choices(second.message))
      if (row.title !== 'Previous') names.add(row.title);
    expect(s.choices(second.message).length).toBeLessThanOrEqual(10);
    expect(names.size).toBe(11);
    const previous = await s.pick(second.message, 'Previous');
    expect(s.choices(previous.message).map((row) => row.title)).toEqual(
      s.choices(first.message).map((row) => row.title),
    );
  });

  it.each([false, true])(
    'books only after the current signed confirmation (queue=%s)',
    async (queue) => {
      const s = await configured(queue),
        prompt = await s.confirmation();
      expect((await s.col('appointments').get()).empty).toBe(true);
      const booked = await s.pick(prompt.message, 'Confirm booking');
      const rows = await s.col('appointments').get();
      expect(rows.size).toBe(1);
      expect(rows.docs[0]?.data()).toMatchObject({
        source: 'WHATSAPP_BOT',
        createdByUserId: null,
        status: 'CONFIRMED',
        feeMinor: 35000,
        bookingMode: queue ? 'TOKEN_QUEUE' : 'TIME_SLOT',
      });
      expect(
        (await s.col('reminders').get()).docs.map(
          (row) => row.data().status as unknown,
        ),
      ).toEqual(['SCHEDULED']);
      expect(
        booked.message.type === 'INTERACTIVE' ? booked.message.body : '',
      ).toContain('Reference:');
      expect((await s.executor.run(booked.job.id)).status).toBe('SETTLED');
      expect((await s.col('appointments').get()).size).toBe(1);
      expect((await s.col('tokenQueueEntries').get()).size).toBe(queue ? 1 : 0);
    },
  );

  // This scenario builds three confirmation drafts against the emulator.
  it(
    'does not accept plain text, forged, foreign or replaced-draft confirmation buttons',
    { timeout: 45_000 },
    async () => {
      const s = await configured(),
        old = await s.confirmation();
      const oldToken = s.token(old.message, 'Confirm booking');
      await s.send({ text: 'confirm' });
      await s.send({
        actionId: oldToken.slice(0, -1) + (oldToken.endsWith('A') ? 'B' : 'A'),
      });
      expect((await s.col('appointments').get()).empty).toBe(true);
      const restart = await s.send({ text: 'menu' });
      const current = await s.confirmation(restart.message);
      await s.send({ actionId: oldToken });
      expect((await s.col('appointments').get()).empty).toBe(true);
      const other = await configured(),
        foreign = await other.confirmation();
      await s.send({
        actionId: other.token(foreign.message, 'Confirm booking'),
      });
      expect((await s.col('appointments').get()).empty).toBe(true);
      await s.pick(current.message, 'Confirm booking');
      expect((await s.col('appointments').get()).size).toBe(1);
    },
  );

  it('requires fresh confirmation after prices change and rejects the old button', async () => {
    const s = await configured(),
      old = await s.confirmation();
    const batch = db.batch();
    batch.update(s.col('services').doc(s.service.id), { feeMinor: 36000 });
    batch.update(s.root, { _workflowTestFence: randomUUID() });
    await batch.commit();
    const current = await s.pick(old.message, 'Confirm booking');
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect(
      current.message.type === 'INTERACTIVE' ? current.message.body : '',
    ).toContain('details changed');
    await s.pick(old.message, 'Confirm booking');
    expect((await s.col('appointments').get()).empty).toBe(true);
    await s.pick(current.message, 'Confirm booking');
    expect((await s.col('appointments').get()).docs[0]?.data().feeMinor).toBe(
      36000,
    );
  });

  it('re-prompts instead of booking when another appointment takes the confirmed slot', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    const state = workflowStateSchema.parse(
      (await s.col('workflowStates').doc(s.source.conversationId).get()).data(),
    );
    await s.appointments.create(s.c.actor, s.c.clinicId, {
      patientId: state.patientId,
      doctorId: s.doctor.id,
      serviceId: s.service.id,
      startAt: state.context.bookingDraft.slotStart,
    });
    const result = await s.pick(prompt.message, 'Confirm booking');
    expect(
      result.message.type === 'INTERACTIVE' ? result.message.body : '',
    ).toContain('no longer available');
    expect((await s.col('appointments').get()).size).toBe(1);
    expect((await s.col('appointments').get()).docs[0]?.data().source).toBe(
      'ADMIN',
    );
  });

  it('serializes backlogged inputs by enqueue time despite newer conversation projection revisions', async () => {
    const s = await configured();
    const first = await s.ingest('14155550101', { text: 'book appointment' });
    const second = await s.ingest('14155550101', { text: 'hi' });
    expect(await s.executor.run(second.id)).toMatchObject({
      status: 'WAITING',
      headId: first.id,
    });
    await s.run(first.id);
    expect(
      (await s.col('conversations').doc(s.source.conversationId).get()).data()
        ?.botState,
    ).toBe('BOOK_SERVICE');
    await s.run(second.id);
    expect(
      (await s.col('conversations').doc(s.source.conversationId).get()).data()
        ?.botState,
    ).toBe('ROOT_MENU');
    expect(
      (await db.doc('whatsappAutomationJobs/' + first.id).get()).data()?.status,
    ).toBe('PROCESSED');
  });

  it('normalizes legacy pending inputs in bounded pages using actual document creation time before consuming any', async () => {
    const s = await configured();
    const jobs = [
      await s.ingest('14155550101', { text: 'hi' }),
      await s.ingest('14155550101', { text: 'book appointment' }),
      await s.ingest('14155550101', { text: 'menu' }),
    ] as const;
    const batch = db.batch();
    for (const job of jobs)
      batch.update(db.doc('whatsappAutomationJobs/' + job.id), {
        queueVersion: FieldValue.delete(),
        queuedAt: FieldValue.delete(),
      });
    batch.update(s.root, { _workflowTestFence: randomUUID() });
    await batch.commit();
    expect((await s.executor.run(jobs[2].id)).status).toBe('MIGRATING');
    expect((await s.executor.run(jobs[2].id)).status).toBe('MIGRATING');
    expect(await s.executor.run(jobs[2].id)).toMatchObject({
      status: 'WAITING',
      headId: jobs[0].id,
    });
    for (const job of jobs) {
      const doc = await db.doc('whatsappAutomationJobs/' + job.id).get();
      if (!doc.createTime) throw new Error('TEST_SOURCE_CREATION_TIME_MISSING');
      expect(
        automationJobSchema.parse(doc.data()).queuedAt?.isEqual(doc.createTime),
      ).toBe(true);
      await s.run(job.id);
    }
  });

  it('does not skip a corrupt versioned input missing its enqueue timestamp', async () => {
    const s = await configured();
    const first = await s.ingest(),
      second = await s.ingest();
    await db
      .doc('whatsappAutomationJobs/' + first.id)
      .update({ queuedAt: FieldValue.delete() });
    await expect(s.executor.run(second.id)).rejects.toThrow(
      'WORKFLOW_QUEUE_INCONSISTENT',
    );
    expect(
      (await db.doc('whatsappAutomationJobs/' + second.id).get()).data()
        ?.status,
    ).toBe('PENDING');
  });

  it('suppresses an input after human takeover without a response or booking', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    const job = await s.ingest('14155550101', {
      actionId: s.token(prompt.message, 'Confirm booking'),
    });
    await s
      .col('conversations')
      .doc(s.source.conversationId)
      .update({ mode: 'HUMAN', automationEpoch: randomUUID() });
    expect((await s.executor.run(job.id)).status).toBe('SUPPRESSED');
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationReplies/' + job.id).get()).exists,
    ).toBe(false);
  });

  it('rejects an expired confirmation and restarts after real input inactivity', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    s.advance(31 * 60000);
    await s.pick(prompt.message, 'Confirm booking');
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect(
      (await s.col('conversations').doc(s.source.conversationId).get()).data()
        ?.botState,
    ).toBe('ROOT_MENU');
  });

  it('rolls back a workflow crash after booking writes and retries the same confirmation once', async () => {
    const s = await configured(),
      prompt = await s.confirmation();
    const job = await s.ingest('14155550101', {
      actionId: s.token(prompt.message, 'Confirm booking'),
    });
    const prepare = s.flow.prepare.bind(s.flow);
    const spy = vi
      .spyOn(s.flow, 'prepare')
      .mockImplementationOnce(async (...args) => {
        const result = await prepare(...args);
        return {
          ...result,
          apply: () => {
            result.apply();
            throw new Error('TEST_BOOKING_WORKFLOW_CRASH');
          },
        };
      });
    try {
      await expect(s.executor.run(job.id)).rejects.toThrow(
        'TEST_BOOKING_WORKFLOW_CRASH',
      );
    } finally {
      spy.mockRestore();
    }
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect((await s.col('reminders').get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationReplies/' + job.id).get()).exists,
    ).toBe(false);
    await s.run(job.id);
    expect((await s.col('appointments').get()).size).toBe(1);
  });
});
