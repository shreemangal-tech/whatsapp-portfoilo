import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

export function invalidWebhookSubscription(): ForbiddenException {
  return new ForbiddenException({
    code: 'WEBHOOK_SUBSCRIPTION_INVALID',
    message: 'Webhook subscription verification failed.',
    statusCode: 403,
  });
}

export function invalidWebhookSignature(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'WEBHOOK_SIGNATURE_INVALID',
    message: 'Webhook signature verification failed.',
    statusCode: 401,
  });
}

export function invalidWebhookPayload(): BadRequestException {
  return new BadRequestException({
    code: 'WEBHOOK_PAYLOAD_INVALID',
    message: 'The webhook payload is invalid.',
    statusCode: 400,
  });
}

export function webhookConnectionNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'WEBHOOK_CONNECTION_NOT_FOUND',
    message: 'No active WhatsApp connection matches this webhook.',
    statusCode: 404,
  });
}

export function webhookQueueUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'WEBHOOK_QUEUE_UNAVAILABLE',
    message: 'The webhook could not be queued for processing.',
    statusCode: 503,
  });
}
