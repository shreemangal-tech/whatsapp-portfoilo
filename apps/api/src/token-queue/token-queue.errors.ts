import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function invalidTokenQueueInput(): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_TOKEN_QUEUE_INPUT',
    message: 'Token queue data is invalid.',
    statusCode: 400,
  });
}

export function tokenQueueResourceNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'TOKEN_QUEUE_RESOURCE_NOT_FOUND',
    message: 'The requested token queue resource was not found.',
    statusCode: 404,
  });
}

export function tokenQueueClosed(): ConflictException {
  return new ConflictException({
    code: 'TOKEN_QUEUE_CLOSED',
    message: 'The token queue session is closed.',
    statusCode: 409,
  });
}

export function tokenQueueCapacityUnavailable(): ConflictException {
  return new ConflictException({
    code: 'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
    message: 'This token queue session has no remaining capacity.',
    statusCode: 409,
  });
}

export function invalidTokenQueueTransition(): ConflictException {
  return new ConflictException({
    code: 'INVALID_TOKEN_QUEUE_TRANSITION',
    message: 'The token cannot perform that transition from its current state.',
    statusCode: 409,
  });
}

export function tokenQueueCurrentChanged(): ConflictException {
  return new ConflictException({
    code: 'TOKEN_QUEUE_CURRENT_CHANGED',
    message: 'The current token changed before this action completed.',
    statusCode: 409,
  });
}

export function tokenQueueHasActiveEntries(): ConflictException {
  return new ConflictException({
    code: 'TOKEN_QUEUE_HAS_ACTIVE_ENTRIES',
    message: 'A session with waiting or current tokens cannot be closed.',
    statusCode: 409,
  });
}
