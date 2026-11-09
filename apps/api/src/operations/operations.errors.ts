import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

export function operationalFailureNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'OPERATIONAL_FAILURE_NOT_FOUND',
    message: 'That failed operation was not found for this clinic.',
  });
}

export function operationalFailureNotReplayable(): ConflictException {
  return new ConflictException({
    code: 'OPERATIONAL_FAILURE_NOT_REPLAYABLE',
    message: 'That operation is no longer in a replayable failed state.',
  });
}

export function operationalReplayUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'OPERATIONAL_REPLAY_UNAVAILABLE',
    message: 'The operation remains failed because the queue is unavailable.',
  });
}
