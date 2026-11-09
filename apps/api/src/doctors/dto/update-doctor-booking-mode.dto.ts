import { IsIn } from 'class-validator';

import type { DoctorBookingMode } from '@clinic/contracts';

export class UpdateDoctorBookingModeDto {
  @IsIn(['TIME_SLOT', 'TOKEN_QUEUE'])
  bookingMode!: DoctorBookingMode;
}
