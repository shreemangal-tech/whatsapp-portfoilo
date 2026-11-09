import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, vi } from 'vitest';
import { conditionalTransaction } from '@clinic/firestore';
import type { SendTextInput, SendTemplateInput } from '@clinic/whatsapp';
import { setup } from './portal-verification-fixture.js';
import { db, access, vault } from './whatsapp-fixture.js';
import { FirebaseAppointmentNotifications } from '../../src/patient-portal/appointment-notifications.service.js';
import { FirebaseReminderDispatch } from '../../src/clinic/reminder-dispatch.service.js';
import { reminderDeliverySchema } from '../../src/clinic/reminder-delivery.js';
import {
  notificationJobSchema,
  notificationPointerSchema,
} from '../../src/patient-portal/notification-records.js';
import { FirebaseOutboundService } from '../../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../../src/whatsapp/outbound-worker.service.js';
import { outboundJobSchema } from '../../src/whatsapp/outbound-records.js';
import { templateBlueprintSchema } from '../../src/whatsapp/template-records.js';
import { replaceTemplateBlueprintDirectory } from '../../src/whatsapp/template-blueprints.js';
const directory = db.doc('referenceData/templateBlueprints'),
  operatorName = 'test-notification-' + randomUUID();
let original: FirebaseFirestore.DocumentData | undefined;
beforeAll(async () => {
  original = (await directory.get()).data();
});
afterAll(async () => {
  await db.doc('reminderDispatchState/sweep').delete();
  if (original) await directory.set(original);
  else await directory.delete();
  const rows = await db
    .collection('referenceAuditLogs')
    .where('operator', '==', operatorName)
    .get();
  await Promise.all(rows.docs.map((row) => row.ref.delete()));
});
export async function configured(queue = false) {
  const s = await setup(false, queue);
  const notifications = new FirebaseAppointmentNotifications(
    db,
    access,
    s.grants,
    s.catalogue,
    vault,
    s.now,
  );
  const text = vi
    .fn<(input: SendTextInput) => Promise<{ providerMessageId: string }>>()
    .mockImplementation(() =>
      Promise.resolve({
        providerMessageId: 'wamid.notification.' + randomUUID(),
      }),
    );
  const template = vi
    .fn<(input: SendTemplateInput) => Promise<{ providerMessageId: string }>>()
    .mockImplementation(() =>
      Promise.resolve({
        providerMessageId: 'wamid.notification.' + randomUUID(),
      }),
    );
  const outboundService = new FirebaseOutboundService(
    db,
    access,
    s.bots.connections,
    s.bots.appId,
    true,
    s.now,
    undefined,
    s.bots,
    s.verification,
    notifications,
  );
  const outboundWorker = new FirebaseOutboundWorker(outboundService, {
    sendText: text,
    sendTemplate: template,
  });
  const pointer = async () =>
    notificationPointerSchema.parse(
      (await notifications.pointer(s.c.clinicId, s.aid).get()).data(),
    );
  const job = async (id = '') =>
    notificationJobSchema.parse(
      (
        await notifications.ref(id || (await pointer()).currentJobId).get()
      ).data(),
    );
  const outbound = async (id: string) =>
    outboundJobSchema.parse(
      (await db.doc('whatsappOutboundJobs/' + id).get()).data(),
    );
  const run = async (id = '') => {
    await notifications.run(id || (await pointer()).currentJobId);
    return job(id);
  };
  const resolve = (token: string) =>
    conditionalTransaction(db, (tx) => s.grants.resolveWithin(tx, token));
  const configureTemplate = async (
    purpose:
      | 'APPOINTMENT_CONFIRMATION'
      | 'APPOINTMENT_REMINDER' = 'APPOINTMENT_CONFIRMATION',
  ) => {
    const bp = templateBlueprintSchema.parse({
      id: randomUUID(),
      code: randomUUID(),
      title: 'Synthetic confirmation',
      description: 'Synthetic configured confirmation template',
      languageLabel: 'English',
      isActive: true,
      sortOrder: 0,
      input: {
        name: 'confirmation_' + randomUUID().replaceAll('-', ''),
        languageCode: 'en_US',
        purpose,
        bodyText:
          purpose === 'APPOINTMENT_REMINDER'
            ? 'Appointment {{1}} with {{2}} at {{3}}.'
            : 'Appointment {{1}} with {{2}} at {{3}}. Manage: {{4}}',
        parameterMappings: [
          'BOOKING_REFERENCE',
          'DOCTOR_NAME',
          'APPOINTMENT_LOCAL_DATETIME',
          ...(purpose === 'APPOINTMENT_REMINDER' ? [] : ['PORTAL_URL']),
        ],
        exampleValues: [
          'APT-EXAMPLE',
          'Example doctor',
          'Tomorrow',
          ...(purpose === 'APPOINTMENT_REMINDER'
            ? []
            : ['https://example.test/a']),
        ],
      },
    });
    await replaceTemplateBlueprintDirectory(db, { items: [bp] }, operatorName);
    s.remote.push({
      name: bp.input.name,
      languageCode: bp.input.languageCode,
      category: 'UTILITY',
      status: 'APPROVED',
      components: [{ type: 'BODY', text: bp.input.bodyText }],
    });
    await s.refresh();
    return bp;
  };
  return {
    ...s,
    notifications,
    text,
    template,
    outboundWorker,
    outboundService,
    pointer,
    job,
    outbound,
    run,
    resolve,
    configureTemplate,
  };
}

export async function dueReminder(
  queue = false,
  configure = true,
  confirmationOutcome: 'ACCEPTED' | 'UNCERTAIN' = 'ACCEPTED',
) {
  const s = await configured(queue);
  if (configure) await s.configureTemplate('APPOINTMENT_REMINDER');
  const confirmation = await s.run();
  if (confirmationOutcome === 'UNCERTAIN')
    s.text.mockRejectedValueOnce(
      new Error('Synthetic lost confirmation response'),
    );
  await s.outboundWorker.run(String(confirmation.messageId));
  await s.notifications.settle(String(confirmation.messageId));
  expect((await s.job()).status).toBe(
    confirmationOutcome === 'UNCERTAIN' ? 'FAILED' : 'SENT',
  );
  const activeGrantId = (
    await s.grants.pointer(s.c.clinicId, s.aid).get()
  ).data()?.activeGrantId as string;
  s.text.mockClear();
  const docs = await s
    .col('reminders')
    .where('appointmentId', '==', s.aid)
    .where('status', '==', 'SCHEDULED')
    .get();
  const ref = docs.docs[0]?.ref;
  if (!ref) throw new Error('TEST_REMINDER_REQUIRED');
  const read = async () =>
    reminderDeliverySchema.parse((await ref.get()).data());
  const row = await read();
  s.advance(Date.parse(row.scheduledFor) - s.now().getTime());
  const dispatch = new FirebaseReminderDispatch(db, s.notifications, s.now);
  const run = () => dispatch.run(s.c.clinicId, ref.id);
  return {
    ...s,
    activeGrantId,
    reminder: ref,
    readReminder: read,
    dispatch,
    runReminder: run,
    reminderId: row.id,
  };
}
