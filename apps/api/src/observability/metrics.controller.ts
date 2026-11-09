import {
  Controller,
  Get,
  Headers,
  Res,
  UnauthorizedException,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';

import { MetricsService } from './metrics.service.js';

@Controller({ path: 'metrics', version: [VERSION_NEUTRAL] })
@SkipThrottle()
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async get(
    @Headers('authorization') authorization: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const expected = this.config.get<string>('METRICS_BEARER_TOKEN');
    const tokenConfigured = expected !== undefined && expected !== '';
    if (
      (!tokenConfigured &&
        this.config.get<string>('NODE_ENV') === 'production') ||
      (tokenConfigured && authorization !== `Bearer ${expected}`)
    ) {
      throw new UnauthorizedException({
        code: 'METRICS_AUTHENTICATION_REQUIRED',
        message: 'Metrics authentication is required.',
      });
    }
    response
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(await this.metrics.render());
  }
}
