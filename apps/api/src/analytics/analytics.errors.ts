import { BadRequestException } from '@nestjs/common';

export function invalidAnalyticsRange(): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_ANALYTICS_RANGE',
    message:
      'The analytics date range must be ordered and no longer than 366 days.',
  });
}
