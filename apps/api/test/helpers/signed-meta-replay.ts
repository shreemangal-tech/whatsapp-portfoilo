import { createHmac, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { DatabaseService } from '../../src/database/database.service.js';
import { WebhookEventProcessor } from '../../src/whatsapp/processing/webhook-event-processor.service.js';
import type { WebhookJobData } from '../../src/whatsapp/webhooks/webhook-queue.js';

/** Synthetic architecture replay ingress, not model intelligence evaluation.
 * Keeps first receipt times unchanged; never opens a production database.
 */
export async function replaySignedMetaInput(input: {
  app: INestApplication;
  jobs: ReadonlyMap<string, WebhookJobData>;
  business: {
    clinicId: string;
    connectionId: string;
    phoneNumberId: string;
    customerPhone: string;
  };
  text: string;
  providerTimestamp: number;
  deliveryCopies?: 1 | 2;
  workerCopies?: 1 | 2;
  process?: boolean;
}) {
  const connection = new URL(process.env.DATABASE_URL ?? 'invalid:');
  if (
    !connection.pathname.endsWith('_test') ||
    !['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname)
  )
    throw new Error('REPLAY_REQUIRES_ISOLATED_TEST_DATABASE');
  const { app, business } = input;
  const db = app.get(DatabaseService);
  const providerMessageId = `wamid.audit.${randomUUID()}`;
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: business.phoneNumberId },
              messages: [
                {
                  from: business.customerPhone.replace(/^\+/, ''),
                  id: providerMessageId,
                  type: 'text',
                  timestamp: String(input.providerTimestamp),
                  text: { body: input.text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const raw = JSON.stringify(payload);
  const secret = app.get(ConfigService).get<string>('META_APP_SECRET');
  if (!secret) throw new Error('REPLAY_SIGNING_KEY_MISSING');
  const signature =
    'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  const start = performance.now();
  const responses = await Promise.allSettled(
    Array.from({ length: input.deliveryCopies ?? 1 }, () =>
      request(app.getHttpServer() as Server)
        .post('/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signature)
        .send(raw)
        .expect(200),
    ),
  );
  const rejected = responses.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : [],
  );
  if (rejected.length)
    throw new AggregateError(rejected, 'REPLAY_INGRESS_FAILED');
  const ingressMs = performance.now() - start;
  const event = await db.client.webhookEvent.findFirstOrThrow({
    where: {
      clinicId: business.clinicId,
      provider: 'META',
      eventKey: providerMessageId,
    },
  });
  const job = input.jobs.get(event.id);
  if (
    job?.clinicId !== business.clinicId ||
    job.whatsappConnectionId !== business.connectionId
  )
    throw new Error('REPLAY_QUEUE_BINDING_MISMATCH');
  const processStart = performance.now();
  if (input.process !== false) {
    const results = await Promise.allSettled(
      Array.from({ length: input.workerCopies ?? 1 }, () =>
        app.get(WebhookEventProcessor).process(job),
      ),
    );
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );
    if (failures.length)
      throw new AggregateError(failures, 'REPLAY_WORKER_FAILED');
  }
  const message = await db.client.message.findFirst({
    where: { clinicId: business.clinicId, providerMessageId },
    include: { conversation: true },
  });
  return {
    event,
    job,
    message,
    providerMessageId,
    timing: { ingressMs, workerMs: performance.now() - processStart },
  };
}
