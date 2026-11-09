import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsTimeZone,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class UpdateClinicProfileDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsTimeZone()
  timezone?: string;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsString()
  @Length(1, 30)
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  email?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  addressLine1?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  addressLine2?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  city?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  state?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 30)
  postalCode?: string | null;

  @IsOptional()
  @IsString()
  @Length(2, 2)
  country?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  defaultBookingHorizonDays?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_080)
  defaultLeadTimeMinutes?: number;

  @IsOptional()
  @IsBoolean()
  reminder24HourEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  reminder2HourEnabled?: boolean;
}
