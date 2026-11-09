import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  auditLogExportSchema,
  auditLogListSchema,
  createConversationContext,
} from '@clinic/contracts';
import { FirebaseReportsService } from '../src/reports/reports.service.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { FirebaseInboxService } from '../src/inbox/inbox.service.js';
import { nativeConversationSchema } from '../src/whatsapp/message-records.js';
import { FirebasePlanService } from '../src/billing/plan.service.js';
import { FirebaseSubscriptionService } from '../src/billing/subscription.service.js';
import { FirebaseEntitlementService } from '../src/billing/entitlement.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';
import { sourceAuditId, publicAuditId } from '../src/reports/audit-id.js';
import {
  db,
  access,
  fixture,
  authProvider,
  service,
  input,
} from './helpers/whatsapp-fixture.js';

const entitlements = new FirebaseEntitlementService(db),
  reports = new FirebaseReportsService(db, access, entitlements),
  patients = new FirebasePatientsService(db, access);
const ownedPlans: { id: string; code: string }[] = [];
afterAll(async () => {
  for (const plan of ownedPlans) {
    await db.doc('plans/' + plan.id).delete();
    await db.doc('planCodes/' + plan.code).delete();
    const audits = await db
      .collection('platformAuditLogs')
      .where('entityId', '==', plan.id)
      .get();
    await Promise.all(audits.docs.map((doc) => doc.ref.delete()));
  }
});
const events = (cid: string) => db.collection(`clinics/${cid}/auditLogs`);
async function event(
  cid: string,
  patch: Record<string, unknown> = {},
  legacy = false,
) {
  const ref = legacy ? events(cid).doc() : events(cid).doc(randomUUID());
  await ref.create({
    clinicId: cid,
    action: 'SYNTHETIC_AUDIT',
    entityType: 'PATIENT',
    entityId: randomUUID(),
    actorType: 'SYSTEM',
    actorUserId: null,
    createdAt: '2026-10-22T00:00:00.000Z',
    before: {},
    after: {},
    ...patch,
  });
  return ref;
}

describe('native retained audit reports', () => {
  it('reads actual patient and connection audit writers with safe summary/export payloads', async () => {
    const c = await fixture();
    const patient = await patients.create(c.actor, c.clinicId, {
      name: 'Synthetic report patient',
      whatsappE164: '+14155550101',
    });
    const summary = auditLogListSchema.parse(
      await reports.audit(c.actor, c.clinicId, { action: 'PATIENT_CREATED' }),
    );
    expect(summary.items).toHaveLength(1);
    expect(summary.items[0]).toMatchObject({
      entityId: patient.id,
      actorType: 'USER',
      actorUserId: c.uid,
    });
    expect(summary.items[0]).not.toHaveProperty('after');
    const detail = auditLogExportSchema.parse(
      await reports.audit(
        c.actor,
        c.clinicId,
        { action: 'PATIENT_CREATED' },
        true,
      ),
    );
    expect(detail.items[0]).toMatchObject({
      before: {},
      after: { name: patient.name, whatsappE164: patient.whatsappE164 },
    });
    const secrets = input();
    await service().save(c.actor, c.clinicId, secrets);
    const exported = await reports.audit(
      c.actor,
      c.clinicId,
      { entityType: 'WHATSAPP_CONNECTION' },
      true,
    );
    expect(exported.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(exported)).not.toContain(secrets.accessToken);
    expect(JSON.stringify(exported)).not.toContain(secrets.verifyToken);
  });

  it('keeps legacy auto-ID history readable with stable UUID cursor pages and exact filters', async () => {
    const c = await fixture(),
      ids: string[] = [];
    for (let i = 0; i < 7; i++)
      ids.push(
        (
          await event(
            c.clinicId,
            { action: 'PAGE', entityType: 'CONVERSATION' },
            i % 2 === 0,
          )
        ).id,
      );
    await event(c.clinicId, { action: 'OTHER', entityType: 'CONVERSATION' });
    await event(c.clinicId, { action: 'PAGE', entityType: 'PATIENT' });
    const result: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await reports.audit(c.actor, c.clinicId, {
        action: 'PAGE',
        entityType: 'CONVERSATION',
        limit: '2',
        ...(cursor ? { cursor } : {}),
      });
      result.push(...page.items.map((row) => row.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(result).toEqual(ids.sort().reverse().map(publicAuditId));
    expect(result.map(sourceAuditId)).toEqual(ids);
    expect((await events(c.clinicId).get()).size).toBe(9);
    expect(
      await reports.audit(c.actor, c.clinicId, { action: 'page' }),
    ).toEqual({ items: [], nextCursor: null });
  });

  it('preserves cursor-on-full-page and returns empty pages for foreign/missing cursors', async () => {
    const a = await fixture(),
      b = await fixture(),
      own = await event(a.clinicId),
      foreign = await event(b.clinicId);
    const page = await reports.audit(a.actor, a.clinicId, { limit: 1 });
    expect(page.nextCursor).toBe(own.id);
    expect(
      await reports.audit(a.actor, a.clinicId, { cursor: page.nextCursor }),
    ).toEqual({ items: [], nextCursor: null });
    expect(
      await reports.audit(a.actor, a.clinicId, { cursor: foreign.id }),
    ).toEqual({ items: [], nextCursor: null });
    await expect(reports.audit(a.actor, b.clinicId, {})).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      reports.audit(a.actor, b.clinicId, {}, true),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('requires current audit permission and rejects revocation during the read', async () => {
    const c = await fixture('RECEPTIONIST'),
      member = db.doc(`clinics/${c.clinicId}/members/${c.uid}`);
    await expect(reports.audit(c.actor, c.clinicId, {})).rejects.toMatchObject({
      status: 403,
    });
    await member.update({
      overrides: [{ permissionKey: 'AUDIT_READ', allowed: true }],
    });
    await event(c.clinicId);
    expect((await reports.audit(c.actor, c.clinicId, {})).items).toHaveLength(
      1,
    );
    const original = access.clinic.bind(access);
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementationOnce(async (...args) => {
        const scope = await original(...args);
        await member.update({ overrides: [] });
        return scope;
      });
    try {
      await expect(
        reports.audit(c.actor, c.clinicId, {}),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      spy.mockRestore();
    }
  });

  it('separates basic reports from advanced exports and rechecks changed plans', async () => {
    const c = await fixture(),
      at = new Date().toISOString();
    await db.doc('clinics/' + c.clinicId).update({
      name: 'Synthetic report clinic',
      slug: 'report-' + c.clinicId,
      ownerUids: [c.uid],
      whatsappStatus: null,
      createdAt: at,
      updatedAt: at,
    });
    await db
      .doc('users/' + c.uid)
      .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
    const actor = await access.authenticate('Bearer ' + c.token),
      plans = new FirebasePlanService(db, access);
    const makePlan = async (advanced: boolean) => {
      const result = await plans.create(actor, {
        name: 'Synthetic report plan',
        code: 'REPORT_' + randomUUID().replaceAll('-', '_'),
        priceMinor: 100,
        currency: 'INR',
        doctorLimit: 1,
        receptionistLimit: 1,
        features: advanced ? ['reports', 'advanced_reports'] : ['reports'],
      });
      ownedPlans.push(result);
      return result;
    };
    const plan = await makePlan(false),
      advancedPlan = await makePlan(true),
      subscriptions = new FirebaseSubscriptionService(db, access);
    await subscriptions.create(actor, c.clinicId, {
      planId: plan.id,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    await event(c.clinicId);
    expect((await reports.audit(actor, c.clinicId, {})).items).toHaveLength(1);
    await expect(
      reports.audit(actor, c.clinicId, {}, true),
    ).rejects.toMatchObject({
      status: 403,
      code: 'PLAN_FEATURE_NOT_AVAILABLE',
    });
    await subscriptions.update(actor, c.clinicId, { planId: advancedPlan.id });
    expect(
      (await reports.audit(actor, c.clinicId, {}, true)).items,
    ).toHaveLength(1);
    const original = entitlements.assertFeatures.bind(entitlements);
    const spy = vi
      .spyOn(entitlements, 'assertFeatures')
      .mockImplementationOnce(async (...args) => {
        await original(...args);
        await subscriptions.update(actor, c.clinicId, { planId: plan.id });
      });
    try {
      await expect(
        reports.audit(actor, c.clinicId, {}, true),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      spy.mockRestore();
    }
  });

  it('redacts credential fields in legacy payloads and rejects conflicting tenant metadata', async () => {
    const c = await fixture();
    await event(c.clinicId, {
      after: {
        accessToken: 'synthetic-secret',
        nested: [{ password: 'synthetic-secret', tokenNumber: 3 }],
      },
    });
    const page = auditLogExportSchema.parse(
      await reports.audit(c.actor, c.clinicId, {}, true),
    );
    expect(JSON.stringify(page)).not.toContain('synthetic-secret');
    expect(page.items[0]?.after).toEqual({
      accessToken: '[REDACTED]',
      nested: [{ password: '[REDACTED]', tokenNumber: 3 }],
    });
    await event(c.clinicId, { clinicId: randomUUID() });
    await expect(reports.audit(c.actor, c.clinicId, {})).rejects.toMatchObject({
      status: 503,
      code: 'AUDIT_DATA_INVALID',
    });
  });

  it('reports new Inbox mutation history with the retained UUID contract', async () => {
    const c = await fixture(),
      patient = await patients.create(c.actor, c.clinicId, {
        name: 'Synthetic Inbox audit patient',
        whatsappE164: '+14155550102',
      });
    const id = randomUUID(),
      at = new Date().toISOString();
    await db.doc(`clinics/${c.clinicId}/conversations/${id}`).create(
      nativeConversationSchema.parse({
        id,
        clinicId: c.clinicId,
        patientId: patient.id,
        whatsappPhoneNumberId: '123456789',
        revision: randomUUID(),
        botContextJson: createConversationContext(new Date()),
        mode: 'BOT',
        status: 'OPEN',
        botState: 'ROOT_MENU',
        assignedUserId: null,
        handoffRequestedAt: null,
        takenOverAt: null,
        takenOverByUserId: null,
        lastInboundAt: at,
        lastOutboundAt: null,
        lastMessageAt: at,
        lastMessageId: null,
        lastMessageCreatedAt: null,
        unreadCount: 1,
        createdAt: at,
        updatedAt: at,
      }),
    );
    await new FirebaseInboxService(db, access).mutate(
      c.actor,
      c.clinicId,
      id,
      'read',
      {},
    );
    const page = await reports.audit(c.actor, c.clinicId, {
      action: 'CONVERSATION_READ',
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.id[14]).toBe('4');
    expect(
      (
        await events(c.clinicId)
          .doc(page.items[0]?.id ?? '')
          .get()
      ).exists,
    ).toBe(true);
  });

  it('serves both authenticated HTTP contracts and validates filters', async () => {
    const c = await fixture();
    await event(c.clinicId);
    const app = createFirebaseApplication({
      access,
      reports,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const headers = {
      Authorization: 'Bearer ' + c.token,
      'X-Clinic-Id': c.clinicId,
    };
    await request(app).get('/api/v1/reports/audit').expect(401);
    const summary = await request(app)
      .get('/api/v1/reports/audit')
      .set(headers)
      .expect(200);
    expect(auditLogListSchema.parse(summary.body).items).toHaveLength(1);
    const details = await request(app)
      .get('/api/v1/reports/audit/export')
      .set(headers)
      .expect(200);
    expect(auditLogExportSchema.parse(details.body).items[0]).toMatchObject({
      before: {},
      after: {},
    });
    for (const query of [
      'limit=101',
      'cursor=invalid',
      'clinicId=' + randomUUID(),
    ])
      await request(app)
        .get('/api/v1/reports/audit?' + query)
        .set(headers)
        .expect(400);
  });
});
