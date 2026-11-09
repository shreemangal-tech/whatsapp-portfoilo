import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { FirebaseAnalyticsService } from '../src/analytics/analytics.service.js';
import { FirebaseTemplateCatalogueService } from '../src/whatsapp/template-catalogue.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { setup } from './helpers/patient-appointment-fixture.js';
import {
  db,
  access,
  fixture,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { nativeAppointmentSchema } from '../src/appointments/appointment-records.js';
import { templateBlueprintSchema } from '../src/whatsapp/template-records.js';
import { replaceTemplateBlueprintDirectory } from '../src/whatsapp/template-blueprints.js';
import { FirebaseTemplateSyncWorker } from '../src/whatsapp/template-sync-worker.service.js';
import type { ProviderTemplate } from '@clinic/whatsapp';

async function configured(queue = false) {
  const s = await setup(queue);
  const catalogue = new FirebaseTemplateCatalogueService(
    db,
    access,
    s.bots.connections,
    s.bots.appId,
    true,
    s.now,
  );
  const service = new FirebaseAnalyticsService(db, access, catalogue, s.now);
  const dashboard = (date = s.day) =>
    service.dashboard(s.c.actor, s.c.clinicId, { date });
  return { ...s, catalogue, analytics: service, dashboard };
}
async function stored(
  s: Awaited<ReturnType<typeof configured>>,
  input: {
    startAt: string;
    status?: 'HELD' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
  },
) {
  const initial = await s.book();
  const row = nativeAppointmentSchema.parse(
    (await s.col('appointments').doc(initial.id).get()).data(),
  );
  return async (
    startAt = input.startAt,
    status = input.status ?? 'CONFIRMED',
  ) => {
    const id = randomUUID();
    await s
      .col('appointments')
      .doc(id)
      .create({
        ...row,
        id,
        bookingReference: 'SYN-' + id,
        startAt,
        endAt: new Date(Date.parse(startAt) + 1800000).toISOString(),
        status,
      });
    return id;
  };
}

describe('native scoped dashboard and appointment analytics', () => {
  it('returns actual empty counts and configured owner setup without seed data', async () => {
    const s = await configured();
    const result = await s.dashboard();
    expect(result.counts.total).toBe(0);
    expect(result.upcomingAppointments).toEqual([]);
    const owner = await s.analytics.ownerOverview(s.c.actor, s.c.clinicId);
    expect(owner.counts).toEqual({
      activeDoctors: 1,
      readyDoctors: 1,
      activeServices: 1,
      activeStaff: 0,
    });
    expect(owner.setup).toMatchObject({
      clinicDetails: false,
      doctors: true,
      services: true,
      staff: false,
    });
    expect(owner.whatsapp).toMatchObject({
      configured: true,
      ready: true,
      approvedTemplateCount: 0,
    });
    expect(owner.messages).toEqual({
      reminderReady: false,
      staffFollowUpReady: false,
    });
  });

  it('counts every lifecycle state and returns only five current upcoming appointments', async () => {
    const s = await configured();
    const clone = await stored(s, { startAt: s.day + 'T10:00:00.000Z' });
    await clone(undefined, 'HELD');
    await clone(undefined, 'CANCELLED');
    await clone(undefined, 'COMPLETED');
    await clone(undefined, 'NO_SHOW');
    for (let i = 0; i < 6; i++)
      await clone(s.day + `T11:${String(i).padStart(2, '0')}:00.000Z`);
    const result = await s.dashboard();
    expect(result.counts).toEqual({
      total: 11,
      pending: 1,
      confirmed: 7,
      cancelled: 1,
      completed: 1,
      noShow: 1,
    });
    expect(result.upcomingAppointments).toHaveLength(5);
    expect(result.upcomingAppointments[0]).toMatchObject({
      patientPhone: '+14155550101',
      doctorName: s.doctor.name,
      serviceName: s.service.name,
    });
    expect(
      result.upcomingAppointments.every((row) =>
        ['HELD', 'CONFIRMED'].includes(row.status),
      ),
    ).toBe(true);
  });

  it('uses clinic local midnight rather than the UTC calendar date', async () => {
    const s = await configured();
    const clone = await stored(s, { startAt: s.day + 'T18:29:59.000Z' });
    await s.root.update({ timezone: 'Asia/Kolkata' });
    await clone();
    await clone(s.day + 'T18:30:00.000Z');
    const result = await s.dashboard();
    expect(result.counts.confirmed).toBe(2);
    const report = await s.analytics.appointments(s.c.actor, s.c.clinicId, {
      from: s.day,
      to: s.day,
    });
    expect(report.totals.confirmed).toBe(2);
    expect(report.days).toHaveLength(1);
  });

  it('handles a 25-hour DST day and fills empty report days with real zero counts', async () => {
    const s = await configured();
    const clone = await stored(s, { startAt: '2026-11-01T04:00:00.000Z' });
    await s.root.update({ timezone: 'America/New_York' });
    await clone();
    await clone('2026-11-02T04:59:59.000Z');
    await clone('2026-11-02T05:00:00.000Z');
    expect((await s.dashboard('2026-11-01')).counts.confirmed).toBe(2);
    const report = await s.analytics.appointments(s.c.actor, s.c.clinicId, {
      from: '2026-11-01',
      to: '2026-11-03',
    });
    expect(report.days.map((row) => row.counts.confirmed)).toEqual([2, 1, 0]);
  });

  it('counts queue appointments by session date and keeps a running session upcoming after its start', async () => {
    const s = await configured(true);
    const sessions = await s.queues.list(s.c.actor, s.c.clinicId, {
      doctorId: s.doctor.id,
      localDate: s.day,
    });
    const session = sessions[0];
    if (!session) throw new Error('TEST_QUEUE_SESSION_REQUIRED');
    const patientId = (
      await s.col('conversations').doc(s.source.conversationId).get()
    ).data()?.patientId as string;
    const booked = await s.queues.book(s.c.actor, s.c.clinicId, {
      queueSessionId: session.id,
      serviceId: s.service.id,
      patientId,
    });
    const row = nativeAppointmentSchema.parse(
      (await s.col('appointments').doc(booked.appointmentId).get()).data(),
    );
    // The stored session date is authoritative even for older imported estimates.
    await s.col('appointments').doc(row.id).update({
      startAt: '2026-01-01T09:00:00.000Z',
      endAt: '2026-01-01T09:30:00.000Z',
    });
    s.advance(Date.parse(session.startsAt) + 1000 - s.now().getTime());
    const result = await s.dashboard();
    expect(result.counts.confirmed).toBe(1);
    expect(result.upcomingAppointments[0]).toMatchObject({
      id: row.id,
      bookingMode: 'TOKEN_QUEUE',
      tokenQueue: { queueSessionId: session.id },
    });
    s.advance(Date.parse(session.endsAt) + 1 - s.now().getTime());
    expect((await s.dashboard()).upcomingAppointments).toEqual([]);
  });

  it('returns tenant-scoped conversations, waiting handoffs and delivery failures', async () => {
    const s = await configured();
    const at = s.now().toISOString(),
      date = at.slice(0, 10);
    const conversation = s.col('conversations').doc(s.source.conversationId);
    await conversation.update({
      mode: 'HUMAN',
      handoffRequestedAt: at,
      takenOverAt: null,
    });
    const inbound = (
      await s.col('messages').doc(s.source.messageId).get()
    ).data();
    const id = randomUUID();
    await s
      .col('messages')
      .doc(id)
      .create({
        ...inbound,
        id,
        direction: 'OUTBOUND',
        senderType: 'SYSTEM',
        textBody: null,
        sentByUserId: null,
        providerMessageId: null,
        status: 'FAILED',
        failureCode: 'SYNTHETIC_REJECTED',
        failureMessage: null,
        createdAt: at,
        updatedAt: at,
      });
    const result = await s.dashboard(date);
    expect(result.handoffWaiting).toBe(1);
    expect(result.recentConversations[0]).toMatchObject({
      id: s.source.conversationId,
      handling: 'NEEDS_STAFF',
      patientPhone: '+14155550101',
    });
    expect(result.messageFailures).toMatchObject([
      { id, failureCode: 'SYNTHETIC_REJECTED', patientPhone: '+14155550101' },
    ]);
  });

  it.each([
    { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-10-22', to: '2026-10-21' },
    { from: '2025-01-01', to: '2026-01-02' },
  ])('rejects invalid or oversized ranges %j', async (input) => {
    const s = await configured();
    await expect(
      s.analytics.appointments(s.c.actor, s.c.clinicId, input),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_ANALYTICS_RANGE' });
  });

  it('rejects another clinic and requires the separate owner-overview permissions', async () => {
    const s = await configured(),
      foreign = await fixture();
    await expect(
      s.analytics.dashboard(foreign.actor, s.c.clinicId, { date: s.day }),
    ).rejects.toMatchObject({ status: 403 });
    await db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`).update({
      role: 'RECEPTIONIST',
      overrides: [{ permissionKey: 'DASHBOARD_READ', allowed: true }],
    });
    expect((await s.dashboard()).counts.total).toBe(0);
    await expect(
      s.analytics.ownerOverview(s.c.actor, s.c.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
      .update({ overrides: [] });
    await expect(s.dashboard()).rejects.toMatchObject({ status: 403 });
  });

  it('serves the retained three HTTP contracts with authentication and validation', async () => {
    const s = await configured();
    const app = createFirebaseApplication({
      access,
      readiness: () => Promise.resolve(),
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: true,
      analytics: s.analytics,
    });
    const headers = {
      Authorization: 'Bearer ' + s.c.token,
      'X-Clinic-Id': s.c.clinicId,
    };
    await request(app)
      .get('/api/v1/analytics/dashboard?date=' + s.day)
      .expect(401);
    await request(app)
      .get('/api/v1/analytics/dashboard?date=' + s.day)
      .set(headers)
      .expect(200);
    await request(app)
      .get('/api/v1/analytics/appointments?from=' + s.day + '&to=' + s.day)
      .set(headers)
      .expect(200);
    await request(app)
      .get('/api/v1/analytics/owner-overview')
      .set(headers)
      .expect(200);
    await request(app)
      .get('/api/v1/analytics/dashboard?date=invalid')
      .set(headers)
      .expect(400);
    await request(app)
      .get(
        '/api/v1/analytics/dashboard?date=' +
          s.day +
          '&clinicId=' +
          randomUUID(),
      )
      .set(headers)
      .expect(400);
  });

  it('reads all history pages and accepts an inclusive 366-day calendar range', async () => {
    const s = await configured();
    const initial = await s.book();
    const row = nativeAppointmentSchema.parse(
      (await s.col('appointments').doc(initial.id).get()).data(),
    );
    for (let offset = 0; offset < 420; offset += 200) {
      const batch = db.batch();
      for (let index = offset; index < Math.min(420, offset + 200); index++) {
        const id = randomUUID();
        batch.create(s.col('appointments').doc(id), {
          ...row,
          id,
          bookingReference: 'SYN-' + id,
        });
      }
      batch.update(s.root, { _analyticsFixtureFence: randomUUID() });
      await batch.commit();
    }
    const report = await s.analytics.appointments(s.c.actor, s.c.clinicId, {
      from: s.day,
      to: s.day,
    });
    expect(report.totals.confirmed).toBe(421);
    const leap = await s.analytics.appointments(s.c.actor, s.c.clinicId, {
      from: '2024-01-01',
      to: '2024-12-31',
    });
    expect(leap.days).toHaveLength(366);
    expect(leap.totals.total).toBe(0);
  });

  it('uses current trusted provider approvals for owner message readiness', async () => {
    const s = await configured(),
      operator = await fixture();
    await db
      .doc('users/' + operator.uid)
      .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
    const actor = await access.authenticate('Bearer ' + operator.token);
    const directory = db.doc('referenceData/templateBlueprints'),
      original = (await directory.get()).data(),
      operatorName = 'analytics-' + randomUUID();
    const options = (['APPOINTMENT_REMINDER', 'PATIENT_CONTACT'] as const).map(
      (purpose) =>
        templateBlueprintSchema.parse({
          id: randomUUID(),
          code: randomUUID(),
          title: 'Synthetic analytics template',
          description: 'Synthetic configured provider option',
          languageLabel: 'English',
          isActive: true,
          sortOrder: 0,
          input: {
            name: 'analytics_' + randomUUID().replaceAll('-', ''),
            languageCode: 'en_US',
            purpose,
            bodyText:
              purpose === 'APPOINTMENT_REMINDER'
                ? 'Reminder {{1}}'
                : 'Contact reception.',
            parameterMappings:
              purpose === 'APPOINTMENT_REMINDER' ? ['BOOKING_REFERENCE'] : [],
            exampleValues:
              purpose === 'APPOINTMENT_REMINDER' ? ['APT-TEST'] : [],
          },
        }),
    );
    const remote: ProviderTemplate[] = options.map((bp) => ({
      name: bp.input.name,
      languageCode: bp.input.languageCode,
      status: 'APPROVED',
      category: 'UTILITY',
      components: [{ type: 'BODY', text: bp.input.bodyText }],
    }));
    const worker = new FirebaseTemplateSyncWorker(s.catalogue, {
      listTemplatesPage: () =>
        Promise.resolve({ templates: remote, nextCursor: null }),
    });
    const refresh = async () => {
      const job = await s.catalogue.queueRefresh(actor, s.c.clinicId, {});
      await worker.run(job.id);
    };
    try {
      await replaceTemplateBlueprintDirectory(
        db,
        { items: options },
        operatorName,
      );
      await refresh();
      const approved = await s.analytics.ownerOverview(s.c.actor, s.c.clinicId);
      expect(approved.messages).toEqual({
        reminderReady: true,
        staffFollowUpReady: true,
      });
      expect(approved.whatsapp.approvedTemplateCount).toBe(2);
      const reminder = remote[0];
      if (!reminder) throw new Error('TEST_REMINDER_TEMPLATE_REQUIRED');
      reminder.status = 'PAUSED';
      await refresh();
      expect(
        (await s.analytics.ownerOverview(s.c.actor, s.c.clinicId)).messages,
      ).toEqual({ reminderReady: false, staffFollowUpReady: true });
    } finally {
      if (original) await directory.set(original);
      else await directory.delete();
      const audit = await db
        .collection('referenceAuditLogs')
        .where('operator', '==', operatorName)
        .get();
      await Promise.all(audit.docs.map((doc) => doc.ref.delete()));
    }
  });
});
