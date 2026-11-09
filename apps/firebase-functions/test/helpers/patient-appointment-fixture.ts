import { createHmac, randomUUID } from 'node:crypto';

import { conditionalTransaction } from '@clinic/firestore';
import { FirebaseCatalogService } from '../../src/catalog/catalog.service.js';
import { FirebaseScheduleService } from '../../src/scheduling/schedule.service.js';
import { FirebaseReminderPolicyService } from '../../src/clinic/reminder-policy.service.js';
import { FirebaseAppointmentsService } from '../../src/appointments/appointments.service.js';
import { FirebasePatientAppointmentPlans } from '../../src/appointments/patient-appointment-plans.js';
import { FirebaseTokenQueueService } from '../../src/token-queue/token-queue.service.js';
import { FirebaseEntitlementService } from '../../src/billing/entitlement.service.js';
import { FirebaseWhatsAppConnectionService } from '../../src/whatsapp/connection.service.js';
import {
  FirebaseWhatsAppWebhookService,
  nativeWebhookKey,
} from '../../src/whatsapp/webhook.service.js';
import { FirebaseWebhookProcessor } from '../../src/whatsapp/webhook-processor.service.js';
import { FirebaseMessageProjectionService } from '../../src/whatsapp/message-projection.service.js';
import { FirebaseBotReplyService } from '../../src/whatsapp/bot-reply.service.js';
import { automationJobSchema } from '../../src/whatsapp/message-records.js';
import { db, access, vault, fixture, input, edit } from './whatsapp-fixture.js';

const appId = '123456789';
export const expectedTerms = {
  currency: 'INR',
  durationMinutes: 30,
  feeMinor: 35000,
};
export async function setup(queueMode = false) {
  const c = await fixture();
  let clock = Date.now();
  const now = () => new Date(clock);
  const day = new Date(clock + 3 * 86400000).toISOString().slice(0, 10);
  const startAt = day + 'T09:00:00.000Z';
  const root = db.doc(`clinics/${c.clinicId}`);
  await root.update({
    name: 'Synthetic patient clinic',
    slug: 'test-' + c.clinicId,
    phone: null,
    email: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
    latitude: null,
    longitude: null,
    defaultBookingHorizonDays: 60,
    defaultLeadTimeMinutes: 0,
    reminder24HourEnabled: true,
    reminder2HourEnabled: false,
    openingHours: [],
    createdAt: now().toISOString(),
    updatedAt: now().toISOString(),
  });
  const entitlements = new FirebaseEntitlementService(db, () => clock);
  const catalog = new FirebaseCatalogService(db, access, entitlements, now);
  const service = await catalog.createService(c.actor, c.clinicId, {
    name: 'Synthetic patient service',
    durationMinutes: 30,
    feeMinor: 35000,
  });
  const doctor = await catalog.createDoctor(c.actor, c.clinicId, {
    name: 'Synthetic patient doctor',
    scheduleMode: 'CUSTOM',
    serviceIds: [service.id],
  });
  await new FirebaseScheduleService(db, access, now).replace(
    c.actor,
    c.clinicId,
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
  if (queueMode)
    await catalog.bookingMode(c.actor, c.clinicId, doctor.id, {
      bookingMode: 'TOKEN_QUEUE',
    });
  const policy = new FirebaseReminderPolicyService(
    db,
    entitlements,
    () => clock,
  );
  const appointments = new FirebaseAppointmentsService(db, access, policy, now);
  const queues = new FirebaseTokenQueueService(db, access, appointments, now);
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    { validateConnection: () => Promise.resolve({}) },
    now,
    appId,
  );
  const connection = input();
  await connections.save(c.actor, c.clinicId, connection);
  await connections.validate(c.actor, c.clinicId);
  await edit(c, {
    phoneRegistrationStatus: 'REGISTERED',
    subscriptionStatus: 'SUBSCRIBED',
    callbackAppId: appId,
    callbackVerifiedAt: now().toISOString(),
    connectionStatus: 'CONNECTED',
  });
  const config = {
    appId,
    appSecret: 'synthetic-patient-plan-signature-secret',
  };
  const webhooks = new FirebaseWhatsAppWebhookService(
    db,
    connections,
    vault,
    config,
    now,
  );
  const processor = new FirebaseWebhookProcessor(
    db,
    access,
    new FirebaseMessageProjectionService(
      db,
      connections,
      entitlements,
      appId,
      now,
    ),
    now,
  );
  const ingest = async (
    phone = '14155550101',
    content: { text: string } | { actionId: string } = {
      text: 'Synthetic confirmed action',
    },
  ) => {
    const providerId = 'wamid.patient.' + randomUUID();
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: connection.phoneNumberId },
                  messages: [
                    {
                      id: providerId,
                      from: phone,
                      timestamp: String(Math.floor(clock / 1000)),
                      ...('actionId' in content
                        ? {
                            type: 'interactive',
                            interactive: {
                              type: 'list_reply',
                              list_reply: {
                                id: content.actionId,
                                title: 'Synthetic choice',
                              },
                            },
                          }
                        : { type: 'text', text: { body: content.text } }),
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    await webhooks.ingest(
      raw,
      'sha256=' +
        createHmac('sha256', config.appSecret).update(raw).digest('hex'),
    );
    const events = await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', c.clinicId)
      .get();
    for (const event of events.docs) await processor.run(event.id);
    const sources = await db
      .collection('whatsappAutomationJobs')
      .where('clinicId', '==', c.clinicId)
      .get();
    const source = sources.docs
      .map((row) => automationJobSchema.parse(row.data()))
      .find((row) => row.id === nativeWebhookKey(providerId));
    if (!source) throw new Error('TEST_PATIENT_SOURCE_REQUIRED');
    return source;
  };
  const bots = new FirebaseBotReplyService(db, connections, appId, true, now);
  const plans = new FirebasePatientAppointmentPlans(
    bots,
    appointments,
    queues,
    entitlements,
  );
  const source = await ingest();
  const booking = {
    doctorId: doctor.id,
    serviceId: service.id,
    startAt,
    expectedTerms,
  };
  const col = (name: string) => db.collection(`clinics/${c.clinicId}/${name}`);
  const book = (sourceId = source.id, raw: unknown = booking) =>
    conditionalTransaction(db, async (tx) => {
      const action = await plans.prepareBook(tx, c.clinicId, sourceId, raw);
      const reply = await bots.prepare(tx, c.clinicId, sourceId, {
        type: 'TEXT',
        text: 'Synthetic booking confirmation',
      });
      action.apply();
      reply.apply();
      return action.appointment;
    });
  return {
    c,
    webhooks,
    processor,
    signWebhook: (raw: Buffer) =>
      'sha256=' +
      createHmac('sha256', config.appSecret).update(raw).digest('hex'),
    root,
    now,
    day,
    startAt,
    source,
    ingest,
    bots,
    plans,
    book,
    booking,
    col,
    appointments,
    queues,
    service,
    doctor,
    catalog,
    entitlements,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
