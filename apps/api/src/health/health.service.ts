import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

import { healthResponseSchema, type HealthResponse } from '@clinic/contracts';

import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(DatabaseService)
    private readonly database: Pick<DatabaseService, 'ping'>,
    private readonly config: ConfigService = new ConfigService(),
  ) {}

  liveness(): HealthResponse {
    return this.createResponse();
  }

  async readiness(): Promise<HealthResponse> {
    try {
      await this.database.ping();
      if (this.redisRequired()) await this.pingRedis();
    } catch {
      throw new ServiceUnavailableException({
        code: 'DEPENDENCY_NOT_READY',
        message: 'A required service dependency is unavailable.',
        statusCode: 503,
      });
    }
    return this.createResponse();
  }

  private redisRequired(): boolean {
    const configured = this.config.get<string>('REDIS_REQUIRED');
    if (configured !== undefined) {
      if (configured !== 'true' && configured !== 'false') {
        throw new Error('REDIS_REQUIRED must be true or false.');
      }
      return configured === 'true';
    }
    return this.config.get<string>('NODE_ENV') === 'production';
  }

  private async pingRedis(): Promise<void> {
    const redis = new Redis(
      this.config.get<string>('REDIS_URL') ?? 'redis://localhost:6379',
      {
        connectTimeout: 1_000,
        enableOfflineQueue: false,
        lazyConnect: true,
        maxRetriesPerRequest: 0,
      },
    );
    try {
      await redis.connect();
      await redis.ping();
    } finally {
      redis.disconnect();
    }
  }

  private createResponse(): HealthResponse {
    return healthResponseSchema.parse({
      service: 'api',
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  }
}
