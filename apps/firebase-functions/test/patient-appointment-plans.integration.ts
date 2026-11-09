import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { conditionalTransaction } from '@clinic/firestore';
import { db } from './helpers/whatsapp-fixture.js';
import { setup, expectedTerms } from './helpers/patient-appointment-fixture.js';
describe('verified patient appointment domain plans', () => {
  it('revalidates current BOT authority when takeover races the final commit', async () => {
    const s = await setup();
    let changed = false;
    await expect(
      conditionalTransaction(db, async (tx) => {
        const action = await s.plans.prepareBook(
          tx,
          s.c.clinicId,
          s.source.id,
          s.booking,
        );
        const reply = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
          type: 'TEXT',
          text: 'Synthetic confirmation',
        });
        if (!changed) {
          changed = true;
          const batch = db.batch();
          batch.update(s.col('conversations').doc(s.source.conversationId), {
            mode: 'HUMAN',
            automationEpoch: randomUUID(),
          });
          batch.update(s.root, { _patientPlanTestFence: randomUUID() });
          await batch.commit();
        }
        action.apply();
        reply.apply();
      }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_MODE_CHANGED' });
    expect(changed).toBe(true);
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationReplies/' + s.source.id).get()).exists,
    ).toBe(false);
  });

  it('rolls back all staged domain and reply writes when the caller aborts', async () => {
    const s = await setup();
    await expect(
      conditionalTransaction(db, async (tx) => {
        const action = await s.plans.prepareBook(
          tx,
          s.c.clinicId,
          s.source.id,
          s.booking,
        );
        const reply = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
          type: 'TEXT',
          text: 'Synthetic confirmation',
        });
        action.apply();
        reply.apply();
        throw new Error('TEST_WORKFLOW_ABORT');
      }),
    ).rejects.toThrow('TEST_WORKFLOW_ABORT');
    for (const name of [
      'appointments',
      'appointmentEvents',
      'reminders',
      'appointmentReferences',
    ])
      expect((await s.col(name).get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
        ?.status,
    ).toBe('PENDING');
    expect(
      (await db.doc('whatsappAutomationReplies/' + s.source.id).get()).exists,
    ).toBe(false);
    expect(
      (
        await db
          .collection('whatsappOutboundJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
  });

  it('rejects fresh price changes and inactive clinics without consuming the source', async () => {
    const s = await setup();
    const batch = db.batch();
    batch.update(s.col('services').doc(s.service.id), { feeMinor: 36000 });
    batch.update(s.root, { _patientPlanTestFence: randomUUID() });
    await batch.commit();
    await expect(s.book()).rejects.toMatchObject({
      code: 'BOOKING_TERMS_CHANGED',
    });
    await s.root.update({ status: 'SUSPENDED' });
    await expect(s.book()).rejects.toMatchObject({
      code: 'CLINIC_UNAVAILABLE',
    });
    expect((await s.col('appointments').get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
        ?.status,
    ).toBe('PENDING');
  });

  it('commits only one action for two concurrent attempts using the same source', async () => {
    const s = await setup();
    const results = await Promise.allSettled([s.book(), s.book()]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect((await s.col('appointments').get()).size).toBe(1);
    expect((await s.col('appointmentEvents').get()).size).toBe(1);
    expect(
      (
        await db
          .collection('whatsappOutboundJobs')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).size,
    ).toBe(1);
  });

  it('books with patient attribution, reminders and source/reply atomically without staff authority', async () => {
    const s = await setup();
    await db
      .doc(`authSessions/${s.c.sid}`)
      .update({ revokedAt: s.now().toISOString() });
    await s.col('members').doc(s.c.uid).update({ status: 'SUSPENDED' });
    const booked = await s.book();
    expect(booked).toMatchObject({
      source: 'WHATSAPP_BOT',
      createdByUserId: null,
      status: 'CONFIRMED',
    });
    expect(booked.events[0]).toMatchObject({
      actorType: 'PATIENT',
      actorUserId: null,
      metadata: {
        patientId: booked.patient.id,
        sourceAutomationJobId: s.source.id,
      },
    });
    expect(
      (
        await s.col('auditLogs').where('entityId', '==', booked.id).get()
      ).docs[0]?.data(),
    ).toMatchObject({ actorType: 'PATIENT', actorUserId: null });
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', booked.id).get()
      ).docs.map((row) => z.string().parse(row.data().status)),
    ).toEqual(['SCHEDULED']);
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data(),
    ).toMatchObject({ status: 'PROCESSED', workPending: false });
    expect(
      (await db.doc('whatsappAutomationReplies/' + s.source.id).get()).exists,
    ).toBe(true);
    await expect(s.book()).rejects.toBeDefined();
    expect((await s.col('appointments').get()).size).toBe(1);
  });

  it.each([
    { currency: 'USD', durationMinutes: 30, feeMinor: 35000 },
    { currency: 'INR', durationMinutes: 60, feeMinor: 35000 },
    { currency: 'INR', durationMinutes: 30, feeMinor: 1 },
  ])(
    'rejects changed quoted terms without consuming the input: %j',
    async (terms) => {
      const s = await setup();
      await expect(
        s.book(s.source.id, { ...s.booking, expectedTerms: terms }),
      ).rejects.toMatchObject({ code: 'BOOKING_TERMS_CHANGED' });
      expect((await s.col('appointments').get()).empty).toBe(true);
      expect(
        (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
          ?.status,
      ).toBe('PENDING');
      expect(
        (await db.doc('whatsappAutomationReplies/' + s.source.id).get()).exists,
      ).toBe(false);
    },
  );

  it('rejects patient/actor injection and missing confirmation terms', async () => {
    const s = await setup();
    for (const raw of [
      { ...s.booking, patientId: randomUUID() },
      { ...s.booking, actorUserId: s.c.uid },
      { ...s.booking, expectedTerms: undefined },
    ]) {
      await expect(s.book(s.source.id, raw)).rejects.toMatchObject({
        code: 'INVALID_APPOINTMENT_INPUT',
      });
    }
    expect((await s.col('appointments').get()).empty).toBe(true);
  });

  it('rolls back domain writes when reply validation fails', async () => {
    const s = await setup();
    await expect(
      conditionalTransaction(db, async (tx) => {
        const action = await s.plans.prepareBook(
          tx,
          s.c.clinicId,
          s.source.id,
          s.booking,
        );
        const reply = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
          type: 'TEXT',
          text: '',
        });
        action.apply();
        reply.apply();
      }),
    ).rejects.toBeDefined();
    for (const name of [
      'appointments',
      'appointmentEvents',
      'reminders',
      'appointmentReferences',
    ])
      expect((await s.col(name).get()).empty).toBe(true);
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
        ?.status,
    ).toBe('PENDING');
  });

  it('prevents two independently verified patients booking the same slot', async () => {
    const s = await setup(),
      other = await s.ingest('14155550102');
    const results = await Promise.allSettled([s.book(), s.book(other.id)]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect((await s.col('appointments').get()).size).toBe(1);
    expect((await s.col('appointmentEvents').get()).size).toBe(1);
    const sources = await db
      .collection('whatsappAutomationJobs')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    expect(
      sources.docs.filter((row) => row.data().status === 'PROCESSED'),
    ).toHaveLength(1);
  });

  it('atomically moves and cancels the patient booking and invalidates old reminders', async () => {
    const s = await setup(),
      booked = await s.book();
    const moveSource = await s.ingest();
    const moved = await conditionalTransaction(db, async (tx) => {
      const action = await s.plans.prepareMove(
        tx,
        s.c.clinicId,
        moveSource.id,
        { appointmentId: booked.id, startAt: s.day + 'T10:00:00.000Z' },
      );
      const reply = await s.bots.prepare(tx, s.c.clinicId, moveSource.id, {
        type: 'TEXT',
        text: 'Synthetic move confirmation',
      });
      action.apply();
      reply.apply();
      return action.appointment;
    });
    expect(moved).toMatchObject({
      id: booked.id,
      startAt: s.day + 'T10:00:00.000Z',
      feeMinor: booked.feeMinor,
    });
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', booked.id).get()
      ).docs
        .map((row) => z.string().parse(row.data().status))
        .sort(),
    ).toEqual(['CANCELLED', 'SCHEDULED']);
    const cancelSource = await s.ingest();
    await conditionalTransaction(db, async (tx) => {
      const action = await s.plans.prepareCancel(
        tx,
        s.c.clinicId,
        cancelSource.id,
        { appointmentId: booked.id, reason: 'Changed plans' },
      );
      const reply = await s.bots.prepare(tx, s.c.clinicId, cancelSource.id, {
        type: 'TEXT',
        text: 'Synthetic cancellation confirmation',
      });
      action.apply();
      reply.apply();
    });
    expect(
      (await s.col('appointments').doc(booked.id).get()).data(),
    ).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Changed plans',
    });
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', booked.id).get()
      ).docs.every((row) => row.data().status === 'CANCELLED'),
    ).toBe(true);
  });

  it('rejects another patient and same-phone foreign clinic appointment IDs', async () => {
    const s = await setup(),
      booked = await s.book(),
      other = await s.ingest('14155550102');
    for (const method of ['prepareMove', 'prepareCancel'] as const) {
      await expect(
        conditionalTransaction(db, (tx) =>
          s.plans[method](tx, s.c.clinicId, other.id, {
            appointmentId: booked.id,
            ...(method === 'prepareMove'
              ? { startAt: s.day + 'T10:00:00.000Z' }
              : {}),
          }),
        ),
      ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    }
    const foreign = await setup();
    await expect(
      conditionalTransaction(db, (tx) =>
        foreign.plans.prepareCancel(tx, foreign.c.clinicId, foreign.source.id, {
          appointmentId: booked.id,
        }),
      ),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    await expect(
      conditionalTransaction(db, (tx) =>
        s.plans.prepareCancel(tx, foreign.c.clinicId, other.id, {
          appointmentId: booked.id,
        }),
      ),
    ).rejects.toBeDefined();
    expect(
      (await s.col('appointments').doc(booked.id).get()).data()?.status,
    ).toBe('CONFIRMED');
  });

  it('rejects new self-service changes after the original appointment has started', async () => {
    const s = await setup(),
      booked = await s.book();
    s.advance(Date.parse(s.startAt) - s.now().getTime());
    const source = await s.ingest();
    await expect(
      conditionalTransaction(db, (tx) =>
        s.plans.prepareCancel(tx, s.c.clinicId, source.id, {
          appointmentId: booked.id,
        }),
      ),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED' });
  });

  it('allocates a queue token and cancels its linked entry through the same patient plans', async () => {
    const s = await setup(true);
    const session = (
      await s.queues.list(s.c.actor, s.c.clinicId, {
        doctorId: s.doctor.id,
        localDate: s.day,
      })
    )[0];
    if (!session) throw new Error('TEST_QUEUE_SESSION_REQUIRED');
    const booked = await conditionalTransaction(db, async (tx) => {
      const action = await s.plans.prepareQueueBook(
        tx,
        s.c.clinicId,
        s.source.id,
        { queueSessionId: session.id, serviceId: s.service.id, expectedTerms },
      );
      const reply = await s.bots.prepare(tx, s.c.clinicId, s.source.id, {
        type: 'TEXT',
        text: 'Synthetic token confirmation',
      });
      action.apply();
      reply.apply();
      return action.appointment;
    });
    expect(booked).toMatchObject({
      bookingMode: 'TOKEN_QUEUE',
      source: 'WHATSAPP_BOT',
      createdByUserId: null,
    });
    const entries = await s
      .col('tokenQueueEntries')
      .where('appointmentId', '==', booked.id)
      .get();
    expect(entries.docs[0]?.data()).toMatchObject({
      tokenNumber: 1,
      status: 'WAITING',
    });
    const source = await s.ingest();
    await conditionalTransaction(db, async (tx) => {
      const action = await s.plans.prepareCancel(tx, s.c.clinicId, source.id, {
        appointmentId: booked.id,
      });
      const reply = await s.bots.prepare(tx, s.c.clinicId, source.id, {
        type: 'TEXT',
        text: 'Synthetic token cancellation',
      });
      action.apply();
      reply.apply();
    });
    expect((await entries.docs[0]?.ref.get())?.data()?.status).toBe(
      'CANCELLED',
    );
  });
});
