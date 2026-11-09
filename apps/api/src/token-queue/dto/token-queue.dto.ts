import { IsISO8601, IsUUID } from 'class-validator';

export class TokenQueueAvailabilityQueryDto {
  @IsUUID()
  doctorId!: string;

  @IsUUID()
  patientId!: string;

  @IsUUID()
  serviceId!: string;

  @IsISO8601({ strict: true })
  localDate!: string;
}

export class TokenQueueSessionListQueryDto {
  @IsUUID()
  doctorId!: string;

  @IsISO8601({ strict: true })
  localDate!: string;
}

export class CreateTokenQueueBookingDto {
  @IsUUID()
  patientId!: string;

  @IsUUID()
  queueSessionId!: string;

  @IsUUID()
  serviceId!: string;
}

export class AdvanceTokenQueueDto {
  @IsUUID()
  expectedCurrentEntryId!: string;
}
