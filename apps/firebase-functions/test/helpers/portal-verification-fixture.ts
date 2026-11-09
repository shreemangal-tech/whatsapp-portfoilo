import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, expect, vi } from 'vitest';
import { conditionalTransaction } from '@clinic/firestore';
import type {
  ProviderTemplate,
  SendAuthenticationTemplateInput,
} from '@clinic/whatsapp';
import { setup as patientSetup } from './patient-appointment-fixture.js';
import {
  db,
  access,
  vault,
  fixture,
  type Fixture,
} from './whatsapp-fixture.js';
import { FirebaseTemplateCatalogueService } from '../../src/whatsapp/template-catalogue.service.js';
import { FirebaseTemplateSyncWorker } from '../../src/whatsapp/template-sync-worker.service.js';
import { FirebasePortalGrantService } from '../../src/patient-portal/portal-grants.service.js';
import { FirebasePortalSessionService } from '../../src/patient-portal/portal-sessions.service.js';
import { FirebasePortalSecurityService } from '../../src/patient-portal/portal-security.service.js';
import { FirebasePortalVerificationService } from '../../src/patient-portal/portal-verification.service.js';
import { portalChallengeSchema } from '../../src/patient-portal/verification-records.js';
import { FirebaseOutboundService } from '../../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../../src/whatsapp/outbound-worker.service.js';
import { outboundJobSchema } from '../../src/whatsapp/outbound-records.js';
import { FirebasePatientsService } from '../../src/patients/patients.service.js';

const origin = 'https://portal.synthetic.example';
let operator: Fixture;
beforeAll(async () => {
  operator = await fixture();
  await db
    .doc('users/' + operator.uid)
    .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  operator.actor = await access.authenticate('Bearer ' + operator.token);
});
export async function setup(neutral = false, queueMode = false) {
  const s = await patientSetup(queueMode);
  const booked = queueMode
    ? await conditionalTransaction(db, async (tx) => {
        const session = (
          await s.queues.list(s.c.actor, s.c.clinicId, {
            doctorId: s.doctor.id,
            localDate: s.day,
          })
        )[0];
        if (!session) throw new Error('TEST_QUEUE_REQUIRED');
        const plan = await s.plans.prepareQueueBook(
          tx,
          s.c.clinicId,
          s.source.id,
          {
            queueSessionId: session.id,
            serviceId: s.service.id,
            expectedTerms: {
              currency: 'INR',
              feeMinor: 35000,
              durationMinutes: 30,
            },
          },
        );
        plan.apply();
        return plan.appointment;
      })
    : await s.book();
  let aid = booked.id;
  if (neutral) {
    const patient = await new FirebasePatientsService(db, access, s.now).create(
      s.c.actor,
      s.c.clinicId,
      {
        name: 'Synthetic neutral portal patient',
        whatsappE164: '+14155550666',
      },
    );
    aid = (
      await s.appointments.create(s.c.actor, s.c.clinicId, {
        patientId: patient.id,
        doctorId: s.doctor.id,
        serviceId: s.service.id,
        startAt: s.day + 'T10:00:00.000Z',
      })
    ).id;
  }
  const config = {
    pepper: randomBytes(32).toString('base64url'),
    templateName: 'verify_' + randomUUID().replaceAll('-', ''),
    languageCode: 'en_US',
  };
  const remote: ProviderTemplate[] = [
    {
      name: config.templateName,
      languageCode: config.languageCode,
      category: 'AUTHENTICATION',
      status: 'APPROVED',
      components: [
        { type: 'BODY', text: '{{1}} is your verification code.' },
        {
          type: 'BUTTONS',
          buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }],
        },
      ],
    },
  ];
  const catalogue = new FirebaseTemplateCatalogueService(
    db,
    access,
    s.bots.connections,
    s.bots.appId,
    true,
    s.now,
  );
  const sync = new FirebaseTemplateSyncWorker(catalogue, {
    listTemplatesPage: () =>
      Promise.resolve({ templates: remote, nextCursor: null }),
  });
  const refresh = async () => {
    const job = await catalogue.queueRefresh(operator.actor, s.c.clinicId, {});
    await sync.run(job.id);
    expect(
      (await db.doc('whatsappTemplateSyncJobs/' + job.id).get()).data()?.status,
    ).toBe('SUCCEEDED');
  };
  await refresh();
  const grants = new FirebasePortalGrantService(
      db,
      access,
      { baseUrl: origin, mode: 'emulator' },
      s.bots,
      s.now,
    ),
    sessions = new FirebasePortalSessionService(grants),
    security = new FirebasePortalSecurityService(sessions);
  const issue = () =>
    conditionalTransaction(db, async (tx) => {
      const plan = await grants.prepareStaffIssue(
        tx,
        s.c.actor,
        s.c.clinicId,
        aid,
      );
      plan.apply();
      return plan;
    });
  const grant = await issue();
  const newSession = async () => {
    const session = await sessions.exchange({ portalToken: grant.portalToken });
    const csrf = await security.csrf(session.sessionToken, origin);
    return {
      session,
      auth: {
        sessionToken: session.sessionToken,
        origin,
        contentType: 'application/json',
        csrfToken: csrf.csrfToken,
      },
    };
  };
  const { session, auth } = await newSession();
  const verification = new FirebasePortalVerificationService(
    security,
    catalogue,
    vault,
    config,
  );
  const send = vi
    .fn<
      (
        input: SendAuthenticationTemplateInput,
      ) => Promise<{ providerMessageId: string }>
    >()
    .mockResolvedValue({
      providerMessageId: 'wamid.portal-code.' + randomUUID(),
    });
  const workerFor = (verifier = verification) =>
    new FirebaseOutboundWorker(
      new FirebaseOutboundService(
        db,
        access,
        s.bots.connections,
        s.bots.appId,
        true,
        s.now,
        undefined,
        s.bots,
        verifier,
      ),
      {
        sendText: () => Promise.reject(new Error('UNEXPECTED_TEXT_SEND')),
        sendAuthenticationTemplate: send,
      },
    );
  const worker = workerFor();
  const challenge = async (id: string) =>
    portalChallengeSchema.parse(
      (await verification.challenge(id).get()).data(),
    );
  const job = async (id: string) =>
    outboundJobSchema.parse(
      (await db.doc('whatsappOutboundJobs/' + id).get()).data(),
    );
  const requestCode = () => verification.request({}, auth);
  const deliver = async (id: string) => {
    const row = await challenge(id);
    await worker.run(row.messageId);
    const sent = send.mock.calls.at(-1)?.[0];
    if (!sent) throw new Error('TEST_PROVIDER_CODE_NOT_DELIVERED');
    return sent.code;
  };
  return {
    ...s,
    aid,
    config,
    remote,
    catalogue,
    refresh,
    grants,
    sessions,
    security,
    issue,
    grant,
    newSession,
    session,
    auth,
    verification,
    send,
    worker,
    workerFor,
    challenge,
    job,
    requestCode,
    deliver,
  };
}
