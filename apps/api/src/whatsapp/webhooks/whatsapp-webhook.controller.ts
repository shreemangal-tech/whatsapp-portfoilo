import type { Request } from 'express';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  VERSION_NEUTRAL,
  Version,
  type RawBodyRequest,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import {
  type WebhookReceipt,
  WebhookIngestionService,
} from './webhook-ingestion.service.js';

@Controller('webhooks/whatsapp')
@ApiTags('WhatsApp webhooks')
export class WhatsAppWebhookController {
  constructor(private readonly ingestion: WebhookIngestionService) {}

  @Get()
  @Version(VERSION_NEUTRAL)
  @ApiOperation({ summary: 'Verify a Meta webhook subscription' })
  @ApiQuery({ name: 'hub.mode', required: true, type: String })
  @ApiQuery({ name: 'hub.verify_token', required: true, type: String })
  @ApiQuery({ name: 'hub.challenge', required: true, type: String })
  @ApiResponse({ description: 'The unchanged Meta challenge.', status: 200 })
  @ApiResponse({ description: 'The verify token is invalid.', status: 403 })
  verify(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') verifyToken: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
  ): Promise<string> {
    return this.ingestion.verifySubscription(mode, verifyToken, challenge);
  }

  @Post()
  @Throttle({ default: { limit: 3_000, ttl: 60_000 } })
  @Version(VERSION_NEUTRAL)
  @HttpCode(200)
  @ApiOperation({ summary: 'Authenticate and queue a Meta webhook event' })
  @ApiHeader({ name: 'X-Hub-Signature-256', required: true })
  @ApiResponse({ description: 'The event was durably accepted.', status: 200 })
  @ApiResponse({ description: 'The signature is invalid.', status: 401 })
  @ApiResponse({
    description: 'The durable queue is unavailable.',
    status: 503,
  })
  ingest(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: unknown,
  ): Promise<WebhookReceipt> {
    return this.ingestion.ingest(request.rawBody, signature, payload);
  }
}
