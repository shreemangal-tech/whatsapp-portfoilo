import { OmitType } from '@nestjs/swagger';

import { ReplaceDoctorScheduleDto } from './replace-doctor-schedule.dto.js';

/** Doctor self-service may edit hours and breaks, but not schedule ownership mode. */
export class ReplaceDoctorOwnScheduleDto extends OmitType(
  ReplaceDoctorScheduleDto,
  ['scheduleMode'] as const,
) {}
