import { ConflictException, NotFoundException } from '@nestjs/common';

export function deletionRecordNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'DELETION_RECORD_NOT_FOUND',
    message: 'The record was not found in this scope.',
  });
}
export function deletionBlocked(blockers: string[]): ConflictException {
  return new ConflictException({
    code: 'DELETION_BLOCKED',
    message: blockers.join(' '),
    blockers,
  });
}

export function deletionTransactionError(error: unknown): never {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    ['P2034', 'P2003'].includes(String(error.code))
  ) {
    throw new ConflictException({
      code: 'DELETION_RETRY_REQUIRED',
      message: 'Related records changed. Refresh the preview and try again.',
    });
  }
  throw error;
}
