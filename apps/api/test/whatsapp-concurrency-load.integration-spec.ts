import { createHmac, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabaseClient } from '@clinic/database';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  META_HTTP_CLIENT,
  type MetaHttpClient,
  type MetaHttpGetRequest,
  type MetaHttpRequest,
  type MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';

const connectionString = process.env.DATABASE_URL;
if (connectionString === undefined) {
  throw new Error('DATABASE_URL is required for the WhatsApp load test.');
}
if (!new URL(connectionString).pathname.endsWith('_test')) {
  throw new Error(
    'The WhatsApp load test requires a database with a _test suffix.',
  );
}

const loadRedisUrl = new URL(
  process.env.LOAD_TEST_REDIS_URL ??
    process.env.REDIS_URL ??
    'redis://localhost:6379',
);
// Keep load-test queues separate while respecting the configured Redis host.
loadRedisUrl.pathname = '/14';
const redisUrl = loadRedisUrl.toString();
process.env.AUTH_SECRET = 'load-test-auth-secret-at-least-32-characters';
process.env.META_APP_SECRET = 'load-test-meta-app-secret';
process.env.QUEUE_WORKERS_ENABLED = 'true';
process.env.REDIS_URL = redisUrl;
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 61).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';
process.env.WHATSAPP_INTERACTION_SIGNING_SECRET = Buffer.alloc(32, 62).toString(
  'base64url',
);

class ConcurrentMetaHttpClient implements MetaHttpClient {
  readonly requests: MetaHttpRequest[] = [];

  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    return Promise.reject(new Error('Unexpected Meta GET request.'));
  }

  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return Promise.resolve({
      body: {
        contacts: [{ wa_id: 'load-test-recipient' }],
        messages: [{ id: `wamid.load.outbound.${randomUUID()}` }],
      },
      headers: {},
      status: 200,
    });
  }
}

describe('concurrent WhatsApp patient load', () => {
  const patientCount = 25;
  const phoneNumberId = '920000000001';
  let app: INestApplication<Server> | undefined;
  let clinicId: string | undefined;
  let connectionId: string | undefined;
  let database: DatabaseService;
  let meta: ConcurrentMetaHttpClient;
  let redis: Redis | undefined;

  beforeAll(async () => {
    redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    await redis.flushdb();
    meta = new ConcurrentMetaHttpClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(meta)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApplication(app);
    // Own the listener for the entire concurrent batch. Supertest otherwise
    // closes its temporary listener as soon as the first request finishes.
    await app.listen(0, '127.0.0.1');
    database = app.get(DatabaseService);
    const cipher = app.get(CredentialCipher);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Concurrent Load Clinic',
          slug: `concurrent-load-${randomUUID()}`,
          timezone: 'Asia/Kolkata',
        },
      });
      const token = cipher.encrypt('concurrent-load-provider-token');
      const verifyToken = cipher.encrypt('concurrent-load-verify-token');
      const connection = await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: token.ciphertext,
          assetsStatus: 'VALIDATED',
          clinicId: clinic.id,
          connectionStatus: 'CONNECTED',
          credentialsStatus: 'VALIDATED',
          displayPhoneNumber: '+1 555 500 0001',
          phoneNumberId,
          provider: 'META',
          subscriptionStatus: 'SUBSCRIBED',
          tokenKeyVersion: token.keyVersion,
          verifyTokenCiphertext: verifyToken.ciphertext,
          verifyTokenHash: cipher.hashLookup('concurrent-load-verify-token'),
          wabaId: '820000000001',
        },
      });
      return { clinic, connection };
    });
    clinicId = created.clinic.id;
    connectionId = created.connection.id;
  });

  afterAll(async () => {
    // Stop HTTP and queue work before deleting the records they reference.
    await app?.close();
    const cleanup = createDatabaseClient({ connectionString });
    try {
      // A failed setup must never turn an undefined tenant filter into delete-all.
      if (clinicId !== undefined && connectionId !== undefined) {
        await cleanup.webhookEvent.deleteMany({ where: { clinicId } });
        await cleanup.whatsAppConnection.delete({
          where: { id: connectionId },
        });
        await cleanup.clinic.delete({ where: { id: clinicId } });
      }
    } finally {
      await cleanup.$disconnect();
      try {
        await redis?.flushdb();
      } finally {
        redis?.disconnect();
      }
    }
  });

  it('acknowledges 25 simultaneous patients quickly and processes every reply independently', async () => {
    if (app === undefined || clinicId === undefined) {
      throw new Error('The WhatsApp load test was not initialized.');
    }
    const server = app.getHttpServer();
    const activeClinicId = clinicId;
    const startedAt = performance.now();
    const results = await Promise.allSettled(
      Array.from({ length: patientCount }, async (_, index) => {
        const requestStartedAt = performance.now();
        const eventId = `wamid.load.inbound.${String(index)}.${randomUUID()}`;
        const rawBody = JSON.stringify(
          inboundPayload(
            phoneNumberId,
            eventId,
            `1415555${String(2_000 + index).padStart(4, '0')}`,
          ),
        );
        const signature = `sha256=${createHmac(
          'sha256',
          process.env.META_APP_SECRET ?? '',
        )
          .update(rawBody)
          .digest('hex')}`;
        const response = await request(server)
          .post('/webhooks/whatsapp')
          .timeout({ deadline: 10_000 })
          .set('Content-Type', 'application/json')
          .set('X-Hub-Signature-256', signature)
          .send(rawBody);
        return {
          durationMs: performance.now() - requestStartedAt,
          status: response.status,
        };
      }),
    );
    // A failed request must not start teardown while its siblings are in flight.
    const responses = results.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    const totalAcknowledgeMs = performance.now() - startedAt;
    const sortedDurations = responses
      .map(({ durationMs }) => durationMs)
      .sort((left, right) => left - right);
    const p95Ms = sortedDurations[Math.ceil(patientCount * 0.95) - 1] ?? 0;

    expect(responses.every(({ status }) => status === 200)).toBe(true);
    expect(totalAcknowledgeMs).toBeLessThan(6_000);
    expect(p95Ms).toBeLessThan(2_000);

    await waitFor(async () => {
      const [processed, inbound, outbound] = await Promise.all([
        database.client.webhookEvent.count({
          where: { clinicId: activeClinicId, processingStatus: 'PROCESSED' },
        }),
        database.client.message.count({
          where: { clinicId: activeClinicId, direction: 'INBOUND' },
        }),
        database.client.message.count({
          where: {
            clinicId: activeClinicId,
            direction: 'OUTBOUND',
            status: 'SENT',
          },
        }),
      ]);
      return (
        processed === patientCount &&
        inbound === patientCount &&
        outbound === patientCount
      );
    });

    const [patients, conversations, inbound, outbound, failedWebhooks] =
      await Promise.all([
        database.client.patient.count({ where: { clinicId } }),
        database.client.conversation.count({ where: { clinicId } }),
        database.client.message.count({
          where: { clinicId, direction: 'INBOUND' },
        }),
        database.client.message.count({
          where: { clinicId, direction: 'OUTBOUND', status: 'SENT' },
        }),
        database.client.webhookEvent.count({
          where: { clinicId, processingStatus: 'FAILED' },
        }),
      ]);
    expect({
      conversations,
      failedWebhooks,
      inbound,
      outbound,
      patients,
    }).toEqual({
      conversations: patientCount,
      failedWebhooks: 0,
      inbound: patientCount,
      outbound: patientCount,
      patients: patientCount,
    });
    expect(meta.requests).toHaveLength(patientCount * 2);
  }, 30_000);
});

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(100);
  }
  throw new Error('Concurrent WhatsApp jobs did not finish within 20 seconds.');
}

function inboundPayload(
  receivingPhoneNumberId: string,
  eventId: string,
  patientPhone: string,
) {
  return {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              messages: [
                {
                  from: patientPhone,
                  id: eventId,
                  text: { body: 'Hi' },
                  timestamp: Math.floor(Date.now() / 1_000).toString(),
                  type: 'text',
                },
              ],
              metadata: { phone_number_id: receivingPhoneNumberId },
            },
          },
        ],
      },
    ],
    object: 'whatsapp_business_account',
  };
}
