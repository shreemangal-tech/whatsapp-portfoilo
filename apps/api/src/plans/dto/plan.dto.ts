import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
} from 'class-validator';

import {
  planFeatureKeyValues,
  type PlanBillingPeriod,
  type PlanFeatureKey,
} from '@clinic/contracts';

export class CreatePlanDto {
  @IsString()
  @Length(1, 120)
  name!: string;

  @IsString()
  @Length(1, 80)
  @Matches(/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/)
  code!: string;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  description?: string | null;

  @IsInt()
  @Min(0)
  priceMinor!: number;

  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsIn(['MONTHLY', 'YEARLY'])
  billingPeriod!: PlanBillingPeriod;

  @IsInt()
  @Min(0)
  doctorLimit!: number;

  @IsInt()
  @Min(0)
  receptionistLimit!: number;

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(planFeatureKeyValues.length)
  @IsIn(planFeatureKeyValues, { each: true })
  features!: PlanFeatureKey[];
}

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  @Matches(/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/)
  code?: string;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  priceMinor?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsIn(['MONTHLY', 'YEARLY'])
  billingPeriod?: PlanBillingPeriod;

  @IsOptional()
  @IsInt()
  @Min(0)
  doctorLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  receptionistLimit?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(planFeatureKeyValues.length)
  @IsIn(planFeatureKeyValues, { each: true })
  features?: PlanFeatureKey[];
}
