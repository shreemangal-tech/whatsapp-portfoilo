import { randomUUID } from 'node:crypto';
import { conditionalTransaction } from '@clinic/firestore';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { db } from './helpers/whatsapp-fixture.js';
import { setup, expectedTerms } from './helpers/patient-appointment-fixture.js';
import { FirebaseScheduleService } from '../src/scheduling/schedule.service.js';
import { access } from './helpers/whatsapp-fixture.js';

async function configured() {
  const s = await setup(true);
  const targetDay = new Date(Date.parse(s.day) + 86400000)
    .toISOString()
    .slice(0, 10);
  const oldSession = (
    await s.queues.list(s.c.actor, s.c.clinicId, {
      doctorId: s.doctor.id,
      localDate: s.day,
    })
  )[0];
  const target = (
    await s.queues.list(s.c.actor, s.c.clinicId, {
      doctorId: s.doctor.id,
      localDate: targetDay,
    })
  )[0];
  if (!oldSession || !target) throw new Error('TEST_QUEUE_SESSIONS_REQUIRED');
  const queueBook = async (sourceId: string) =>
    conditionalTransaction(db, async (tx) => {
      const action = await s.plans.prepareQueueBook(
        tx,
        s.c.clinicId,
        sourceId,
        {
          queueSessionId: oldSession.id,
          serviceId: s.service.id,
          expectedTerms,
        },
      );
      const reply = await s.bots.prepare(tx, s.c.clinicId, sourceId, {
        type: 'TEXT',
        text: 'Synthetic queue booking',
      });
      action.apply();
      reply.apply();
      return action.appointment;
    });
  const booked = await queueBook(s.source.id);
  const moveSource = await s.ingest();
  const prepareMove = (
    tx: Parameters<typeof s.plans.prepareQueueMove>[0],
    sourceId = moveSource.id,
    appointmentId = booked.id,
    targetId = target.id,
  ) =>
    s.plans.prepareQueueMove(tx, s.c.clinicId, sourceId, {
      appointmentId,
      queueSessionId: targetId,
    });
  const move = (
    sourceId = moveSource.id,
    appointmentId = booked.id,
    targetId = target.id,
  ) =>
    conditionalTransaction(db, async (tx) => {
      const action = await prepareMove(tx, sourceId, appointmentId, targetId);
      const reply = await s.bots.prepare(tx, s.c.clinicId, sourceId, {
        type: 'TEXT',
        text: 'Synthetic queue move',
      });
      action.apply();
      reply.apply();
      return action.appointment;
    });
  const rows = async () => ({
    appointment: (await s.col('appointments').doc(booked.id).get()).data(),
    entries: (
      await s
        .col('tokenQueueEntries')
        .where('appointmentId', '==', booked.id)
        .get()
    ).docs.map((row) => row.data()),
    reminders: (
      await s.col('reminders').where('appointmentId', '==', booked.id).get()
    ).docs.map((row) => row.data()),
    target: (await s.col('tokenQueueSessions').doc(target.id).get()).data(),
    original: (
      await s.col('tokenQueueSessions').doc(oldSession.id).get()
    ).data(),
    events: (
      await s
        .col('appointmentEvents')
        .where('appointmentId', '==', booked.id)
        .get()
    ).docs.map((row) => row.data()),
  });
  const fillTarget = async (count: number) => {
    for (let index = 0; index < count; index++)
      await s.queues.book(s.c.actor, s.c.clinicId, {
        patientId: booked.patient.id,
        queueSessionId: target.id,
        serviceId: s.service.id,
      });
  };
  return {
    ...s,
    oldSession,
    target,
    targetDay,
    booked,
    moveSource,
    queueBook,
    prepareMove,
    move,
    rows,
    fillTarget,
  };
}

describe('verified patient queue session moves', () => {
  it('rejects a target belonging to another doctor in the same clinic', async () => {
    const s = await configured();
    const doctor = await s.catalog.createDoctor(s.c.actor, s.c.clinicId, {
      name: 'Synthetic second queue doctor',
      scheduleMode: 'CUSTOM',
      serviceIds: [s.service.id],
    });
    await new FirebaseScheduleService(db, access, s.now).replace(
      s.c.actor,
      s.c.clinicId,
      doctor.id,
      {
        weeklySchedules: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          startLocalTime: '09:00',
          endLocalTime: '12:00',
        })),
        breaks: [],
      },
    );
    await s.catalog.bookingMode(s.c.actor, s.c.clinicId, doctor.id, {
      bookingMode: 'TOKEN_QUEUE',
    });
    const session = (
      await s.queues.list(s.c.actor, s.c.clinicId, {
        doctorId: doctor.id,
        localDate: s.targetDay,
      })
    )[0];
    if (!session) throw new Error('TEST_SECOND_DOCTOR_SESSION_REQUIRED');
    const before = await s.rows();
    await expect(
      s.move(s.moveSource.id, s.booked.id, session.id),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' });
    expect(await s.rows()).toEqual(before);
  });

  it('uses the target clinic timezone and session start for reminder timing', async () => {
    const s = await configured();
    await s.root.update({ timezone: 'Asia/Kolkata' });
    const session = (
      await s.queues.list(s.c.actor, s.c.clinicId, {
        doctorId: s.doctor.id,
        localDate: s.targetDay,
      })
    )[0];
    if (!session) throw new Error('TEST_TIMEZONE_SESSION_REQUIRED');
    expect(session.id).not.toBe(s.target.id);
    const moved = await s.move(s.moveSource.id, s.booked.id, session.id);
    expect(moved).toMatchObject({
      timezone: 'Asia/Kolkata',
      startAt: s.targetDay + 'T03:30:00.000Z',
      tokenQueue: {
        queueSessionId: session.id,
        tokenNumber: 1,
        session: { timezone: 'Asia/Kolkata' },
      },
    });
    expect(
      (await s.rows()).reminders.find((row) => row.status === 'SCHEDULED')
        ?.scheduledFor,
    ).toBe(new Date(Date.parse(session.startsAt) - 86400000).toISOString());
  });

  it('rechecks inactive doctors and plan revocation before moving', async () => {
    const s = await configured();
    const batch = db.batch();
    batch.update(s.col('doctors').doc(s.doctor.id), { isActive: false });
    batch.update(s.root, { _queueMoveTestFence: randomUUID() });
    await batch.commit();
    const before = await s.rows();
    await expect(s.move()).rejects.toBeDefined();
    expect(await s.rows()).toEqual(before);
    const plan = await configured();
    await plan.root.update({ entitlementMode: 'RESTRICTED' });
    const planBefore = await plan.rows();
    await expect(plan.move()).rejects.toMatchObject({
      code: 'CLINIC_SUBSCRIPTION_INACTIVE',
    });
    expect(await plan.rows()).toEqual(planBefore);
  });

  it('rejects self-service after the original queue appointment begins', async () => {
    const s = await configured();
    s.advance(Date.parse(s.booked.startAt) - s.now().getTime());
    const source = await s.ingest();
    const before = await s.rows();
    await expect(s.move(source.id)).rejects.toMatchObject({
      code: 'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED',
    });
    expect(await s.rows()).toEqual(before);
  });

  it('keeps IDs/reference/quoted money and original counter, takes the next target token, and moves reminders', async () => {
    const s = await configured();
    await s.fillTarget(1);
    const before = await s.rows();
    const entryId = z.string().parse(before.entries[0]?.id);
    const batch = db.batch();
    batch.update(s.col('services').doc(s.service.id), { feeMinor: 45000 });
    batch.update(s.root, { _queueMoveTestFence: randomUUID() });
    await batch.commit();
    const moved = await s.move();
    expect(moved).toMatchObject({
      id: s.booked.id,
      bookingReference: s.booked.bookingReference,
      feeMinor: 35000,
      currency: 'INR',
      source: 'WHATSAPP_BOT',
      createdByUserId: null,
      startAt: s.targetDay + 'T09:30:00.000Z',
      tokenQueue: {
        queueSessionId: s.target.id,
        tokenNumber: 2,
        status: 'WAITING',
      },
    });
    const after = await s.rows();
    expect(after.entries).toHaveLength(1);
    expect(after.entries[0]).toMatchObject({
      id: entryId,
      appointmentId: s.booked.id,
      queueSessionId: s.target.id,
      tokenNumber: 2,
    });
    expect(after.original?.nextTokenNumber).toBe(
      before.original?.nextTokenNumber,
    );
    expect(after.target?.nextTokenNumber).toBe(3);
    expect(after.appointment?.tokenQueueSessionId).toBe(s.target.id);
    expect(
      after.events.find((row) => row.eventType === 'APPOINTMENT_RESCHEDULED'),
    ).toMatchObject({
      actorType: 'PATIENT',
      actorUserId: null,
      metadata: {
        fromQueueSessionId: s.oldSession.id,
        fromTokenNumber: 1,
        toQueueSessionId: s.target.id,
        toTokenNumber: 2,
        patientId: s.booked.patient.id,
        sourceAutomationJobId: s.moveSource.id,
      },
    });
    expect(
      after.reminders.map((row) => z.string().parse(row.status)).sort(),
    ).toEqual(['CANCELLED', 'SCHEDULED']);
    expect(
      after.reminders.find((row) => row.status === 'SCHEDULED')?.scheduledFor,
    ).toBe(new Date(Date.parse(s.target.startsAt) - 86400000).toISOString());
    expect(
      (await s.appointments.get(s.c.actor, s.c.clinicId, moved.id)).tokenQueue,
    ).toEqual(moved.tokenQueue);
    await expect(s.move()).rejects.toBeDefined();
    expect((await s.rows()).target?.nextTokenNumber).toBe(3);
  });

  it('rejects moving into the same session without changing anything', async () => {
    const s = await configured(),
      before = await s.rows();
    await expect(
      s.move(s.moveSource.id, s.booked.id, s.oldSession.id),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN_QUEUE_TRANSITION' });
    expect(await s.rows()).toEqual(before);
  });

  it.each(['CURRENT', 'CANCELLED'] as const)(
    'rejects a %s entry',
    async (status) => {
      const s = await configured();
      if (status === 'CURRENT')
        await s.queues.callFirst(s.c.actor, s.c.clinicId, s.oldSession.id);
      else
        await s.appointments.cancel(s.c.actor, s.c.clinicId, s.booked.id, {});
      const before = await s.rows();
      await expect(s.move()).rejects.toMatchObject({
        code: 'INVALID_TOKEN_QUEUE_TRANSITION',
      });
      expect(await s.rows()).toEqual(before);
    },
  );

  it('rejects another patient, foreign appointment and foreign target session', async () => {
    const s = await configured(),
      other = await s.ingest('14155550102'),
      foreign = await configured();
    const before = await s.rows();
    await expect(s.move(other.id)).rejects.toMatchObject({
      code: 'APPOINTMENT_NOT_FOUND',
    });
    await expect(
      s.move(s.moveSource.id, foreign.booked.id),
    ).rejects.toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });
    await expect(
      s.move(s.moveSource.id, s.booked.id, foreign.target.id),
    ).rejects.toMatchObject({ code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND' });
    expect(await s.rows()).toEqual(before);
  });

  it('rejects closed and stale targets without consuming the source or a token', async () => {
    const s = await configured();
    await s.queues.close(s.c.actor, s.c.clinicId, s.target.id);
    const before = await s.rows();
    await expect(s.move()).rejects.toMatchObject({
      code: 'TOKEN_QUEUE_CLOSED',
    });
    expect(await s.rows()).toEqual(before);
    const stale = await configured();
    await new FirebaseScheduleService(db, access, stale.now).replace(
      stale.c.actor,
      stale.c.clinicId,
      stale.doctor.id,
      {
        weeklySchedules: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          startLocalTime: '10:00',
          endLocalTime: '12:00',
        })),
        breaks: [],
      },
    );
    const beforeStale = await stale.rows();
    await expect(stale.move()).rejects.toMatchObject({
      code: 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
    });
    expect(await stale.rows()).toEqual(beforeStale);
    expect(
      (
        await db.doc('whatsappAutomationJobs/' + stale.moveSource.id).get()
      ).data()?.status,
    ).toBe('PENDING');
  });

  it('does not mutate the original booking or target counter when capacity is full', async () => {
    const s = await configured();
    await s.fillTarget(6);
    const before = await s.rows();
    await expect(s.move()).rejects.toMatchObject({
      code: 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
    });
    expect(await s.rows()).toEqual(before);
  });

  it('rolls back applied entry/counter/reminder/source/reply changes on a workflow failure', async () => {
    const s = await configured(),
      before = await s.rows();
    await expect(
      conditionalTransaction(db, async (tx) => {
        const action = await s.prepareMove(tx);
        const reply = await s.bots.prepare(tx, s.c.clinicId, s.moveSource.id, {
          type: 'TEXT',
          text: 'Synthetic queue move',
        });
        action.apply();
        reply.apply();
        throw new Error('TEST_QUEUE_MOVE_ABORT');
      }),
    ).rejects.toThrow('TEST_QUEUE_MOVE_ABORT');
    expect(await s.rows()).toEqual(before);
    expect(
      (await db.doc('whatsappAutomationReplies/' + s.moveSource.id).get())
        .exists,
    ).toBe(false);
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.moveSource.id).get()).data()
        ?.status,
    ).toBe('PENDING');
  });

  it('allocates distinct target tokens when two patients move concurrently', async () => {
    const s = await configured(),
      second = await s.ingest('14155550102');
    const secondBooking = await s.queueBook(second.id),
      secondMove = await s.ingest('14155550102');
    const moved = await Promise.all([
      s.move(),
      s.move(secondMove.id, secondBooking.id),
    ]);
    expect(moved.map((row) => row.tokenQueue?.tokenNumber).sort()).toEqual([
      1, 2,
    ]);
    expect((await s.rows()).target?.nextTokenNumber).toBe(3);
    expect((await s.rows()).original?.nextTokenNumber).toBe(3);
    expect(new Set(moved.map((row) => row.startAt)).size).toBe(2);
  });

  it('arbitrates a patient move racing a staff booking for the last target interval', async () => {
    const s = await configured();
    await s.fillTarget(5);
    const results = await Promise.allSettled([
      s.move(),
      s.queues.book(s.c.actor, s.c.clinicId, {
        patientId: s.booked.patient.id,
        queueSessionId: s.target.id,
        serviceId: s.service.id,
      }),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    const after = await s.rows();
    expect(after.target?.nextTokenNumber).toBe(7);
    expect(
      (
        await s
          .col('tokenQueueEntries')
          .where('queueSessionId', '==', s.target.id)
          .get()
      ).size,
    ).toBe(6);
    if (results[0].status === 'rejected') {
      expect(after.appointment?.tokenQueueSessionId).toBe(s.oldSession.id);
      expect(
        (await db.doc('whatsappAutomationJobs/' + s.moveSource.id).get()).data()
          ?.status,
      ).toBe('PENDING');
    }
  });

  it('rejects final-commit takeover and leaves the original queue intact', async () => {
    const s = await configured(),
      before = await s.rows();
    let changed = false;
    await expect(
      conditionalTransaction(db, async (tx) => {
        const action = await s.prepareMove(tx);
        const reply = await s.bots.prepare(tx, s.c.clinicId, s.moveSource.id, {
          type: 'TEXT',
          text: 'Synthetic queue move',
        });
        if (!changed) {
          changed = true;
          const batch = db.batch();
          batch.update(
            s.col('conversations').doc(s.moveSource.conversationId),
            { mode: 'HUMAN', automationEpoch: randomUUID() },
          );
          batch.update(s.root, { _queueMoveTestFence: randomUUID() });
          await batch.commit();
        }
        action.apply();
        reply.apply();
      }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_MODE_CHANGED' });
    expect(await s.rows()).toEqual(before);
  });

  it('rejects mismatched counters and strict-input patient injection', async () => {
    const s = await configured();
    await s.fillTarget(1);
    await s
      .col('tokenQueueSessions')
      .doc(s.target.id)
      .update({ nextTokenNumber: 1 });
    await expect(s.move()).rejects.toMatchObject({
      code: 'TOKEN_QUEUE_INCONSISTENT',
    });
    await expect(
      conditionalTransaction(db, (tx) =>
        s.plans.prepareQueueMove(tx, s.c.clinicId, s.moveSource.id, {
          appointmentId: s.booked.id,
          queueSessionId: s.target.id,
          patientId: s.booked.patient.id,
        }),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_APPOINTMENT_INPUT' });
  });
});
