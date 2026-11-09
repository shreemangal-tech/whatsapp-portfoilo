import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type {
  ClinicContext,
  ClinicContextRequest,
} from './clinic-context.types.js';

export const CurrentClinic = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ClinicContext => {
    const request = context.switchToHttp().getRequest<ClinicContextRequest>();
    if (request.clinicContext === undefined) {
      throw new Error('CurrentClinic requires ClinicContextGuard.');
    }
    return request.clinicContext;
  },
);
