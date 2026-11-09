import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

import { paymentMethodValues, type PaymentMethod } from '@clinic/contracts';

export class CreateOfflinePaymentDto {
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;

  @IsOptional()
  @IsUUID()
  subscriptionId?: string | null;

  @IsInt()
  @Min(1)
  amountMinor!: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsIn(paymentMethodValues)
  method!: PaymentMethod;

  @IsISO8601({ strict: true })
  paidAt!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  periodFrom!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  periodTo!: string;

  @IsOptional()
  @IsString()
  @Length(1, 160)
  reference?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 2_000)
  notes?: string | null;
}

export class ListOfflinePaymentsQueryDto {
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @IsUUID()
  clinicId?: string;

  @IsOptional()
  @IsUUID()
  subscriptionId?: string;

  @IsOptional()
  @IsIn(paymentMethodValues)
  method?: PaymentMethod;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @IsOptional()
  @IsISO8601({ strict: true })
  paidFrom?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  paidTo?: string;
}
