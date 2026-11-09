import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';

describe('health endpoints', () => {
  let app: INestApplication;

  beforeEach(async () => {
    process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
    process.env.NODE_ENV = 'test';
    process.env.QUEUE_WORKERS_ENABLED = 'false';
    process.env.TRUST_PROXY_HOPS = '1';
    delete process.env.ENFORCE_HTTPS;
    delete process.env.METRICS_BEARER_TOKEN;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseService)
      .useValue({
        client: {
          conversation: { count: () => Promise.resolve(0) },
          message: { count: () => Promise.resolve(0) },
          reminderRecord: { count: () => Promise.resolve(0) },
          webhookEvent: { count: () => Promise.resolve(0) },
        },
        ping: () => Promise.resolve(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.ENFORCE_HTTPS;
    delete process.env.TRUST_PROXY_HOPS;
  });

  it('reports liveness', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/live')
      .expect(200);

    expect(response.body).toMatchObject({ service: 'api', status: 'ok' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reports readiness', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200);

    expect(response.body).toMatchObject({ service: 'api', status: 'ok' });
  });

  it('keeps HTTPS enforcement while accepting the trusted proxy health probe', async () => {
    process.env.ENFORCE_HTTPS = 'true';

    await request(app.getHttpServer()).get('/health/ready').expect(400);
    await request(app.getHttpServer())
      .get('/health/ready')
      .set('X-Forwarded-Proto', 'https')
      .expect(200);
  });

  it('exposes aggregate Prometheus metrics without patient payloads', async () => {
    const response = await request(app.getHttpServer())
      .get('/metrics')
      .expect(200);

    expect(response.text).toContain('clinic_api_requests_total');
    expect(response.text).toContain('clinic_failed_webhook_events 0');
    expect(response.text).not.toContain('whatsappE164');
  });

  it('fails closed when the production metrics token is missing', async () => {
    process.env.NODE_ENV = 'production';

    await request(app.getHttpServer()).get('/metrics').expect(401);
  });

  it('requires the configured production metrics token', async () => {
    process.env.NODE_ENV = 'production';
    process.env.METRICS_BEARER_TOKEN = 'production-metrics-token';

    await request(app.getHttpServer())
      .get('/metrics')
      .set('Authorization', 'Bearer wrong-token')
      .expect(401);
    await request(app.getHttpServer())
      .get('/metrics')
      .set('Authorization', 'Bearer production-metrics-token')
      .expect(200);
  });
});
