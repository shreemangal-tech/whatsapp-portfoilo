import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for API integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('database readiness', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports ready only after a real PostgreSQL query succeeds', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200);
    expect(response.body).toMatchObject({ service: 'api', status: 'ok' });
  });
});
