import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  Min,
} from 'class-validator';

import type { SubscriptionStatus } from '@clinic/contracts';

const subscriptionStatuses: readonly SubscriptionStatus[] = [
  'ACTIVE',
  'PAYMENT_DUE',
  'GRACE_PERIOD',
  'SUSPENDED',
  'CANCELLED',
];

export class CreateClinicSubscriptionDto {
  @IsUUID()
  planId!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  agreedPriceMinor?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsISO8601({ strict: true })
  startsAt!: string;

  @IsISO8601({ strict: true })
  endsAt!: string;

  @IsOptional()
  @IsIn(subscriptionStatuses)
  status?: SubscriptionStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  doctorLimitOverride?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  receptionistLimitOverride?: number | null;
}

export class UpdateClinicSubscriptionDto {
  @IsOptional()
  @IsUUID()
  planId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  agreedPriceMinor?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  startsAt?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  endsAt?: string;

  @IsOptional()
  @IsIn(subscriptionStatuses)
  status?: SubscriptionStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  doctorLimitOverride?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  receptionistLimitOverride?: number | null;
}
