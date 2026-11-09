import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { planFeatureKeyValues, type PlanFeatureKey } from '@clinic/contracts';
import type { SessionMessageContent } from '@clinic/whatsapp';
import { configured } from './helpers/workflow-fixture.js';
import { db, access } from './helpers/whatsapp-fixture.js';
import { FirebaseScheduleService } from '../src/scheduling/schedule.service.js';
import {
  planRecordSchema,
  subscriptionRecordSchema,
} from '../src/billing/billing-records.js';
import { workflowStateSchema } from '../src/whatsapp/workflow-grants.js';

const body = (message: SessionMessageContent) =>
  message.type === 'TEXT' ? message.text : message.body;
const setup = () => configured(false, true, true);
type Fixture = Awaited<ReturnType<typeof setup>>;
async function info(s: Fixture, title: string) {
  const menu = await s.send({ text: 'menu' });
  return s.pick(menu.message, title);
}
async function services(s: Fixture, count: number, description?: string) {
  const rows = [];
  for (let index = 0; index < count; index++) {
    const row = await s.catalog.createService(s.c.actor, s.c.clinicId, {
      name: 'Information service ' + String(index).padStart(2, '0'),
      description,
      durationMinutes: 30,
      feeMinor: 35000,
    });
    await s.catalog.replaceServiceDoctors(s.c.actor, s.c.clinicId, row.id, {
      doctors: [{ doctorId: s.doctor.id }],
    });
    rows.push(row);
  }
  return rows;
}
async function restricted(
  s: Fixture,
  features: readonly PlanFeatureKey[],
  run: () => Promise<void>,
) {
  const id = randomUUID(),
    now = s.now().toISOString();
  const plan = db.doc('plans/' + id),
    sub = db.doc('clinicSubscriptions/' + s.c.clinicId),
    batch = db.batch();
  batch.create(
    plan,
    planRecordSchema.parse({
      id,
      name: 'Synthetic information plan',
      code: 'INFORMATION_' + id.replaceAll('-', '').toUpperCase(),
      description: null,
      priceMinor: 0,
      currency: 'INR',
      billingPeriod: 'MONTHLY',
      doctorLimit: 10,
      receptionistLimit: 10,
      isActive: true,
      features,
      createdAt: now,
      updatedAt: now,
      assignmentCount: 1,
      deletedAt: null,
    }),
  );
  batch.create(
    sub,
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
  batch.update(s.root, { _informationTestFence: randomUUID() });
  await batch.commit();
  try {
    await run();
  } finally {
    const cleanup = db.batch();
    cleanup.delete(sub);
    cleanup.delete(plan);
    await cleanup.commit();
  }
}

describe('configured clinic information conversation', () => {
  it('preserves booking and cancellation commits when decorating their completion menus', async () => {
    const s = await setup();
    const confirmation = await s.confirmation();
    const booked = await s.pick(confirmation.message, 'Confirm booking');
    expect(body(booked.message)).toContain('Appointment confirmed. Reference:');
    expect(body(booked.message)).toContain('Synthetic patient clinic');
    expect(s.choices(booked.message).map((row) => row.title)).toContain(
      'Clinic Address',
    );
    const appointments = (await s.col('appointments').get()).docs;
    expect(appointments).toHaveLength(1);
    const record = appointments[0];
    if (!record) throw new Error('TEST_BOOKED_APPOINTMENT_MISSING');
    expect((await record.ref.get()).data()?.status).toBe('CONFIRMED');
    const list = await s.pick(booked.message, 'My appointments');
    const first = s.choices(list.message)[0];
    if (!first) throw new Error('TEST_UPCOMING_CHOICE_MISSING');
    const details = await s.send({ actionId: first.id });
    const review = await s.pick(details.message, 'Cancel appointment');
    const cancelled = await s.pick(review.message, 'Confirm cancellation');
    expect(body(cancelled.message)).toContain('appointment has been cancelled');
    expect((await record.ref.get()).data()?.status).toBe('CANCELLED');
    expect((await s.col('appointments').get()).size).toBe(1);
    const address = await s.pick(cancelled.message, 'Clinic Address');
    expect(body(address.message)).toContain('address is not configured');
  });

  it('treats inherited object property names as ordinary unsupported text without blocking the queue', async () => {
    const s = await setup();
    for (const text of ['__proto__', 'constructor', 'toString']) {
      const result = await s.send({ text });
      expect(result.message.type).toBe('TEXT');
      expect(
        (await db.doc('whatsappAutomationJobs/' + result.job.id).get()).data()
          ?.status,
      ).toBe('PROCESSED');
    }
    const result = await s.pick(s.initial, 'Clinic Address');
    expect(body(result.message)).toContain('address is not configured');
  });
  it('greets using the stored clinic and offers only implemented actions', async () => {
    const s = await setup();
    expect(body(s.initial)).toContain('Synthetic patient clinic');
    expect(s.choices(s.initial).map((row) => row.title)).toEqual([
      'Book Appointment',
      'My appointments',
      'Doctor Timings',
      'Consultation Fee',
      'Services',
      'Clinic Address',
      'Talk to Reception',
    ]);
    expect((await s.col('appointments').get()).empty).toBe(true);
  });

  it('reads the current stored address/contact and handles missing address explicitly', async () => {
    const s = await setup();
    const missing = await info(s, 'Clinic Address');
    expect(body(missing.message)).toContain('address is not configured');
    await s.root.update({
      name: 'Configured information clinic',
      addressLine1: 'Synthetic address line',
      addressLine2: 'Synthetic floor',
      city: 'Synthetic city',
      state: 'Synthetic region',
      postalCode: '000000',
      country: 'IN',
      phone: '+14155550999',
    });
    const current = await info(s, 'Clinic Address');
    expect(body(current.message)).toContain('Configured information clinic');
    expect(body(current.message)).toContain(
      'Synthetic address line\nSynthetic floor\nSynthetic city, Synthetic region, 000000\nIN',
    );
    expect(body(current.message)).toContain('Phone: +14155550999');
  });

  it('publishes effective fee/duration ranges across active doctor overrides', async () => {
    const s = await setup();
    const doctor = await s.catalog.createDoctor(s.c.actor, s.c.clinicId, {
      name: 'Synthetic information second doctor',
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
    await s.catalog.replaceDoctorServices(s.c.actor, s.c.clinicId, doctor.id, {
      services: [
        {
          serviceId: s.service.id,
          feeOverrideMinor: 45000,
          durationOverrideMinutes: 45,
        },
      ],
    });
    const fees = await info(s, 'Consultation Fee');
    expect(body(fees.message)).toContain('₹350.00–₹450.00');
    expect(body(fees.message)).toContain(
      'Exact price is shown before confirmation.',
    );
    const listing = await info(s, 'Services');
    expect(body(listing.message)).toContain('30–45 min');
    expect((await s.col('appointments').get()).empty).toBe(true);
  });

  it('uses the configured currency and retains a genuine zero fee', async () => {
    const s = await setup();
    await s.root.update({ currency: 'USD' });
    await s.catalog.updateService(s.c.actor, s.c.clinicId, s.service.id, {
      feeMinor: 0,
    });
    const result = await info(s, 'Consultation Fee');
    expect(body(result.message)).toContain('$0.00');
    expect(body(result.message)).not.toContain('₹');
  });

  it('subtracts breaks from custom weekly timings and does not reveal leave reasons', async () => {
    const s = await setup(),
      schedules = new FirebaseScheduleService(db, access, s.now);
    await schedules.replace(s.c.actor, s.c.clinicId, s.doctor.id, {
      weeklySchedules: [
        { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
      ],
      breaks: [{ weekday: 1, startLocalTime: '10:00', endLocalTime: '10:30' }],
    });
    await schedules.createException(s.c.actor, s.c.clinicId, s.doctor.id, {
      localDate: s.day,
      type: 'CLOSED',
      reason: 'Synthetic private staff leave reason',
    });
    const list = await info(s, 'Doctor Timings'),
      detail = await s.pick(list.message, s.doctor.name);
    expect(body(detail.message)).toContain('Monday: 09:00–10:00, 10:30–12:00');
    expect(body(detail.message)).toContain('Tuesday: Closed');
    expect(body(detail.message)).toContain('Times use UTC');
    expect(body(detail.message)).toContain(
      'special-date hours may change availability',
    );
    expect(body(detail.message)).not.toContain('private staff leave reason');
  });

  it('uses inherited clinic hours and the clinic timezone in timing details', async () => {
    const s = await setup();
    await s.root.update({
      timezone: 'Asia/Kolkata',
      openingHours: [
        {
          id: randomUUID(),
          weekday: 1,
          startLocalTime: '08:00',
          endLocalTime: '14:00',
        },
      ],
    });
    await new FirebaseScheduleService(db, access, s.now).replace(
      s.c.actor,
      s.c.clinicId,
      s.doctor.id,
      {
        scheduleMode: 'INHERIT_CLINIC',
        weeklySchedules: [],
        breaks: [
          { weekday: 1, startLocalTime: '10:00', endLocalTime: '10:30' },
        ],
      },
    );
    const list = await info(s, 'Doctor Timings'),
      detail = await s.pick(list.message, s.doctor.name);
    expect(body(detail.message)).toContain('Monday: 08:00–10:00, 10:30–14:00');
    expect(body(detail.message)).toContain('Times use Asia/Kolkata');
    expect(body(detail.message)).not.toContain('09:00–12:00');
  });

  it('paginates the entire service catalog and rechecks prices when a choice is selected', async () => {
    const s = await setup(),
      rows = await services(s, 11),
      target = rows[0];
    if (!target) throw new Error('TEST_INFORMATION_SERVICE_REQUIRED');
    const first = await info(s, 'Consultation Fee');
    expect(s.choices(first.message).length).toBeLessThanOrEqual(10);
    const names = new Set(
      s
        .choices(first.message)
        .filter((row) => row.title !== 'More')
        .map((row) => row.title),
    );
    const second = await s.pick(first.message, 'More');
    expect(s.choices(second.message).length).toBeLessThanOrEqual(10);
    for (const row of s.choices(second.message))
      if (row.title !== 'Previous') names.add(row.title);
    expect(names.size).toBe(12);
    const previous = await s.pick(second.message, 'Previous');
    await s.catalog.updateService(s.c.actor, s.c.clinicId, target.id, {
      feeMinor: 9900,
    });
    const detail = await s.pick(previous.message, target.name);
    expect(body(detail.message)).toContain('₹99.00');
    expect(body(detail.message)).not.toContain('₹350.00');
  });

  it('keeps long service descriptions reachable instead of truncating a small catalog summary', async () => {
    const s = await setup(),
      description = 'Synthetic service detail '.repeat(39) + 'END OF DETAILS';
    const rows = await services(s, 5, description),
      selected = rows[0];
    if (!selected) throw new Error('TEST_INFORMATION_SERVICE_REQUIRED');
    const list = await info(s, 'Services');
    expect(list.message.type).toBe('INTERACTIVE');
    const detail = await s.pick(list.message, selected.name);
    expect(body(detail.message)).toContain(description);
    expect(body(detail.message).length).toBeLessThanOrEqual(4096);
  });

  it('refreshes stale doctor choices and omits inactive/unready service data', async () => {
    const s = await setup(),
      list = await info(s, 'Doctor Timings');
    await s.catalog.updateDoctor(s.c.actor, s.c.clinicId, s.doctor.id, {
      isActive: false,
    });
    const detail = await s.pick(list.message, s.doctor.name);
    expect(body(detail.message)).toContain('No active doctor schedules');
    const fees = await info(s, 'Consultation Fee');
    expect(body(fees.message)).toContain('No consultation fees');
    const listing = await info(s, 'Services');
    expect(body(listing.message)).toContain('No services');
    expect(body(listing.message)).not.toContain(s.service.name);
  });

  it('isolates clinics even for a valid signed action whose internal resource ID is foreign', async () => {
    const owner = await setup(),
      other = await setup();
    await owner.catalog.updateDoctor(
      owner.c.actor,
      owner.c.clinicId,
      owner.doctor.id,
      { name: 'Tenant-only information doctor' },
    );
    const list = await info(other, 'Doctor Timings');
    const ref = other.col('workflowStates').doc(other.source.conversationId);
    const state = workflowStateSchema.parse((await ref.get()).data());
    const action = other.grants.action('INFO_DOCTOR', owner.doctor.id);
    state.actions = [action];
    state.menuRevision = randomUUID();
    await ref.set(state);
    const result = await other.send({
      actionId: other.grants.encode(state, action.id),
    });
    expect(body(result.message)).toContain('no longer available');
    expect(JSON.stringify(result.message)).not.toContain(
      'Tenant-only information doctor',
    );
    expect((await owner.col('appointments').get()).empty).toBe(true);
    expect((await other.col('appointments').get()).empty).toBe(true);
    expect(list.message.type).toBe('INTERACTIVE');
  });

  it('hides unentitled actions and denies a previously signed fee choice after services are removed', async () => {
    const s = await setup();
    await restricted(
      s,
      ['whatsapp', 'automation', 'doctor_availability'],
      async () => {
        const denied = await s.pick(s.initial, 'Consultation Fee');
        expect(body(denied.message)).toContain('requested feature');
        expect(body(denied.message)).not.toContain(s.service.name);
        const current = await s.send({ text: 'menu' });
        expect(s.choices(current.message).map((row) => row.title)).toEqual([
          'Doctor Timings',
          'Clinic Address',
          'Talk to Reception',
        ]);
        expect((await s.col('appointments').get()).empty).toBe(true);
      },
    );
  });

  it('allows entitled service information without appointment access and still blocks booking', async () => {
    const s = await setup();
    await restricted(
      s,
      planFeatureKeyValues.filter(
        (feature) =>
          !['appointments', 'token_queue', 'reminders'].includes(feature),
      ),
      async () => {
        const menu = await s.send({ text: 'menu' });
        expect(s.choices(menu.message).map((row) => row.title)).not.toContain(
          'Book Appointment',
        );
        expect(s.choices(menu.message).map((row) => row.title)).not.toContain(
          'My appointments',
        );
        expect(s.choices(menu.message).map((row) => row.title)).toContain(
          'Services',
        );
        const listing = await s.pick(menu.message, 'Services');
        expect(body(listing.message)).toContain(s.service.name);
        const denied = await s.send({ text: 'book appointment' });
        expect(body(denied.message)).toContain('requested feature');
        expect((await s.col('appointments').get()).empty).toBe(true);
      },
    );
  });
});
