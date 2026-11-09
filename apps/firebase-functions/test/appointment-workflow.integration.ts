import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SessionMessageContent } from '@clinic/whatsapp';
import { db } from './helpers/whatsapp-fixture.js';
import { configured } from './helpers/workflow-fixture.js';
import { nativeAppointmentSchema } from '../src/appointments/appointment-records.js';
import { workflowStateSchema } from '../src/whatsapp/workflow-grants.js';
import { planFeatureKeyValues } from '@clinic/contracts';
import {
  planRecordSchema,
  subscriptionRecordSchema,
} from '../src/billing/billing-records.js';

const body = (message: SessionMessageContent) =>
  message.type === 'TEXT' ? message.text : message.body;
async function upcoming(queue = false) {
  const s = await configured(queue, true);
  const confirmation = await s.confirmation();
  const booked = await s.pick(confirmation.message, 'Confirm booking');
  const doc = (await s.col('appointments').get()).docs[0];
  if (!doc) throw new Error('TEST_BOOKED_APPOINTMENT_MISSING');
  const record = async () =>
    nativeAppointmentSchema.parse((await doc.ref.get()).data());
  const my = async (from = booked.message, phone = '14155550101') =>
    s.pick(from, 'My appointments', phone);
  const select = async () => {
    const list = await my();
    const first = s.choices(list.message)[0];
    if (!first) throw new Error('TEST_UPCOMING_CHOICE_MISSING');
    return s.send({ actionId: first.id });
  };
  const details = await select();
  const cancel = () => s.pick(details.message, 'Cancel appointment');
  const move = async (date = s.day, time = '10:00') => {
    const dates = await s.pick(details.message, 'Reschedule');
    const times = await s.pick(dates.message, date);
    const choice = queue
      ? s.choices(times.message)[0]
      : s.choices(times.message).find((row) => row.title === time);
    if (!choice) throw new Error('TEST_MOVE_DESTINATION_MISSING');
    return s.send({ actionId: choice.id });
  };
  return { ...s, booked, details, record, my, select, cancel, move };
}

describe('verified patient appointment conversation', () => {
  it('rechecks a staff change racing the final cancellation commit', async () => {
    const s = await upcoming(),
      before = await s.record(),
      confirm = await s.cancel();
    const source = await s.ingest('14155550101', {
      actionId: s.token(confirm.message, 'Confirm cancellation'),
    });
    let changed = false;
    const prepare = s.appointmentWorkflow.prepare.bind(s.appointmentWorkflow);
    const spy = vi
      .spyOn(s.appointmentWorkflow, 'prepare')
      .mockImplementation(async (...args) => {
        const result = await prepare(...args);
        if (!changed) {
          changed = true;
          await s.appointments.reschedule(s.c.actor, s.c.clinicId, before.id, {
            startAt: s.day + 'T10:00:00.000Z',
          });
        }
        return result;
      });
    let response: SessionMessageContent;
    try {
      response = await s.run(source.id);
    } finally {
      spy.mockRestore();
    }
    expect(changed).toBe(true);
    expect(body(response)).toContain('details changed');
    expect(await s.record()).toMatchObject({
      status: 'CONFIRMED',
      startAt: s.day + 'T10:00:00.000Z',
    });
    expect(
      (await s.col('appointmentEvents').get()).docs.filter(
        (doc) => doc.data().eventType === 'APPOINTMENT_CANCELLED',
      ),
    ).toHaveLength(0);
  });

  it('hides queue moves after queue entitlement is removed while permitting an owned cancellation', async () => {
    const s = await upcoming(true),
      id = randomUUID(),
      now = s.now().toISOString();
    const plan = db.doc('plans/' + id),
      subscription = db.doc('clinicSubscriptions/' + s.c.clinicId);
    const batch = db.batch();
    batch.create(
      plan,
      planRecordSchema.parse({
        id,
        name: 'Synthetic appointment-only queue restriction',
        code: 'SYNTHETIC_' + id.replaceAll('-', '').toUpperCase(),
        description: null,
        priceMinor: 0,
        currency: 'INR',
        billingPeriod: 'MONTHLY',
        doctorLimit: 10,
        receptionistLimit: 10,
        isActive: true,
        features: planFeatureKeyValues.filter(
          (feature) => feature !== 'token_queue',
        ),
        createdAt: now,
        updatedAt: now,
        assignmentCount: 1,
        deletedAt: null,
      }),
    );
    batch.create(
      subscription,
      subscriptionRecordSchema.parse({
        id: randomUUID(),
        clinicId: s.c.clinicId,
        planId: id,
        agreedPriceMinor: 0,
        currency: 'INR',
        startsAt: new Date(s.now().getTime() - 3600000).toISOString(),
        endsAt: new Date(s.now().getTime() + 86400000).toISOString(),
        status: 'ACTIVE',
        doctorLimitOverride: null,
        receptionistLimitOverride: null,
        createdAt: now,
        updatedAt: now,
      }),
    );
    batch.update(s.root, { _appointmentWorkflowTestFence: randomUUID() });
    await batch.commit();
    try {
      const result = await s.pick(s.details.message, 'Reschedule');
      expect(s.choices(result.message).map((row) => row.title)).not.toContain(
        'Reschedule',
      );
      const confirm = await s.pick(result.message, 'Cancel appointment');
      await s.pick(confirm.message, 'Confirm cancellation');
      expect((await s.record()).status).toBe('CANCELLED');
    } finally {
      const cleanup = db.batch();
      cleanup.delete(subscription);
      cleanup.delete(plan);
      await cleanup.commit();
    }
  });

  it.each([false, true])(
    'requires explicit current cancellation and changes reminders/queue atomically (queue=%s)',
    async (queue) => {
      const s = await upcoming(queue),
        before = await s.record(),
        confirm = await s.cancel();
      await db
        .doc('authSessions/' + s.c.sid)
        .update({ revokedAt: s.now().toISOString() });
      await s.send({ text: 'confirm' });
      expect((await s.record()).status).toBe('CONFIRMED');
      const result = await s.pick(confirm.message, 'Confirm cancellation');
      expect(body(result.message)).toContain('cancelled');
      expect((await s.record()).status).toBe('CANCELLED');
      expect(
        (
          await s.col('reminders').where('appointmentId', '==', before.id).get()
        ).docs.every((doc) => doc.data().status === 'CANCELLED'),
      ).toBe(true);
      if (queue)
        expect(
          (
            await s
              .col('tokenQueueEntries')
              .doc(before.tokenQueueEntryId ?? '')
              .get()
          ).data()?.status,
        ).toBe('CANCELLED');
      expect(
        (
          await s
            .col('appointmentEvents')
            .where('appointmentId', '==', before.id)
            .get()
        ).docs.filter(
          (doc) => doc.data().eventType === 'APPOINTMENT_CANCELLED',
        ),
      ).toHaveLength(1);
      expect(
        (await db.doc('whatsappAutomationJobs/' + result.job.id).get()).data()
          ?.status,
      ).toBe('PROCESSED');
    },
  );

  it('moves the same time-slot appointment only on confirmation and preserves its fee', async () => {
    const s = await upcoming(),
      before = await s.record(),
      confirm = await s.move();
    expect(await s.record()).toEqual(before);
    const result = await s.pick(confirm.message, 'Confirm change');
    expect(body(result.message)).toContain(s.day + ' 10:00');
    expect(await s.record()).toMatchObject({
      id: before.id,
      bookingReference: before.bookingReference,
      feeMinor: before.feeMinor,
      startAt: s.day + 'T10:00:00.000Z',
      endAt: s.day + 'T10:30:00.000Z',
    });
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', before.id).get()
      ).docs
        .map((doc) => doc.data().status as unknown)
        .sort(),
    ).toEqual(['CANCELLED', 'SCHEDULED']);
    await s.send({ actionId: s.token(confirm.message, 'Confirm change') });
    expect(
      (
        await s
          .col('appointmentEvents')
          .where('appointmentId', '==', before.id)
          .get()
      ).docs.filter(
        (doc) => doc.data().eventType === 'APPOINTMENT_RESCHEDULED',
      ),
    ).toHaveLength(1);
  });

  it('moves a queue entry to another session, keeps identity and preserves the original counter', async () => {
    const s = await upcoming(true),
      before = await s.record();
    const date = new Date(Date.parse(s.day) + 86400000)
      .toISOString()
      .slice(0, 10);
    const confirm = await s.move(date);
    const state = workflowStateSchema.parse(
      (await s.col('workflowStates').doc(s.source.conversationId).get()).data(),
    );
    const targetId = state.context.bookingDraft.queueSessionId;
    if (!targetId || !before.tokenQueueSessionId)
      throw new Error('TEST_QUEUE_SESSION_REQUIRED');
    expect(
      (await s.col('tokenQueueSessions').doc(targetId).get()).data()
        ?.nextTokenNumber,
    ).toBe(1);
    expect(await s.record()).toEqual(before);
    const result = await s.pick(confirm.message, 'Confirm change');
    expect(body(result.message)).toContain('New queue token: 1');
    expect(await s.record()).toMatchObject({
      id: before.id,
      tokenQueueEntryId: before.tokenQueueEntryId,
      tokenQueueSessionId: targetId,
      feeMinor: before.feeMinor,
    });
    expect(
      (
        await s.col('tokenQueueSessions').doc(before.tokenQueueSessionId).get()
      ).data()?.nextTokenNumber,
    ).toBe(2);
    expect(
      (await s.col('tokenQueueSessions').doc(targetId).get()).data()
        ?.nextTokenNumber,
    ).toBe(2);
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', before.id).get()
      ).docs
        .map((doc) => doc.data().status as unknown)
        .sort(),
    ).toEqual(['CANCELLED', 'SCHEDULED']);
  });

  it('shows fresh details and requires new actions if staff changes an appointment after cancellation review', async () => {
    const s = await upcoming(),
      before = await s.record(),
      old = await s.cancel();
    await s.appointments.reschedule(s.c.actor, s.c.clinicId, before.id, {
      startAt: s.day + 'T10:00:00.000Z',
    });
    const refreshed = await s.pick(old.message, 'Confirm cancellation');
    expect(body(refreshed.message)).toContain('details changed');
    expect(body(refreshed.message)).toContain('10:00');
    expect((await s.record()).status).toBe('CONFIRMED');
    await s.pick(old.message, 'Confirm cancellation');
    expect((await s.record()).status).toBe('CONFIRMED');
    const current = await s.pick(refreshed.message, 'Cancel appointment');
    await s.pick(current.message, 'Confirm cancellation');
    expect((await s.record()).status).toBe('CANCELLED');
  });

  it('requires a new reschedule confirmation if duration changes while retaining the appointment fee', async () => {
    const s = await upcoming(),
      before = await s.record(),
      old = await s.move();
    const batch = db.batch();
    batch.update(s.col('services').doc(s.service.id), {
      durationMinutes: 60,
      feeMinor: 45000,
    });
    batch.update(s.root, { _appointmentWorkflowTestFence: randomUUID() });
    await batch.commit();
    const current = await s.pick(old.message, 'Confirm change');
    expect(body(current.message)).toContain('details changed');
    expect(body(current.message)).toContain('60 minutes');
    expect(await s.record()).toEqual(before);
    await s.pick(current.message, 'Confirm change');
    expect(await s.record()).toMatchObject({
      feeMinor: 35000,
      startAt: s.day + 'T10:00:00.000Z',
      endAt: s.day + 'T11:00:00.000Z',
    });
  });

  it('re-prompts if the target time is taken, leaving the original appointment and reminders intact', async () => {
    const s = await upcoming(),
      before = await s.record(),
      old = await s.move();
    await s.appointments.create(s.c.actor, s.c.clinicId, {
      patientId: before.patientId,
      doctorId: before.doctorId,
      serviceId: before.serviceId,
      startAt: s.day + 'T10:00:00.000Z',
    });
    const reminders = (
      await s.col('reminders').where('appointmentId', '==', before.id).get()
    ).docs.map((doc) => doc.data());
    const result = await s.pick(old.message, 'Confirm change');
    expect(body(result.message)).toContain('no longer available');
    expect(await s.record()).toEqual(before);
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', before.id).get()
      ).docs.map((doc) => doc.data()),
    ).toEqual(reminders);
  });

  it('does not move an entry called by staff after the patient reviewed the target', async () => {
    const s = await upcoming(true),
      before = await s.record();
    const date = new Date(Date.parse(s.day) + 86400000)
      .toISOString()
      .slice(0, 10);
    const old = await s.move(date);
    if (!before.tokenQueueSessionId)
      throw new Error('TEST_QUEUE_SESSION_REQUIRED');
    await s.queues.callFirst(
      s.c.actor,
      s.c.clinicId,
      before.tokenQueueSessionId,
    );
    const result = await s.pick(old.message, 'Confirm change');
    expect(body(result.message)).toContain('details changed');
    expect(s.choices(result.message).map((row) => row.title)).not.toContain(
      'Reschedule',
    );
    expect((await s.record()).tokenQueueSessionId).toBe(
      before.tokenQueueSessionId,
    );
    expect(
      (
        await s
          .col('tokenQueueEntries')
          .doc(before.tokenQueueEntryId ?? '')
          .get()
      ).data()?.status,
    ).toBe('CURRENT');
  });

  it('can keep an appointment and invalidates the old cancellation button', async () => {
    const s = await upcoming(),
      old = await s.cancel();
    await s.pick(old.message, 'Keep appointment');
    await s.pick(old.message, 'Confirm cancellation');
    expect((await s.record()).status).toBe('CONFIRMED');
  });

  it('isolates appointment menus and revalidates another patient even if internal state is corrupted', async () => {
    const s = await upcoming(),
      before = await s.record();
    const initial = await s.send({ text: 'hi' }, '14155550102');
    const list = await s.pick(
      initial.message,
      'My appointments',
      '14155550102',
    );
    expect(body(list.message)).toContain('do not have any upcoming');
    expect(body(list.message)).not.toContain(before.bookingReference);
    const ref = s.col('workflowStates').doc(initial.job.conversationId);
    const current = workflowStateSchema.parse((await ref.get()).data());
    const action = s.grants.action('CONFIRM');
    current.state = 'CANCEL_CONFIRM';
    current.context.selectedAppointmentId = before.id;
    current.actions = [action];
    current.menuRevision = randomUUID();
    await ref.set(current);
    const result = await s.send(
      { actionId: s.grants.encode(current, action.id) },
      '14155550102',
    );
    expect(body(result.message)).not.toContain(before.bookingReference);
    expect((await s.record()).status).toBe('CONFIRMED');
  });

  it('does not accept a cancellation token from another clinic', async () => {
    const owner = await upcoming(),
      confirm = await owner.cancel(),
      foreign = await configured(false, true);
    await foreign.send({
      actionId: owner.token(confirm.message, 'Confirm cancellation'),
    });
    expect((await owner.record()).status).toBe('CONFIRMED');
    expect((await foreign.col('appointments').get()).empty).toBe(true);
  });

  it('makes concurrent execution of the same cancellation source idempotent', async () => {
    const s = await upcoming(),
      confirm = await s.cancel();
    const job = await s.ingest('14155550101', {
      actionId: s.token(confirm.message, 'Confirm cancellation'),
    });
    const results = await Promise.all([
      s.executor.run(job.id),
      s.executor.run(job.id),
    ]);
    expect(results.map((row) => row.status).sort()).toEqual([
      'PROCESSED',
      'SETTLED',
    ]);
    expect(
      (await s.col('appointmentEvents').get()).docs.filter(
        (doc) => doc.data().eventType === 'APPOINTMENT_CANCELLED',
      ),
    ).toHaveLength(1);
  });

  it('rolls back appointment, reminders, state and source if cancellation crashes before commit', async () => {
    const s = await upcoming(),
      before = await s.record(),
      confirm = await s.cancel();
    const job = await s.ingest('14155550101', {
      actionId: s.token(confirm.message, 'Confirm cancellation'),
    });
    const prepare = s.appointmentWorkflow.prepare.bind(s.appointmentWorkflow);
    const spy = vi
      .spyOn(s.appointmentWorkflow, 'prepare')
      .mockImplementationOnce(async (...args) => {
        const result = await prepare(...args);
        return {
          ...result,
          apply: () => {
            result.apply();
            throw new Error('TEST_CANCELLATION_CRASH');
          },
        };
      });
    try {
      await expect(s.executor.run(job.id)).rejects.toThrow(
        'TEST_CANCELLATION_CRASH',
      );
    } finally {
      spy.mockRestore();
    }
    expect(await s.record()).toEqual(before);
    expect(
      (
        await s.col('reminders').where('appointmentId', '==', before.id).get()
      ).docs.every((doc) => doc.data().status === 'SCHEDULED'),
    ).toBe(true);
    expect(
      (await db.doc('whatsappAutomationJobs/' + job.id).get()).data()?.status,
    ).toBe('PENDING');
    expect(
      (await db.doc('whatsappAutomationReplies/' + job.id).get()).exists,
    ).toBe(false);
    await s.run(job.id);
    expect((await s.record()).status).toBe('CANCELLED');
  });

  it('enforces the original start cutoff even when a still-current cancellation token has not expired', async () => {
    const s = await upcoming(),
      before = await s.record();
    s.advance(Date.parse(before.startAt) - s.now().getTime() - 10 * 60000);
    const reset = await s.send({ text: 'hi' });
    const my = await s.my(reset.message);
    const choice = s.choices(my.message)[0];
    if (!choice) throw new Error('TEST_UPCOMING_CHOICE_MISSING');
    const details = await s.send({ actionId: choice.id });
    const confirm = await s.pick(details.message, 'Cancel appointment');
    s.advance(10 * 60000);
    await s.pick(confirm.message, 'Confirm cancellation');
    expect((await s.record()).status).toBe('CONFIRMED');
  });

  it('paginates real patient appointments with signed cursors and no foreign rows', async () => {
    const s = await upcoming(),
      before = await s.record();
    for (let index = 1; index < 10; index++) {
      const date = new Date(
        Date.parse(s.day) + Math.floor(index / 6) * 86400000,
      )
        .toISOString()
        .slice(0, 10);
      const hour = String(9 + Math.floor((index % 6) / 2)).padStart(2, '0');
      const minute = index % 2 ? '30' : '00';
      await s.appointments.create(s.c.actor, s.c.clinicId, {
        patientId: before.patientId,
        doctorId: before.doctorId,
        serviceId: before.serviceId,
        startAt: `${date}T${hour}:${minute}:00.000Z`,
      });
    }
    const reset = await s.send({ text: 'menu' });
    const first = await s.my(reset.message);
    expect(s.choices(first.message)).toHaveLength(9);
    const second = await s.pick(first.message, 'More');
    expect(s.choices(second.message)).toHaveLength(3);
    const previous = await s.pick(second.message, 'Previous');
    expect(s.choices(previous.message).map((row) => row.title)).toEqual(
      s.choices(first.message).map((row) => row.title),
    );
  });
});
