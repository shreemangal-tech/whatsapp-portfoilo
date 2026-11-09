import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { MessagingProviderError, type SendTextInput } from '@clinic/whatsapp';
import { nativeMessageSchema } from '../../src/whatsapp/message-records.js';
import { db, access, fixture, vault } from './whatsapp-fixture.js';
import { setup as patientSetup } from './patient-appointment-fixture.js';
import { FirebaseWhatsAppConnectionService } from '../../src/whatsapp/connection.service.js';
import { FirebaseConversationControlService } from '../../src/whatsapp/conversation-control.service.js';
import { FirebaseOutboundService } from '../../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../../src/whatsapp/outbound-worker.service.js';
import { FirebaseMessageRecovery } from '../../src/operations/message-recovery.service.js';

export async function setup(unknown = false, accepted = false) {
  const s = await patientSetup(),
    controls = new FirebaseConversationControlService(db, access, s.now);
  await controls.changeMode(
    s.c.actor,
    s.c.clinicId,
    s.source.conversationId,
    'HUMAN',
    {},
  );
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    null,
    s.now,
    '123456789',
  );
  const service = new FirebaseOutboundService(
    db,
    access,
    connections,
    '123456789',
    true,
    s.now,
    undefined,
    s.bots,
  );
  const sendText = vi
    .fn<(input: SendTextInput) => Promise<{ providerMessageId: string }>>()
    .mockRejectedValue(
      new MessagingProviderError(
        'PROVIDER_REQUEST_INVALID',
        'synthetic private provider detail',
        false,
        {
          sendOutcome: unknown ? 'UNKNOWN' : 'KNOWN_REJECTED',
          httpStatus: 400,
        },
      ),
    );
  const worker = new FirebaseOutboundWorker(service, { sendText });
  const queued = await service.queueManual(
    s.c.actor,
    s.c.clinicId,
    s.source.conversationId,
    { text: 'Synthetic recovery message' },
  );
  if (accepted)
    sendText.mockResolvedValue({
      providerMessageId: 'wamid.accepted.' + randomUUID(),
    });
  await worker.run(queued.id);
  const job = db.doc('whatsappOutboundJobs/' + queued.id),
    message = s.col('messages').doc(queued.id);
  expect((await job.get()).data()?.status).toBe(
    accepted ? 'SUCCEEDED' : unknown ? 'UNCERTAIN' : 'FAILED',
  );
  return {
    ...s,
    controls,
    service,
    worker,
    sendText,
    queued,
    job,
    message,
    recovery: new FirebaseMessageRecovery(service),
  };
}
export async function operator(s: Awaited<ReturnType<typeof setup>>) {
  const c = await fixture();
  await db.doc(`clinics/${s.c.clinicId}/members/${c.uid}`).create({
    id: randomUUID(),
    userId: c.uid,
    role: 'RECEPTIONIST',
    status: 'ACTIVE',
    doctorId: null,
    overrides: [{ permissionKey: 'WHATSAPP_MANAGE', allowed: true }],
  });
  return c;
}

type DeliveryScope = Pick<
  Awaited<ReturnType<typeof patientSetup>>,
  'c' | 'now' | 'advance' | 'signWebhook' | 'webhooks' | 'processor'
>;
export async function reportDelivery(
  s: DeliveryScope,
  messageId: string,
  status: 'sent' | 'failed' | 'delivered' | 'read',
) {
  const message = nativeMessageSchema.parse(
    (
      await db.doc(`clinics/${s.c.clinicId}/messages/${messageId}`).get()
    ).data(),
  );
  if (!message.providerMessageId)
    throw new Error('TEST_ACCEPTED_MESSAGE_REQUIRED');
  s.advance(1000);
  const raw = Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: message.phoneNumberId },
                statuses: [
                  {
                    id: message.providerMessageId,
                    recipient_id: message.peerE164.slice(1),
                    timestamp: String(Math.floor(s.now().getTime() / 1000)),
                    status,
                    biz_opaque_callback_data: messageId,
                    ...(status === 'failed'
                      ? {
                          errors: [
                            {
                              code: 131026,
                              message: 'Synthetic provider delivery failure',
                            },
                          ],
                        }
                      : {}),
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  );
  await s.webhooks.ingest(raw, s.signWebhook(raw));
  const events = await db
    .collection('whatsappWebhookEvents')
    .where('clinicId', '==', s.c.clinicId)
    .where('processingStatus', '==', 'RECEIVED')
    .get();
  for (const event of events.docs) await s.processor.run(event.id);
}
