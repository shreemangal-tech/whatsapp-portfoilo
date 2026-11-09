import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type {
  DoctorContext,
  DoctorContextRequest,
} from './doctor-context.types.js';

export const CurrentDoctor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): DoctorContext => {
    const request = context.switchToHttp().getRequest<DoctorContextRequest>();
    if (request.doctorContext === undefined) {
      throw new Error('Doctor context is unavailable.');
    }
    return request.doctorContext;
  },
);
